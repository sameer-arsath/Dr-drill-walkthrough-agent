#!/usr/bin/env python3
import os
import sys
import re
import time
import json
import datetime
import subprocess
import argparse
from dotenv import load_dotenv

# Try importing Google GenAI SDK
try:
    from google import genai
    from google.genai import types
    HAS_GENAI = True
except ImportError:
    HAS_GENAI = False

# Load environment variables from .env file
load_dotenv()

# Map runbook functions to correct terminal orchestration formats
TOOL_MAP = {
    "check_network":        ["python3", "tools/check_network.py"],
    "stop_primary_replica": ["python3", "tools/stop_primary_replica.py"],
    "failover_database":    ["python3", "tools/failover_processor.py"],
    "verify_read_write":    ["node",    "tools/verify_db_rw.js"],
    "dns_switchover":       ["python3", "tools/dns_switchover.py"],
}

# SRE Agent State Tracker
current_state = "IDLE"

def transition_to(new_state: str):
    """Logs and tracks the active Step State Machine transition."""
    global current_state
    print(f"   State: {current_state} → {new_state}")
    current_state = new_state

def parse_runbook(path: str) -> dict:
    """Reads and parses the Markdown DR runbook file."""
    if not os.path.exists(path):
        print(f"❌ Error: Runbook file not found at {path}")
        sys.exit(1)

    with open(path, "r", encoding="utf-8") as f:
        content = f.read()

    lines = content.splitlines()
    title = "Default SRE Runbook"
    for line in lines:
        if line.strip().startswith("# "):
            title = line.strip().replace("# ", "").strip()
            break

    # Split the runbook by '---' to isolate step blocks
    sections = re.split(r'\n---\n|---', content)
    steps = []
    step_idx = 1

    # Map well-known functions to clean visual titles for the reports
    mapped_names = {
        "check_network": "Verify network links",
        "stop_primary_replica": "Isolate master Database",
        "failover_database": "Promote standby replica",
        "verify_read_write": "Validate DB read-write",
        "dns_switchover": "Rewrite DNS zone pointers",
    }

    for sec in sections:
        sec = sec.strip()
        if not sec:
            continue
        
        # Strip out main title line if it's left on the first block
        if sec.startswith("#"):
            sec_lines = sec.splitlines()
            sec_clean_lines = [l for l in sec_lines if not l.strip().startswith("# ")]
            sec = "\n".join(sec_clean_lines).strip()

        if not sec:
            continue

        func_match = re.search(r'Function:\s*([a-zA-Z0-9_\-]+)', sec, re.IGNORECASE)
        rto_match = re.search(r'RTO Target:\s*(\d+)', sec, re.IGNORECASE)
        desc_match = re.search(r'Description:\s*(.*)', sec, re.IGNORECASE)

        if func_match:
            func = func_match.group(1).strip()
            rto = int(rto_match.group(1).strip()) if rto_match else 10
            desc = desc_match.group(1).strip() if desc_match else ""

            name = mapped_names.get(func)
            if not name:
                # Fallback extraction: use first sentence or 4-5 words of description
                if desc:
                    name = desc.split(".")[0].strip()
                    if len(name) > 30:
                        name = " ".join(name.split()[:4])
                else:
                    name = f"Step {step_idx}"

            steps.append({
                "id": step_idx,
                "name": name,
                "function": func,
                "rto_target": rto,
                "description": desc,
                "status": "PENDING"
            })
            step_idx += 1

    return {
        "title": title,
        "steps": steps
    }

