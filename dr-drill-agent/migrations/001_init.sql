-- Users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('Admin','Operator','Auditor','Viewer')),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Runbooks
CREATE TABLE IF NOT EXISTS runbooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT,
  raw_markdown TEXT NOT NULL,
  steps JSONB NOT NULL,          -- RunbookStep[]
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Drills
CREATE TABLE IF NOT EXISTS drills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  runbook_id UUID NOT NULL REFERENCES runbooks(id),
  runbook_title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'RUNNING'
    CHECK (status IN ('RUNNING','SUCCESS','FAILURE','ABORTED')),
  agent_state TEXT NOT NULL DEFAULT 'IDLE'
    CHECK (agent_state IN ('IDLE','RUNBOOK_LOADED','PLANNING','EXECUTING','VERIFYING','COMPLETED','FAILED')),
  started_by UUID REFERENCES users(id),
  started_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  steps JSONB NOT NULL,          -- DrillStep[] with live status updates
  logs JSONB NOT NULL DEFAULT '[]',
  rto_compliance_ratio INTEGER NOT NULL DEFAULT 0,
  infra_snapshot JSONB           -- state of simulated infra nodes at drill start
);

-- DrillStepExecutions (immutable audit record per step)
CREATE TABLE IF NOT EXISTS drill_step_executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  drill_id UUID NOT NULL REFERENCES drills(id),
  step_id TEXT NOT NULL,
  step_name TEXT NOT NULL,
  tool_function TEXT NOT NULL,
  rto_target_s INTEGER NOT NULL,
  actual_duration_s NUMERIC(10,3),
  rto_met BOOLEAN,
  status TEXT NOT NULL CHECK (status IN ('PENDING','RUNNING','SUCCESS','FAILURE','SKIPPED')),
  stdout TEXT,
  stderr TEXT,
  exit_code INTEGER,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  evidence_json JSONB
);

-- ComplianceReports
CREATE TABLE IF NOT EXISTS compliance_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  drill_id UUID UNIQUE NOT NULL REFERENCES drills(id),
  drill_title TEXT NOT NULL,
  total_steps INTEGER NOT NULL,
  passed INTEGER NOT NULL,
  failed INTEGER NOT NULL,
  skipped INTEGER NOT NULL,
  rto_met INTEGER NOT NULL,
  rto_violations INTEGER NOT NULL,
  total_duration_s NUMERIC(10,3) NOT NULL,
  rto_compliance_percent NUMERIC(5,2) NOT NULL,
  is_compliant BOOLEAN NOT NULL,
  executive_summary TEXT,
  technical_summary TEXT,
  auditor_checklist JSONB NOT NULL,   -- {rule, passed, evidence}[]
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- AuditTrail
CREATE TABLE IF NOT EXISTS audit_trail (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  timestamp TIMESTAMPTZ DEFAULT NOW(),
  user_id UUID REFERENCES users(id),
  user_email TEXT NOT NULL,
  user_role TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT,
  drill_id UUID REFERENCES drills(id),
  ip_address TEXT
);

-- Seed default users (passwords: adminpassword, operatorpassword, auditorpassword, viewerpassword)
INSERT INTO users (email, password_hash, name, role) VALUES
  ('admin@dragent.com',    '$2b$10$OQ8jpCFPXWZvqXRBBnNgGe3j.1Bk79rzzmL4ucxxyYYrtxGSNiDhS', 'Admin User',    'Admin'),
  ('operator@dragent.com', '$2b$10$3.69FHR8RNnXe0EBP8bX6uMaDgDS2HwXTUcDIneW6l8qqjnegTzo2', 'Operator User', 'Operator'),
  ('auditor@dragent.com',  '$2b$10$zbcKHztvXT35X.2dW8Z27O2Z2wXkhs7uV9CtPac.8SPWYr.Teq05S', 'Auditor User',  'Auditor'),
  ('viewer@dragent.com',   '$2b$10$qNRE5DxmvB5xivsS/QWbQe1E5Rb5AaZvmWQza/L2.7U9HYSHBJ5aO', 'Viewer User',   'Viewer')
ON CONFLICT (email) DO NOTHING;

-- Seed one real runbook
INSERT INTO runbooks (title, description, raw_markdown, steps, created_by) VALUES (
  'AWS Multi-Region Failover Runbook',
  'Multi-Region DR failover procedure for HA AWS deployments.',
  E'# AWS Multi-Region Failover Runbook\n\n## Step 1: Verify Network Links\nFunction: check_network\nRTO Target: 6s\nDescription: Verify active network segments and secondary VPC readiness.\n\n---\n\n## Step 2: Isolate Primary Database\nFunction: stop_primary_replica\nRTO Target: 12s\nDescription: Isolate master cluster by shutting down write sockets.\n\n---\n\n## Step 3: Promote Standby Replica\nFunction: failover_database\nRTO Target: 18s\nDescription: Promote standby to full read-write authority.\n\n---\n\n## Step 4: Validate DB Read/Write\nFunction: verify_read_write\nRTO Target: 8s\nDescription: Heartbeat injection to guarantee replication integrity.\n\n---\n\n## Step 5: DNS Switchover\nFunction: dns_switchover\nRTO Target: 10s\nDescription: Rewrite DNS pointers to DR server IPs.',
  '[
    {"id":"step-1","name":"Verify Network Links","function":"check_network","rtoTarget":6,"description":"Verify active network segments and secondary VPC readiness.","status":"PENDING"},
    {"id":"step-2","name":"Isolate Primary Database","function":"stop_primary_replica","rtoTarget":12,"description":"Isolate master cluster by shutting down write sockets.","status":"PENDING"},
    {"id":"step-3","name":"Promote Standby Replica","function":"failover_database","rtoTarget":18,"description":"Promote standby to full read-write authority.","status":"PENDING"},
    {"id":"step-4","name":"Validate DB Read/Write","function":"verify_read_write","rtoTarget":8,"description":"Heartbeat injection to guarantee replication integrity.","status":"PENDING"},
    {"id":"step-5","name":"DNS Switchover","function":"dns_switchover","rtoTarget":10,"description":"Rewrite DNS pointers to DR server IPs.","status":"PENDING"}
  ]'::jsonb,
  (SELECT id FROM users WHERE email = 'admin@dragent.com')
) ON CONFLICT DO NOTHING;
