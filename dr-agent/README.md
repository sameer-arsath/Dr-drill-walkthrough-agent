# DR Drill Walkthrough SRE Agent

A production-grade Disaster Recovery (DR) Drill Walkthrough Agent built in Python. It parses regional cloud runbooks, orchestrates native shell scripts, logs detailed state transmissions, calls the Google GenAI platform to evaluate system abort decisions, and performs compliance reports for SOC2/ISO audits.

---

## 🚀 Features

- **Automated Runbook Parsing**: Reads standardized Markdown runbooks and extracts custom tool scopes, RTO targets, and steps.
- **State Machine SRE Engine**: Strict lifecycle management (`IDLE` → `RUNBOOK_LOADED` → `STEP_RUNNING` → `STEP_PASSED`/`STEP_FAILED` → `RTO_BREACH` → `COMPLETED`/`ABORTED`).
- **Real-Time Log Stream**: Pipes and streams stdout of each subprocess sequentially line-by-line.
- **Gemini Blast Radius Evaluation**: Consults Gemini AI to assess structural safety, deciding whether to continue or abort on failures.
- **Auditor Proof Outputs**: Re-evaluates compliance metrics and compiles automated auditor checklists for SOC 2 CC7.3 and ISO 27001.

---

## 📂 File Structure

```text
dr-agent/
├── agent.py              # Main Agent Orchestrator
├── runbook.md            # Default Regional Failover Runbook
├── requirements.txt      # Python Dependencies
├── .env.example          # Environment Variables Template
├── README.md             # Documentation (This file)
└── tools/                # Executable Mock Tools
    ├── check_network.py        
    ├── stop_primary_replica.py 
    ├── failover_processor.py   
    ├── verify_db_rw.js         
    └── dns_switchover.py       
```

---

## 🛠️ Installation

Ensure you have Python 3.8+ and Node.js installed on your machine.

1. **Install dependencies**:
   ```bash
   pip install -r requirements.txt
   ```

2. **Configure Environment Variables**:
   Create a `.env` file from the example:
   ```bash
   cp .env.example .env
   ```
   Add your Gemini credentials:
   ```env
   GEMINI_API_KEY=your_gemini_api_key_here
   ```

---

## 💻 Usage

### 1. Run with standard runbook
Run the agent using the default `runbook.md` with standard parameters:
```bash
python agent.py
```

### 2. Run with custom runbook path
Pass a relative or absolute path to parse target runbooks:
```bash
python agent.py runbook.md
```

### 3. Inject Failure Simulation Probability
Test SRE resilient behaviors by forcing higher script failure states. For instance, to force a 50% probability of failover failure:
```bash
python agent.py runbook.md --fail-rate 0.5
```

---

## 🏛️ Auditor Outputs & Reports
At the end of every execution, the agent creates localized audit records. Records are timestamped and preserved under:
`reports/report_YYYYMMDD_HHMMSS.json`
