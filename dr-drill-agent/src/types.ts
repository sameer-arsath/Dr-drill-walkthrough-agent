export type UserRole = 'Admin' | 'Operator' | 'Auditor' | 'Viewer';

export interface User {
  id: string;
  email: string;
  password_hash?: string;
  name: string;
  role: UserRole;
  created_at?: string;
}

export interface RunbookStep {
  id: string;
  name: string;
  function: 'check_network' | 'stop_primary_replica' | 'failover_database' | 'verify_read_write' | 'dns_switchover' | 'custom_shell';
  rtoTarget: number; // in seconds
  description: string;
  status?: 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILURE' | 'SKIPPED';
}

export interface Runbook {
  id: string;
  title: string;
  description: string;
  raw_markdown: string;
  steps: RunbookStep[];
  created_by?: string;
  created_at?: string;
}

export interface DrillStep extends RunbookStep {
  duration?: number; // in seconds
  startedAt?: string;
  completedAt?: string;
  output?: string;
  error?: string;
  attempt?: number;
}

export interface Drill {
  id: string;
  runbook_id: string;
  runbook_title: string;
  status: 'RUNNING' | 'SUCCESS' | 'FAILURE' | 'ABORTED';
  agent_state: 'IDLE' | 'RUNBOOK_LOADED' | 'PLANNING' | 'EXECUTING' | 'VERIFYING' | 'COMPLETED' | 'FAILED';
  started_by?: string;
  started_at?: string;
  completed_at?: string;
  steps: DrillStep[];
  logs: string[];
  rto_compliance_ratio?: number;
  infra_snapshot?: Record<string, any>;
}

export interface DrillStepExecution {
  id: string;
  drill_id: string;
  step_id: string;
  step_name: string;
  tool_function: string;
  rto_target_s: number;
  actual_duration_s: number | null;
  rto_met: boolean | null;
  status: 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILURE' | 'SKIPPED';
  stdout: string | null;
  stderr: string | null;
  exit_code: number | null;
  started_at: string | null;
  completed_at: string | null;
  evidence_json: Record<string, any> | null;
}

export interface ComplianceReport {
  id: string;
  drill_id: string;
  drill_title: string;
  total_steps: number;
  passed: number;
  failed: number;
  skipped: number;
  rto_met: number;
  rto_violations: number;
  total_duration_s: number;
  rto_compliance_percent: number;
  is_compliant: boolean;
  executive_summary?: string;
  technical_summary?: string;
  auditor_checklist: {
    rule: string;
    passed: boolean;
    evidence: string;
  }[];
  created_at?: string;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  user_id?: string | null;
  user_email: string;
  user_role: string;
  action: string;
  details: string | null;
  drill_id?: string | null;
  ip_address?: string | null;
}
