#!/usr/bin/env python3
import os
import sys
import time
import random
import argparse

def main():
    parser = argparse.ArgumentParser(description="Mock Stop Primary Replica Tool")
    parser.add_argument("--fail-rate", type=float, default=0.2, help="Probability of failure (0.0 to 1.0)")
    args = parser.parse_args()

    print("[INFO] Terminating active write connections on primary node...")
    time.sleep(0.5)

    print("[DB-ADMIN] Draining standard transaction pool (21 active sockets remaining)...")
    time.sleep(0.6)
    print("[DB-ADMIN] Sending SIGTERM to primary PostgreSQL cluster process...")
    time.sleep(0.8)

    # Calculate overall outcome
    should_fail = random.random() < args.fail_rate

    if should_fail:
        print("[CRITICAL] Failed to drain write connections on master replica!")
        print("[CRITICAL] Timed out waiting for persistent transaction buffers to commit.")
        print("[STATUS] Isolation status: ❌ FAILED (Active lock conflicts)")
        sys.exit(1)
    else:
        # Write OFFLINE to local_db_status.txt
        try:
            with open("local_db_status.txt", "w") as f:
                f.write("OFFLINE")
            # also path safety: write to parent directory if called from sub-folder
            if os.path.basename(os.getcwd()) == "tools":
                with open("../local_db_status.txt", "w") as f:
                    f.write("OFFLINE")
        except Exception as e:
            print(f"[WARN] Failed to write status file: {e}")

        print("[DB-ADMIN] All master processes isolated cleanly.")
        print("[STATUS] Replica status successfully set to: OFFLINE")
        sys.exit(0)

if __name__ == "__main__":
    main()
