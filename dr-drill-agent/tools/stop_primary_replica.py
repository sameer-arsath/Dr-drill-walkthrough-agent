#!/usr/bin/env python3
import sys
import os
import time
import argparse
import signal
import boto3
from botocore.exceptions import ClientError

def log(msg):
    print(f"[STOP_PRIMARY_REPLICA] {msg}")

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
    parser = argparse.ArgumentParser(description="Disaster Recovery stop primary/failover DB tool.")
    parser.add_argument("--rto-seconds", type=int, default=0, help="Hard timeout target in seconds")
    parser.add_argument("--dry-run", action="store_true", help="Perform a dry run simulation")
    args = parser.parse_args()

    if args.rto_seconds > 0:
        signal.signal(signal.SIGALRM, timeout_handler)
        signal.alarm(args.rto_seconds)
        log(f"RTO watchdog alarm set for {args.rto_seconds} seconds.")

    cluster_id = os.environ.get("RDS_CLUSTER_IDENTIFIER")
    primary_id = os.environ.get("RDS_PRIMARY_INSTANCE")
    replica_id = os.environ.get("RDS_REPLICA_INSTANCE")
    region = os.environ.get("AWS_REGION", "us-west-2")

    log("Initiating failover/demotion on primary cluster instance...")
    log(f"Target Aurora Cluster ID: {cluster_id}")
    log(f"Current Primary DB Instance: {primary_id}")
    log(f"Target Replica to Promote: {replica_id}")

    if not cluster_id or not primary_id or not replica_id:
        log("ERROR: Missing RDS cluster identifier, primary instance ID, or replica instance ID environment variables.")
        sys.exit(1)

    if args.dry_run:
        log("[DRY-RUN] Calling failover_db_cluster targeting current replica to promote...")
        log(f"[DRY-RUN] Simulating RDS DB clusters state change. Promoting {replica_id}, demoting {primary_id}.")
        log("[DRY-RUN] Polling replica state. Iteration 1: PENDING_FAILOVER.")
        log("[DRY-RUN] Polling state. Iteration 2: Demoted old primary available as Reader.")
        log("[DRY-RUN] Master database isolation complete (Dry-run success).")
        sys.exit(0)

    try:
        session = boto3.Session()
        rds = session.client('rds', region_name=region)

        # Trigger failover
        log(f"Executing Aurora cluster failover targeting replica: {replica_id}...")
        aws_call_with_retry(
            rds.failover_db_cluster,
            DBClusterIdentifier=cluster_id,
            TargetDBInstanceIdentifier=replica_id
        )
        log("Successfully triggered failover API call. Beginning cluster stabilization polling...")

        # Poll and wait until old primary becomes available as a reader
        poll_interval = 5.0
        start_time = time.time()
        
        while True:
            elapsed = time.time() - start_time
            log(f"Polling Aurora cluster membership status ({elapsed:.1f}s elapsed)...")

            cluster_resp = aws_call_with_retry(rds.describe_db_clusters, DBClusterIdentifier=cluster_id)
            clusters = cluster_resp.get('DBClusters', [])
            if not clusters:
                log(f"ERROR: Cluster {cluster_id} not found during status polling.")
                sys.exit(1)
            
            cluster_desc = clusters[0]
            members = cluster_desc.get('DBClusterMembers', [])
            
            old_primary_member = next((m for m in members if m.get('DBInstanceIdentifier') == primary_id), None)
            new_primary_member = next((m for m in members if m.get('DBInstanceIdentifier') == replica_id), None)

            inst_resp = aws_call_with_retry(rds.describe_db_instances, DBInstanceIdentifier=primary_id)
            instances = inst_resp.get('DBInstances', [])
            if not instances:
                log(f"ERROR: DB instance {primary_id} not found during status polling.")
                sys.exit(1)
            
            old_primary_instance_status = instances[0].get('DBInstanceStatus', '')
            log(f" -> Old Primary ({primary_id}) state: {old_primary_instance_status}")
            
            if old_primary_member:
                is_writer = old_primary_member.get('IsClusterWriter', False)
                log(f" -> Old Primary cluster writer role: {is_writer}")
                
                replica_is_writer = False
                if new_primary_member:
                    replica_is_writer = new_primary_member.get('IsClusterWriter', False)
                    log(f" -> New Primary ({replica_id}) cluster writer role: {replica_is_writer}")

                if old_primary_instance_status.lower() == 'available' and not is_writer and replica_is_writer:
                    log(f"SUCCESS: Failover completed! Old primary '{primary_id}' is available as a READER.")
                    break
            else:
                log(f"WARNING: Old primary '{primary_id}' is missing from cluster members list.")

            time.sleep(poll_interval)

    except Exception as e:
        log(f"ERROR: Failover operation failed: {str(e)}")
        sys.exit(1)

    log("Isolation verification complete. Primary master is now isolated as a reader.")
    sys.exit(0)

if __name__ == "__main__":
    main()