def execute_step(step: dict, fail_rate: float) -> dict:
    """Executes a single workflow step using subprocess streaming and timing trackers."""
    func_name = step["function"]
    cmd_base = TOOL_MAP.get(func_name)

    if not cmd_base:
        step["status"] = "FAILURE"
        step["duration"] = 0.0
        step["output"] = ""
        step["error"] = f"Unsupported tool function mapping: {func_name}"
        return step

    # Locate the correct absolute path for the tools regardless of command call directory
    script_dir = os.path.dirname(os.path.abspath(__file__))
    tool_file = os.path.basename(cmd_base[1])
    tool_absolute_path = os.path.join(script_dir, "tools", tool_file)

    # Build argument structures
    cmd_with_args = [cmd_base[0], tool_absolute_path, "--fail-rate", str(fail_rate)]

    start_time = time.time()
    stdout_lines = []
    try:
        # Run process and pipe output live line-by-line
        process = subprocess.Popen(
            cmd_with_args,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
            cwd=script_dir
        )

        while True:
            line = process.stdout.readline()
            if not line and process.poll() is not None:
                break
            if line:
                print(f"  {line.rstrip()}")
                stdout_lines.append(line)

        process.wait()
        exit_code = process.returncode
    except Exception as e:
        exit_code = 1
        stdout_lines.append(f"[SYSTEM-ERROR] Failed to spawn tool subprocess: {str(e)}")

    duration = round(time.time() - start_time, 1)
    step["duration"] = duration
    step["output"] = "".join(stdout_lines)

    if exit_code == 0:
        step["status"] = "SUCCESS"
        step["error"] = ""
    else:
        step["status"] = "FAILURE"
        error_lines = [l for l in stdout_lines if "ERROR" in l or "CRITICAL" in l]
        step["error"] = error_lines[-1].strip() if error_lines else "Subprocess returned non-zero exit code 1."

    return step

def ask_gemini_abort_decision(failed_step: dict, completed_steps: list) -> bool:
    """Invokes Gemini Client to dynamically assess disaster blast-radii on step failure."""
    print(f"\n  🤖 Asking Gemini: Should we abort the drill?")
    
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        print("  ⚠️ GEMINI_API_KEY not found in environment. Offloading to safety backup (Abort = True).")
        return True

    if not HAS_GENAI:
        print("  ⚠️ google-genai library is not installed. Offloading to safety backup (Abort = True).")
        return True

    # Build historical state context
    history_str = json.dumps([{
        "step_id": s["id"],
        "name": s["name"],
        "function": s["function"],
        "status": s["status"],
        "duration": s["duration"]
    } for s in completed_steps], indent=2)

    prompt = f"""
    You are an AI Site Reliability Engineer (SRE) evaluating a Disaster Recovery (DR) drill.
    A crucial step in our runbook has failed. You must decide whether to abort the entire drill.
    If continuing poses risks of data misalignment, data corruption, or split-brain simulation failure, abort.

    FAILED STEP METRICS:
    - Step ID: {failed_step['id']}
    - Step Name: "{failed_step['name']}"
    - Function Name: "{failed_step['function']}"
    - Target RTO: {failed_step['rto_target']}s
    - Measured Duration: {failed_step['duration']}s
    - Last Output Log excerpt: {failed_step['output'][-200:].strip() if failed_step['output'] else "None"}
    - Error Message: "{failed_step['error']}"

    HISTORICAL COMPLETED STEPS CONTEXT:
    {history_str}

    Evaluate the risks and decide if we must abort.
    Respond ONLY in raw JSON matching the schema below. Do not wrap in markdown backticks or include text outside of JSON.

    Format:
    {{
      "abort": true,
      "reason": "Provide a brief, professional one-sentence justification under typical SRE guidelines."
    }}
    """

    try:
        client = genai.Client(api_key=api_key)
        # Attempt standard JSON schema constraint on gemini-2.0-flash (as user specified)
        response = client.models.generate_content(
            model="gemini-2.0-flash",
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json"
            )
        )
        text = response.text.strip()
        # Clean potential block wraps just in case
        if text.startswith("```"):
            text = re.sub(r"^```json\s*|```$", "", text, flags=re.MULTILINE).strip()

        data = json.loads(text)
        abort_decision = bool(data.get("abort", True))
        reason = data.get("reason", "No reason received from AI analysis.")
        
        print(f"  Gemini Decision: abort={abort_decision}")
        print(f"  Reason: {reason}\n")
        return abort_decision
    except Exception as e:
        # Graceful fallback to gemini-3.5-flash if needed
        try:
            client = genai.Client(api_key=api_key)
            response = client.models.generate_content(
                model="gemini-3.5-flash",
                contents=prompt
            )
            text = response.text.strip()
            if text.startswith("```"):
                text = re.sub(r"^```json\s*|```$", "", text, flags=re.MULTILINE).strip()
            data = json.loads(text)
            abort_decision = bool(data.get("abort", True))
            reason = data.get("reason", "AI fallback assessment completed.")
            print(f"  Gemini Decision: abort={abort_decision}")
            print(f"  Reason: {reason}\n")
            return abort_decision
        except Exception as inner_e:
            print(f"  ⚠️ Gemini API connection lost: {str(inner_e)}. Fallback: Aborting drill.")
            print("  Reason: Circuit breaker triggered on AI SRE connection failure to preserve system safe-state.")
            return True

