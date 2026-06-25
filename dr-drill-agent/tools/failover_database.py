#!/usr/bin/env python3
import sys
import os
import time
import argparse
import signal
import boto3
from botocore.exceptions import ClientError

def log(msg):
    print(f"[FAILOVER_DATABASE] {msg}")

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
    parser = argparse.ArgumentParser(description="Disaster Recovery database promotion and endpoint store tool.")
    parser.add_argument("--rto-seconds", type=int, default=0, help="Hard timeout target in seconds")
    parser.add_argument("--dry-run", action="store_true", help="Perform a dry run simulation")
    args = parser.parse_args()

    if args.rto_seconds > 0:
        signal.signal(signal.SIGALRM, timeout_handler)
        signal.alarm(args.rto_seconds)
        log(f"RTO watchdog alarm set for {args.rto_seconds} seconds.")

    cluster_id = os.environ.get("RDS_CLUSTER_IDENTIFIER")
    replica_id = os.environ.get("RDS_REPLICA_INSTANCE")
    parameter_name = os.environ.get("SSM_PARAMETER_REPLICA_ENDPOINT")
    region = os.environ.get("AWS_REGION", "us-west-2")

    log("Commencing database failover confirmation sequence...")
    log(f"SSM Target Parameter: {parameter_name}")

    if not cluster_id or not replica_id or not parameter_name:
        log("ERROR: Missing database configuration variables (RDS_CLUSTER_IDENTIFIER or RDS_REPLICA_INSTANCE or SSM_PARAMETER_REPLICA_ENDPOINT).")
        sys.exit(1)

    if args.dry_run:
        log(f"[DRY-RUN] Verification check for Aurora cluster: {cluster_id}")
        log(f"[DRY-RUN] Checking if DB Cluster member '{replica_id}' is elevated as WRITER... (is_cluster_writer: true)")
        log(f"[DRY-RUN] Retrieved current DB master endpoint: '{cluster_id}.cluster-fake.us-west-2.rds.amazonaws.com'")
        log(f"[DRY-RUN] Writing simulated endpoint to AWS SSM parameter Store '{parameter_name}' (Status: SUCCESS)")
        log("[DRY-RUN] Database promotion verification completed successfully.")
        sys.exit(0)

    try:
        session = boto3.Session()
        rds = session.client('rds', region_name=region)
        ssm = session.client('ssm', region_name=region)

        log(f"Describing cluster {cluster_id} to verify WRITER role promotion...")
        cluster_resp = aws_call_with_retry(rds.describe_db_clusters, DBClusterIdentifier=cluster_id)
        clusters = cluster_resp.get('DBClusters', [])
        if not clusters:
            log(f"ERROR: DB Cluster {cluster_id} not found.")
            sys.exit(1)
        
        cluster_desc = clusters[0]
        members = cluster_desc.get('DBClusterMembers', [])
        cluster_endpoint = cluster_desc.get('Endpoint')

        # Check if replica is WRITER
        replica_member = next((m for m in members if m.get('DBInstanceIdentifier') == replica_id), None)
        if not replica_member:
            log(f"ERROR: Replica instance '{replica_id}' is not present in cluster membership list.")
            sys.exit(1)

        is_writer = replica_member.get('IsClusterWriter', False)
        log(f"Replica '{replica_id}' writer status: {is_writer}")

        if not is_writer:
            log(f"ERROR: Replica '{replica_id}' is NOT the cluster writer. Role promotion is incomplete or failed.")
            sys.exit(1)

        log(f"Verified! Newly promoted writer '{replica_id}' holds primary write lock.")
        log(f"Retrieved active DB Cluster global endpoint: {cluster_endpoint}")

        # Write endpoint to SSM parameter store
        log(f"Saving endpoint '{cluster_endpoint}' into AWS SSM Parameter Store '{parameter_name}'...")
        aws_call_with_retry(
            ssm.put_parameter,
            Name=parameter_name,
            Value=cluster_endpoint,
            Type='String',
            Overwrite=True
        )
        log(f"SSM write successful. Key '{parameter_name}' synchronized with production endpoint.")

    except Exception as e:
        log(f"ERROR: Database failover processing exception: {str(e)}")
        sys.exit(1)

    log("Secondary standby has successfully achieved primary read-write status. Failover verified.")
    sys.exit(0)

if __name__ == "__main__":
    main()
