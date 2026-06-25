#!/usr/bin/env python3
import sys
import time
import random
import argparse

def main():
    parser = argparse.ArgumentParser(description="Mock Network Check Tool")
    parser.add_argument("--fail-rate", type=float, default=0.2, help="Probability of failure (0.0 to 1.0)")
    args = parser.parse_args()

    print("[INFO] Initiating network latency verification...")
    time.sleep(0.5)

    hosts = [
        "us-east-1.api.internal-infra.net",
        "us-west-2.replica.internal-infra.net",
        "global.dns.resolve-edge.net"
    ]

    for host in hosts:
        print(f"[TCP] Probing {host} on port 443...")
        # simulate latency
        latency = round(random.uniform(5.0, 45.0), 1)
        time.sleep(random.uniform(0.3, 0.7))
        print(f"      Response from {host}: bytes=32 time={latency}ms TTL=54")

    # Overall calculation and random failure injection
    time.sleep(0.4)
    should_fail = random.random() < args.fail_rate

    if should_fail:
        print("[ERROR] Connection timeout while checking secondary region backup endpoint!")
        print("[STATUS] Network health: ⚠️ IMPAIRED (High Packet Loss)")
        sys.exit(1)
    else:
        print("[STATUS] All main internal routing clusters verified.")
        print("[STATUS] Network health: ✅ EXCELLENT (0% Packet Loss)")
        sys.exit(0)

if __name__ == "__main__":
    main()