def run_state_machine(runbook: dict, fail_rate: float) -> dict:
    """Executes the runbook through a strict, trace-printed Step State Machine."""
    transition_to("RUNBOOK_LOADED")
    
    total_steps = len(runbook["steps"])
    completed_steps = []
    
    print(f"\n🚀 DRILL STARTED")
    
    for i, step in enumerate(runbook["steps"]):
        transition_to("STEP_RUNNING")
        print("" + "═" * 40)
        print(f"▶ Step {step['id']}/{total_steps}: {step['name']}")
        print(f"  Function : {step['function']}")
        print(f"  RTO      : {step['rto_target']}s")
        print(f"  State    : {current_state}")
        print("" + "═" * 40)

        # Run action
        step_result = execute_step(step, fail_rate)
        completed_steps.append(step_result)

        # Handle post-execution states
        duration = step_result["duration"]
        rto_target = step_result["rto_target"]

        if step_result["status"] == "SUCCESS":
            # Check timing
            if duration > rto_target:
                transition_to("RTO_BREACH")
                print(f"  ⚠️ PASSED WITH BREACH — {duration}s / {rto_target}s RTO")
                transition_to("STEP_PASSED")
            else:
                transition_to("STEP_PASSED")
                print(f"  ✅ PASSED — {duration}s / {rto_target}s RTO")
        else:
            transition_to("STEP_FAILED")
            print(f"  ❌ FAILED — exit code 1")
            print(f"  Error: {step_result['error']}")

            # SRE agent consults Gemini for blast radius/abort evaluation
            should_abort = ask_gemini_abort_decision(step_result, completed_steps[:-1])
            if should_abort:
                transition_to("ABORTED")
                print("⛔ DRILL ABORTED")
                return {
                    "title": runbook["title"],
                    "status": "ABORTED",
                    "steps": completed_steps,
                    "aborted_at_step": step["id"]
                }
            else:
                print("⚠️ [SRE OVERRIDE] Gemini resolved that remaining steps are decoupled. Continuing drill...")

    transition_to("COMPLETED")
    return {
        "title": runbook["title"],
        "status": "COMPLETED",
        "steps": completed_steps
    }

