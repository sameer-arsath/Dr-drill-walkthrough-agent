#!/usr/bin/env python3
import sys
import os
import time
import argparse
import signal
import boto3
from botocore.exceptions import ClientError

def log(msg):
    print(f"[DNS_SWITCHOVER] {msg}")

def timeout_handler(signum, frame):
    log("CRITICAL ERROR: Execution exceeded RTO target. Self-terminating now.")
    sys.exit(1)

def aws_call_with_retry(func, *args, **kwargs):
    max_retries = 3
    base_delay = 1.0
    for attempt in range(max_retries + 1):
        try:
            return func(*args, **kwargs)
        except ClientError as e:
            error_code = e.response.get('Error', {}).get('Code', '')
            is_transient = error_code in [
                'Throttling', 'ThrottlingException', 'RequestLimitExceeded', 
                'ProvisionedThroughputExceededException', 'InternalFailure', 
                'InternalError', 'ExpiredTokenException'
            ] or 'timeout' in str(e).lower()
            
            if is_transient and attempt < max_retries:
                sleep_time = base_delay * (2 ** attempt)
                log(f"Transient AWS error {error_code} detected. Retrying in {sleep_time:.2f}s (Attempt {attempt+1}/{max_retries})...")
                time.sleep(sleep_time)
            else:
                raise e
        except Exception as e:
            if attempt < max_retries:
                sleep_time = base_delay * (2 ** attempt)
                log(f"Transient network/API error {str(e)} detected. Retrying in {sleep_time:.2f}s (Attempt {attempt+1}/{max_retries})...")
                time.sleep(sleep_time)
            else:
                raise e

def main():
    parser = argparse.ArgumentParser(description="Disaster Recovery Route53 DNS switchover tool.")
    parser.add_argument("--rto-seconds", type=int, default=0, help="Hard timeout target in seconds")
    parser.add_argument("--dry-run", action="store_true", help="Perform a dry run simulation")
    args = parser.parse_args()

    if args.rto_seconds > 0:
        signal.signal(signal.SIGALRM, timeout_handler)
        signal.alarm(args.rto_seconds)
        log(f"RTO watchdog alarm set for {args.rto_seconds} seconds.")

    hosted_zone_id = os.environ.get("ROUTE53_HOSTED_ZONE_ID")
    dns_record_name = os.environ.get("DNS_RECORD_NAME")
    dr_lb_dns = os.environ.get("DR_LB_DNS")
    dr_lb_zone_id = os.environ.get("DR_LB_HOSTED_ZONE_ID")
    region = os.environ.get("AWS_REGION", "us-west-2")

    log("Commencing route convergence swap...")
    log(f"Target Hosted Zone: {hosted_zone_id}")
    log(f"DNS Record Name: {dns_record_name}")
    log(f"DR Target Load Balancer: {dr_lb_dns}")
    log(f"DR Target LB Hosted Zone ID: {dr_lb_zone_id}")

    if not hosted_zone_id or not dns_record_name or not dr_lb_dns or not dr_lb_zone_id:
        log("ERROR: Missing Route53 cluster configuration flags (ROUTE53_HOSTED_ZONE_ID, DNS_RECORD_NAME, DR_LB_DNS, or DR_LB_HOSTED_ZONE_ID).")
        sys.exit(1)

    if not dns_record_name.endswith('.'):
        dns_record_name_dot = dns_record_name + '.'
    else:
        dns_record_name_dot = dns_record_name

    if args.dry_run:
        log(f"[DRY-RUN] Instantiating Route53 Client...")
        log(f"[DRY-RUN] Invoking change_resource_record_sets on Zone '{hosted_zone_id}'...")
        log(f"[DRY-RUN] UPSERT: alias A '{dns_record_name_dot}' -> '{dr_lb_dns}' (Target Zone: '{dr_lb_zone_id}')")
        log(f"[DRY-RUN] Changeset accepted (ID: 'fake-change-12345'). Polling sync states...")
        log(f"[DRY-RUN] Status: PENDING.")
        log(f"[DRY-RUN] Status: INSYNC.")
        log("[DRY-RUN] Route53 recordset switchover completed successfully.")
        sys.exit(0)

    try:
        session = boto3.Session()
        r53 = session.client('route53', region_name=region)

        log("Submitting recordset update request to Route53...")
        response = aws_call_with_retry(
            r53.change_resource_record_sets,
            HostedZoneId=hosted_zone_id,
            ChangeBatch={
                'Comment': 'Directing production traffic to DR Failover region Load Balancer alias',
                'Changes': [
                    {
                        'Action': 'UPSERT',
                        'ResourceRecordSet': {
                            'Name': dns_record_name_dot,
                            'Type': 'A',
                            'AliasTarget': {
                                'HostedZoneId': dr_lb_zone_id,
                                'DNSName': dr_lb_dns,
                                'EvaluateTargetHealth': False
                            }
                        }
                    }
                ]
            }
        )

        change_id = response['ChangeInfo']['Id']
        log(f"Changeset successfully accepted. Changeset ID: {change_id}")
        log("Beginning Route53 DNS propagation stabilization poll...")

        poll_interval = 3.0
        start_time = time.time()

        while True:
            elapsed = time.time() - start_time
            log(f"Polling changeset state ({elapsed:.1f}s elapsed)...")

            change_info = aws_call_with_retry(r53.get_change, Id=change_id)
            status = change_info['ChangeInfo']['Status']
            log(f" -> Route53 status: {status}")

            if status == 'INSYNC':
                log("SUCCESS: DNS changesets have fully propagated across all Route53 global endpoints!")
                break

            time.sleep(poll_interval)

    except Exception as e:
        log(f"ERROR: Route53 DNS swap operation failed: {str(e)}")
        sys.exit(1)

    log("Traffic is now successfully directed to regional replica server IPs.")
    sys.exit(0)

if __name__ == "__main__":
    main()