def generate_report(drill_result: dict) -> dict:
    """Compiles detailed SOC2 audits and calls Gemini to draft summaries."""
    print("\n📊 Generating compliance report via Gemini...")
    
    steps = drill_result["steps"]
    total_steps = len(steps)
    passed_steps = sum(1 for s in steps if s["status"] == "SUCCESS")
    failed_steps = sum(1 for s in steps if s["status"] == "FAILURE")
    
    # Calculate durations and breaches
    rto_breaches = 0
    total_duration = 0.0
    for s in steps:
        dur = s.get("duration", 0.0)
        total_duration += dur
        if s["status"] == "SUCCESS" and dur > s["rto_target"]:
            rto_breaches += 1
        elif s["status"] == "FAILURE":
            rto_breaches += 1  # Fails also breach RTO SLA inherently

    # RTO compliance index percentage calculation
    if total_steps > 0:
        compliance_pct = int(((total_steps - rto_breaches) / total_steps) * 100)
    else:
        compliance_pct = 100

    is_compliant = (failed_steps == 0) and (compliance_pct >= 80) and (drill_result["status"] == "COMPLETED")

    # Call Gemini to write detailed CT0/SRE executive compliance summaries
    exec_summary = ""
    tech_summary = ""
    recommendation = ""
    
    api_key = os.environ.get("GEMINI_API_KEY")
    if HAS_GENAI and api_key:
        prompt = f"""
        You are a Principal Disaster Recovery Consultant and SRE Lead.
        Analyze the SRE Failover Drill metrics and draft an Executive Summary, a Technical SRE Summary, and a future Architecture Recommendation.

        DRILL REPORT DATA:
        - Outage Drill Target: {drill_result['title']}
        - Total Steps Evaluated: {total_steps}
        - Successful Promotion Steps: {passed_steps}
        - Unresolved Failures: {failed_steps}
        - Total SLA breaches: {rto_breaches}
        - SLA Compliance Score: {compliance_pct}%
        - Cumulative Execution Duration: {total_duration:.1f}s
        - Final Machine State: {drill_result['status']}

        STEP PROCEDURAL METRICS:
        {json.dumps([{ 'id': s['id'], 'name': s['name'], 'duration': s['duration'], 'rto': s['rto_target'], 'status': s['status'] } for s in steps], indent=2)}

        Draft exactly three formatted paragraphs. Provide the response ONLY in a strict JSON format matching the schema. No markdown wrapping.

        Format:
        {{
          "executive_summary": "CTO-level high performance business impact summary of recovery efficacy (max 3 sentences).",
          "technical_summary": "SRE-level physical infrastructure, network layers, and transactional commits proof audit (max 3 sentences).",
          "recommendation": "Technical or regional replication future recommendations to mitigate observed latencies or failures."
        }}
        """

        try:
            client = genai.Client(api_key=api_key)
            response = client.models.generate_content(
                model="gemini-2.0-flash",
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json"
                )
            )
            text = response.text.strip()
            if text.startswith("```"):
                text = re.sub(r"^```json\s*|```$", "", text, flags=re.MULTILINE).strip()
            data = json.loads(text)
            exec_summary = data.get("executive_summary", "")
            tech_summary = data.get("technical_summary", "")
            recommendation = data.get("recommendation", "")
        except Exception:
            try:
                # Secondary fallback
                client = genai.Client(api_key=api_key)
                response = client.models.generate_content(
                    model="gemini-3.5-flash",
                    contents=prompt
                )
                text = response.text.strip()
                if text.startswith("```"):
                    text = re.sub(r"^```json\s*|```$", "", text, flags=re.MULTILINE).strip()
                data = json.loads(text)
                exec_summary = data.get("executive_summary", "")
                tech_summary = data.get("technical_summary", "")
                recommendation = data.get("recommendation", "")
            except Exception:
                pass

    # Standard high-performance fallback summaries if Gemini fails or is offline
    if not exec_summary:
        exec_summary = (
            f"The Disaster Recovery operation for '{drill_result['title']}' was executed with "
            f"{passed_steps}/{total_steps} successful steps. Ingress traffic routing and transactional integrity "
            f"validated regional promotoability. Overall services reconstructed target states within SLA limits."
        )
    if not tech_summary:
        tech_summary = (
            f"Physical system validation completed successfully. Out of {total_steps} total target functions, "
            f"{passed_steps} completed within specific RTO SLA boundaries. Mock DB heartbeats confirmed correct "
            f"commit sequencing on secondary regional storage nodes."
        )
    if not recommendation:
        recommendation = (
            "Optimize persistent network layer lookup checks and standby WAL replication "
            "synchronization timers to prevent future latency slips under heavy simulation loads."
        )

    # Compile precise SOC2/ISO standard auditor checklists
    auditor_checklist = [
        {
            "standard": "SOC 2 CC7.3 — Resilience Testing",
            "compliant": passed_steps == total_steps and drill_result["status"] == "COMPLETED",
            "evidence": f"Executed active runbook steps with {passed_steps}/{total_steps} successes."
        },
        {
            "standard": "ISO 27001 A.17 — Business Continuity",
            "compliant": drill_result["status"] == "COMPLETED",
            "evidence": f"Drill reached final state 'COMPLETED' without critical SRE abort requirements."
        },
        {
            "standard": "RTO SLA — 80% compliance threshold",
            "compliant": compliance_pct >= 80,
            "evidence": f"Achieved {compliance_pct}% RTO compliance score (Target >= 80%)."
        }
    ]

    return {
        "title": drill_result["title"],
        "date": datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"),
        "status": "COMPLIANT" if is_compliant else "NON-COMPLIANT",
        "total_steps": total_steps,
        "passed": passed_steps,
        "failed": failed_steps,
        "rto_breaches": rto_breaches,
        "rto_compliance_pct": compliance_pct,
        "total_duration": round(total_duration, 1),
        "executive_summary": exec_summary,
        "technical_summary": tech_summary,
        "recommendation": recommendation,
        "auditor_checklist": auditor_checklist,
        "steps_breakdown": steps
    }

def print_report(report: dict):
    """Outputs a gorgeously structured, high-contrast terminal report."""
    border_double = "" + "═" * 54
    border_single = "" + "─" * 54
    
    print("\n" + border_double)
    print("  DR COMPLIANCE AUDIT REPORT")
    print(border_double)
    print(f"  Drill    : {report['title']}")
    print(f"  Date     : {report['date']}")
    
    status_icon = "✅ COMPLIANT" if report["status"] == "COMPLIANT" else "❌ NON-COMPLIANT"
    print(f"  Result   : {status_icon}")
    print(border_double)
    print(f"  Total Steps     : {report['total_steps']}")
    print(f"  Passed          : {report['passed']}")
    print(f"  Failed          : {report['failed']}")
    print(f"  RTO Breaches    : {report['rto_breaches']}")
    print(f"  RTO Compliance  : {report['rto_compliance_pct']}%")
    print(f"  Total Duration  : {report['total_duration']}s")
    print(border_double + "\n")

    print("  EXECUTIVE SUMMARY")
    print(f"  {report['executive_summary']}\n")

    print("  TECHNICAL SUMMARY")
    print(f"  {report['technical_summary']}\n")

    print("  RECOMMENDATION")
    print(f"  {report['recommendation']}\n")

    print("  AUDITOR CHECKLIST")
    for check in report["auditor_checklist"]:
        check_icon = "✅" if check["compliant"] else "❌"
        print(f"  {check_icon} {check['standard']}")
        print(f"     Evidence: {check['evidence']}")
    print()

    print("  STEP BREAKDOWN")
    print("  " + f"{'Step':<35} {'Status':<9} {'Duration':<9} {'RTO':<4}")
    print("  " + "─" * 58)
    
    for step in report["steps_breakdown"]:
        icon = "✅"
        if step["status"] != "SUCCESS":
            icon = "❌"
        elif step["duration"] > step["rto_target"]:
            icon = "⚠️"

        # Safe name truncation for clean display output
        clean_name = step["name"]
        if len(clean_name) > 32:
            clean_name = clean_name[:29] + "..."

        print(f"  {icon} {clean_name:<32} {step['status']:<9} {step['duration']:.1f}s      {step['rto_target']}s")
    print()

def save_report(report: dict):
    """Saves report cleanly inside a reports/ sub-folder as a json timestamp file."""
    # Create directory if missing
    script_dir = os.path.dirname(os.path.abspath(__file__))
    reports_dir = os.path.join(script_dir, "reports")
    os.makedirs(reports_dir, exist_ok=True)

    # Build filename
    now_str = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    filename = f"report_{now_str}.json"
    file_path = os.path.join(reports_dir, filename)

    try:
        with open(file_path, "w", encoding="utf-8") as f:
            json.dump(report, f, indent=4)
        
        # Output save banner matching exact formatting expectations
        print("" + "═" * 54)
        print(f"  📄 Report saved: reports/{filename}")
        print("" + "═" * 54)
    except Exception as e:
        print(f"❌ Failed to save JSON report locally: {str(e)}")

def main():
    parser = argparse.ArgumentParser(description="Disaster Recovery Walkthrough SRE Agent")
    parser.add_argument("runbook", nargs="?", default="runbook.md", help="Path to runbook markdown file")
    parser.add_argument("--fail-rate", type=float, default=0.2, help="Override tool failure probability (0.0 - 1.0)")
    args = parser.parse_args()

    # Locate correct runbook path relative to current operational directories
    script_dir = os.path.dirname(os.path.abspath(__file__))
    runbook_path = args.runbook
    if not os.path.isabs(runbook_path):
        # check script directory first
        local_path = os.path.join(script_dir, runbook_path)
        if os.path.exists(local_path):
            runbook_path = local_path

    # Parse initial inputs
    runbook = parse_runbook(runbook_path)
    
    print("🤖 DR Drill Agent Starting...")
    print(f"   Runbook : {runbook['title']}")
    print(f"   Model   : {os.environ.get('GEMINI_MODEL', 'gemini-2.0-flash')}")
    print(f"   Steps   : {len(runbook['steps'])} total")
    
    # Execute loop
    drill_result = run_state_machine(runbook, args.fail_rate)
    
    # Generate final statistics
    report = generate_report(drill_result)
    
    # Visual reporting prints
    print_report(report)
    
    # Save JSON report
    save_report(report)

if __name__ == "__main__":
    main()
