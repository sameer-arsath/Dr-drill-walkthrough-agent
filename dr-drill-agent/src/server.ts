import express, { Request, Response } from 'express';
import path from 'path';
import multer from 'multer';
import mammoth from 'mammoth';
import pdfParse from 'pdf-parse';
import { createServer } from 'http';
import { query, transaction } from './db.js';
import { requireAuth, requireRole, AuthRequest, generateToken, hashPassword, verifyPassword } from './auth.js';
import { parseRunbook, generateComplianceReport } from './gemini.js';
import { AgentRunner, agentEvents } from './agent.js';

// Express initialization
const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

app.use(express.json());

// Express rate limiter (Memory-based, Simple and Safe)
const rateLimitWindow = 60 * 1000; // 1 minute
const authLimitWindow = 30 * 1000; // 30 seconds
const generalRequests = new Map<string, { count: number; resetTime: number }>();
const authRequests = new Map<string, { count: number; resetTime: number }>();

function rateLimiter(req: Request, res: Response, next: () => void) {
  const ip = req.ip || '127.0.0.1';
  const isAuth = req.path.startsWith('/api/auth');
  const now = Date.now();

  if (isAuth) {
    const data = authRequests.get(ip) || { count: 0, resetTime: now + authLimitWindow };
    if (now > data.resetTime) {
      data.count = 1;
      data.resetTime = now + authLimitWindow;
    } else {
      data.count++;
    }
    authRequests.set(ip, data);
    if (data.count > 30) {
      return res.status(429).json({ error: 'Too many requests. Limit is 30 logins per 30 seconds.', code: 'RATE_LIMIT_EXCEEDED' });
    }
  } else {
    const data = generalRequests.get(ip) || { count: 0, resetTime: now + rateLimitWindow };
    if (now > data.resetTime) {
      data.count = 1;
      data.resetTime = now + rateLimitWindow;
    } else {
      data.count++;
    }
    generalRequests.set(ip, data);
    if (data.count > 100) {
      return res.status(429).json({ error: 'Too many requests. Limit is 100 transactions per minute.', code: 'RATE_LIMIT_EXCEEDED' });
    }
  }
  next();
}

app.use(rateLimiter);

// File upload setup
const storage = multer.memoryStorage();
const upload = multer({ storage });

// Security logging helper for audit trail entries
async function logAudit(userEmail: string, userRole: string, userId: string | null, action: string, details: string | null, drill_id?: string | null, ip?: string) {
  try {
    await query(`
      INSERT INTO audit_trail (user_id, user_email, user_role, action, details, drill_id, ip_address)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `, [userId, userEmail, userRole, action, details, drill_id || null, ip || '127.0.0.1']);
  } catch (err) {
    console.error('[AUDIT LOG ERROR] Failed to record action:', err);
  }
}

// --------------------------------------------------------------------------------------
// SYSTEM API ENDPOINTS
// --------------------------------------------------------------------------------------

// 1. Healthcheck (no AUTH)
app.get('/api/health', async (req, res) => {
  try {
    const dbCheck = await query("SELECT 1");
    res.json({
      status: 'ok',
      db: dbCheck.length > 0 ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString()
    });
  } catch (err: any) {
    res.status(500).json({ status: 'error', db: 'disconnected', error: err.message });
  }
});

// 2. Auth: Login
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Auth credentials email/password parameters required.', code: 'BAD_REQUEST' });
  }
  try {
    const users = await query("SELECT * FROM users WHERE email = $1", [email]);
    if (users.length === 0) {
      return res.status(401).json({ error: 'Access denied: User record not found.', code: 'UNAUTHORIZED' });
    }
    const user = users[0];
    const match = await verifyPassword(password, user.password_hash);
    if (!match) {
      return res.status(401).json({ error: 'Access denied: Invalid credentials pairing.', code: 'UNAUTHORIZED' });
    }

    const token = generateToken(user);
    const sanitizedUser = { ...user };
    delete sanitizedUser.password_hash;

    await logAudit(user.email, user.role, user.id, 'USER_LOGIN', 'Standard keychain validation verified successfully.', null, req.ip);
    res.json({ token, user: sanitizedUser });
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// Auth: Me
app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
  if (!req.user) return res.status(401).json({ error: 'Credentials missing.', code: 'UNAUTHORIZED' });
  try {
    const users = await query("SELECT id, email, name, role, created_at FROM users WHERE id = $1", [req.user.id]);
    if (users.length === 0) {
      return res.status(404).json({ error: 'Credentials invalid.', code: 'NOT_FOUND' });
    }
    res.json({ user: users[0] });
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// Auth: Logout
app.post('/api/auth/logout', requireAuth, async (req: AuthRequest, res) => {
  if (req.user) {
    await logAudit(req.user.email, req.user.role, req.user.id, 'USER_LOGOUT', 'User identity closed secure tunnel session.', null, req.ip);
  }
  res.status(200).json({ message: 'Keychain session closed.' });
});

// --------------------------------------------------------------------------------------
// RUNBOOKS ENDPOINTS
// --------------------------------------------------------------------------------------

// List Runbooks
app.get('/api/runbooks', requireAuth, async (req, res) => {
  try {
    const runbooks = await query("SELECT * FROM runbooks ORDER BY created_at DESC");
    res.json(runbooks);
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// Create Manual Runbook
app.post('/api/runbooks', requireAuth, requireRole(['Admin', 'Operator']), async (req: AuthRequest, res) => {
  const { title, description, raw_markdown, steps } = req.body;
  if (!title || !raw_markdown || !steps) {
    return res.status(400).json({ error: 'Title, steps, and layout template schema required.', code: 'BAD_REQUEST' });
  }
  try {
    const createdBy = req.user?.id;
    const result = await query(`
      INSERT INTO runbooks (title, description, raw_markdown, steps, created_by)
      VALUES ($1, $2, $3, $4, $5) RETURNING *
    `, [title, description || '', raw_markdown, JSON.stringify(steps), createdBy]);
    
    await logAudit(req.user!.email, req.user!.role, req.user!.id, 'CREATE_RUNBOOK', `Runbook "${title}" manually created.`, null, req.ip);
    res.status(201).json(result[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// Import Markdown via Gemini parsing
app.post('/api/runbooks/import-markdown', requireAuth, requireRole(['Admin', 'Operator']), async (req: AuthRequest, res) => {
  const { title, raw_markdown, description } = req.body;
  if (!title || !raw_markdown) {
    return res.status(400).json({ error: 'Title and target markdown script input details are required.', code: 'BAD_REQUEST' });
  }
  try {
    const parsedSteps = await parseRunbook(raw_markdown);
    const createdBy = req.user?.id;
    const result = await query(`
      INSERT INTO runbooks (title, description, raw_markdown, steps, created_by)
      VALUES ($1, $2, $3, $4, $5) RETURNING *
    `, [title, description || 'AI Imported Runbook', raw_markdown, JSON.stringify(parsedSteps), createdBy]);

    await logAudit(req.user!.email, req.user!.role, req.user!.id, 'IMPORT_RUNBOOK_MD', `Runbook "${title}" parsed via Gemini and seeded.`, null, req.ip);
    res.status(201).json(result[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// Upload document (mammoth / pdf-parse) + Import via Gemini
app.post('/api/runbooks/upload-document', requireAuth, requireRole(['Admin', 'Operator']), upload.single('file'), async (req: AuthRequest, res) => {
  const file = req.file;
  const title = req.body.title || 'Uploaded Document Runbook';
  
  if (!file) {
    return res.status(400).json({ error: 'Document upload failed. File stream missing.', code: 'BAD_REQUEST' });
  }

  try {
    let rawText = '';
    
    const extension = path.extname(file.originalname).toLowerCase();
    if (extension === '.md' || extension === '.txt') {
      rawText = file.buffer.toString('utf-8');
    } else if (extension === '.docx') {
      const mammothResult = await mammoth.extractRawText({ buffer: file.buffer });
      rawText = mammothResult.value;
    } else if (extension === '.pdf') {
      const pdfData = await pdfParse(file.buffer);
      rawText = pdfData.text;
    } else {
      return res.status(400).json({ error: 'Unsupported file layout. Supports .docx, .pdf, and raw markdown (.md / .txt).', code: 'UNSUPPORTED_MEDIA_TYPE' });
    }

    const parsedSteps = await parseRunbook(rawText);
    const createdBy = req.user?.id;
    const result = await query(`
      INSERT INTO runbooks (title, description, raw_markdown, steps, created_by)
      VALUES ($1, $2, $3, $4, $5) RETURNING *
    `, [title, `AI document digestion of ${file.originalname}`, rawText, JSON.stringify(parsedSteps), createdBy]);

    await logAudit(req.user!.email, req.user!.role, req.user!.id, 'IMPORT_RUNBOOK_DOC', `Runbook document "${file.originalname}" imported.`, null, req.ip);
    res.status(201).json(result[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// Delete Runbook
app.delete('/api/runbooks/:id', requireAuth, requireRole(['Admin']), async (req: AuthRequest, res) => {
  try {
    const result = await query("DELETE FROM runbooks WHERE id = $1 RETURNING title", [req.params.id]);
    if (result.length === 0) {
      return res.status(404).json({ error: 'Runbook target index not found.', code: 'NOT_FOUND' });
    }
    await logAudit(req.user!.email, req.user!.role, req.user!.id, 'DELETE_RUNBOOK', `Runbook "${result[0].title}" de-provisioned.`, null, req.ip);
    res.json({ message: 'Runbook record removed.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// --------------------------------------------------------------------------------------
// DRILLS ENDPOINTS
// --------------------------------------------------------------------------------------

// List Drills
app.get('/api/drills', requireAuth, async (req, res) => {
  try {
    const drills = await query("SELECT * FROM drills ORDER BY started_at DESC");
    res.json(drills);
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// Get Drill
app.get('/api/drills/:id', requireAuth, async (req, res) => {
  try {
    const drills = await query("SELECT * FROM drills WHERE id = $1", [req.params.id]);
    if (drills.length === 0) {
      return res.status(404).json({ error: 'Drill record details not found.', code: 'NOT_FOUND' });
    }
    res.json(drills[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// Start Autonomous Agent Loop background process!
app.post('/api/drills/start', requireAuth, requireRole(['Admin', 'Operator']), async (req: AuthRequest, res) => {
  const { runbookId } = req.body;
  if (!runbookId) {
    return res.status(400).json({ error: 'Runbook identifier schema missing.', code: 'BAD_REQUEST' });
  }

  try {
    // Ensure no other running drills conflict
    const active = await query("SELECT id FROM drills WHERE status = 'RUNNING'");
    if (active.length > 0) {
      return res.status(409).json({ error: 'Simulation validation block: Another walkthrough drill is currently RUNNING.', code: 'CONFLICT' });
    }

    const runbooks = await query("SELECT * FROM runbooks WHERE id = $1", [runbookId]);
    if (runbooks.length === 0) {
      return res.status(404).json({ error: 'Assigned runbook target missing.', code: 'NOT_FOUND' });
    }
    const runbook = runbooks[0];

    // Seed mock infra state at start
    const infra_snapshot = {
      primaryStatus: 'ONLINE',
      replicaStatus: 'STANDBY',
      activeZone: 'us-east-1'
    };

    // Instantiate drill
    const steps = typeof runbook.steps === 'string' ? JSON.parse(runbook.steps) : runbook.steps;
    const initialSteps = steps.map((s: any) => ({ ...s, status: 'PENDING' }));

    const result = await query(`
      INSERT INTO drills (runbook_id, runbook_title, steps, infra_snapshot, started_by)
      VALUES ($1, $2, $3, $4, $5) RETURNING *
    `, [runbook.id, runbook.title, JSON.stringify(initialSteps), JSON.stringify(infra_snapshot), req.user!.id]);

    const newDrill = result[0];

    await logAudit(req.user!.email, req.user!.role, req.user!.id, 'START_DRILL', `Drill walkthrough "${runbook.title}" initiated.`, newDrill.id, req.ip);

    // CRITICAL: Launch loop autonomously outside wait stack thread (DO NOT AWAIT!)
    const runner = new AgentRunner(newDrill.id);
    runner.run().catch((err) => {
      console.error(`[CRITICAL THREAD FATAL] Background runner crashed on loop initiation:`, err);
    });

    // Return newly created drill immediately to client
    res.status(201).json(newDrill);
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// Abort active running drill
app.post('/api/drills/:id/abort', requireAuth, requireRole(['Admin', 'Operator']), async (req: AuthRequest, res) => {
  try {
    const drill = await query("SELECT * FROM drills WHERE id = $1", [req.params.id]);
    if (drill.length === 0) {
      return res.status(404).json({ error: 'Drill context missing.', code: 'NOT_FOUND' });
    }
    if (drill[0].status !== 'RUNNING') {
      return res.status(400).json({ error: 'Drill is already resolved. Terminate action holds non-operational criteria.', code: 'BAD_REQUEST' });
    }

    await query("UPDATE drills SET status = 'ABORTED', agent_state = 'IDLE', completed_at = NOW() WHERE id = $1", [req.params.id]);
    
    await logAudit(req.user!.email, req.user!.role, req.user!.id, 'ABORT_DRILL', 'SRE user issued emergency termination signal to active loop processes.', req.params.id, req.ip);
    res.json({ message: 'Aborted signal successfully transmitted. Process is terminating.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// GET drill status SSE Stream!
app.get('/api/drills/:id/stream', (req, res) => {
  const drillId = req.params.id;

  // Set SSE Headers
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no' // bypass nginx proxy buffers!
  });

  res.write(': ping\n\n');

  // Trigger SSE push handler
  const sendUpdate = (payload: any) => {
    if (payload.drillId === drillId) {
      res.write(`data: ${JSON.stringify(payload.data)}\n\n`);
    }
  };

  agentEvents.on('update', sendUpdate);

  // Keep connection open with active pings
  const pingInterval = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(pingInterval);
    agentEvents.off('update', sendUpdate);
    res.end();
  });
});

// --------------------------------------------------------------------------------------
// COMPLIANCE REPORTS ENDPOINTS
// --------------------------------------------------------------------------------------

// Generate Gemini Compliance Audit Report
app.post('/api/reports/generate', requireAuth, requireRole(['Admin', 'Operator', 'Auditor']), async (req: AuthRequest, res) => {
  const { drillId } = req.body;
  if (!drillId) {
    return res.status(400).json({ error: 'Drill identifier parameters required.', code: 'BAD_REQUEST' });
  }

  try {
    const drillQuery = await query("SELECT * FROM drills WHERE id = $1", [drillId]);
    if (drillQuery.length === 0) {
      return res.status(404).json({ error: 'Audited walkthrough drill record missing.', code: 'NOT_FOUND' });
    }
    const drill = drillQuery[0];

    if (drill.status === 'RUNNING') {
      return res.status(400).json({ error: 'Refusing report synthesis: Walkthrough drill is currently RUNNING.', code: 'BAD_REQUEST' });
    }

    const steps = typeof drill.steps === 'string' ? JSON.parse(drill.steps) : drill.steps;
    
    // Check if report already exists as duplicate
    const existing = await query("SELECT * FROM compliance_reports WHERE drill_id = $1", [drillId]);
    if (existing.length > 0) {
      return res.json({ report: existing[0] });
    }

    // Call Gemini to synthesize detailed audits
    const totalSteps = steps.length;
    const passed = steps.filter((s: any) => s.status === 'SUCCESS').length;
    const failed = steps.filter((s: any) => s.status === 'FAILURE').length;
    const skipped = steps.filter((s: any) => s.status === 'SKIPPED').length;
    
    const rtoMet = steps.filter((s: any) => s.status === 'SUCCESS' && (s.duration || 0) <= s.rtoTarget).length;
    const rtoViolations = steps.filter((s: any) => s.status === 'FAILURE' || (s.duration || 0) > s.rtoTarget).length;
    
    // Compute total durations
    const total_duration_s = steps.reduce((acc: number, cur: any) => acc + (cur.duration || 0), 0);
    const rto_compliance_percent = totalSteps > 0 ? (rtoMet / totalSteps) * 100 : 0;
    const is_compliant = rto_compliance_percent >= 80;

    const geminiAudit = await generateComplianceReport(drill.runbook_title, drill.status, total_duration_s, JSON.stringify(steps));

    const result = await query(`
      INSERT INTO compliance_reports (
        drill_id, drill_title, total_steps, passed, failed, skipped, rto_met, rto_violations,
        total_duration_s, rto_compliance_percent, is_compliant, executive_summary,
        technical_summary, auditor_checklist
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      RETURNING *
    `, [
      drillId, drill.runbook_title, totalSteps, passed, failed, skipped, rtoMet, rtoViolations,
      total_duration_s, rto_compliance_percent, is_compliant, geminiAudit.executiveSummary,
      geminiAudit.technicalSummary, JSON.stringify(geminiAudit.auditorChecklist)
    ]);

    await logAudit(req.user!.email, req.user!.role, req.user!.id, 'GENERATE_REPORT', 'Generated compliance post-mortem report parsed via Gemini.', drillId, req.ip);
    res.json({ report: result[0] });

  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// Retrieve Compliance report
app.get('/api/reports/:drillId', requireAuth, async (req, res) => {
  try {
    const result = await query("SELECT * FROM compliance_reports WHERE drill_id = $1", [req.params.drillId]);
    if (result.length === 0) {
      return res.status(404).json({ error: 'Compliance post-mortem not generated yet.', code: 'NOT_FOUND' });
    }
    res.json(result[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// --------------------------------------------------------------------------------------
// GENERAL AUDITS & USER MANAGEMENT ENDPOINTS
// --------------------------------------------------------------------------------------

// Get Audit Trail Logs
app.get('/api/audit', requireAuth, requireRole(['Admin', 'Auditor']), async (req, res) => {
  try {
    const logs = await query("SELECT * FROM audit_trail ORDER BY timestamp DESC LIMIT 200");
    res.json(logs);
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// User lists
app.get('/api/admin/users', requireAuth, requireRole(['Admin']), async (req, res) => {
  try {
    const list = await query("SELECT id, email, name, role, created_at FROM users ORDER BY email ASC");
    res.json(list);
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// Create User
app.post('/api/admin/users', requireAuth, requireRole(['Admin']), async (req: AuthRequest, res) => {
  const { name, email, role, password } = req.body;
  if (!name || !email || !role || !password) {
    return res.status(400).json({ error: 'All parameters (name, email, role, password) are required.', code: 'BAD_REQUEST' });
  }
  try {
    const passHash = await hashPassword(password);
    const result = await query(`
      INSERT INTO users (name, email, role, password_hash)
      VALUES ($1, $2, $3, $4) RETURNING id, name, email, role, created_at
    `, [name, email, role, passHash]);

    await logAudit(req.user!.email, req.user!.role, req.user!.id, 'CREATE_USER', `Account created: "${email}" (${role})`, null, req.ip);
    res.status(201).json(result[0]);
  } catch (err: any) {
    if (err.constraint || err.message?.includes('unique')) {
      return res.status(409).json({ error: 'User email already exists in system.', code: 'ALREADY_EXISTS' });
    }
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// Update Role
app.put('/api/admin/users/:id', requireAuth, requireRole(['Admin']), async (req: AuthRequest, res) => {
  const { role } = req.body;
  if (!role) {
    return res.status(400).json({ error: 'Role property required.', code: 'BAD_REQUEST' });
  }
  try {
    const result = await query("UPDATE users SET role = $1 WHERE id = $2 RETURNING email, name, role", [role, req.params.id]);
    if (result.length === 0) {
      return res.status(404).json({ error: 'User index mismatch.', code: 'NOT_FOUND' });
    }
    await logAudit(req.user!.email, req.user!.role, req.user!.id, 'UPDATE_USER_ROLE', `Role updated for "${result[0].email}" -> ${role}`, null, req.ip);
    res.json(result[0]);
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});

// Delete User
app.delete('/api/admin/users/:id', requireAuth, requireRole(['Admin']), async (req: AuthRequest, res) => {
  if (req.params.id === req.user!.id) {
    return res.status(403).json({ error: 'Identity exception: Refusing to delete active self-session user.', code: 'FORBIDDEN' });
  }
  try {
    const result = await query("DELETE FROM users WHERE id = $1 RETURNING email, name", [req.params.id]);
    if (result.length === 0) {
      return res.status(404).json({ error: 'User target index mismatch.', code: 'NOT_FOUND' });
    }
    await logAudit(req.user!.email, req.user!.role, req.user!.id, 'DELETE_USER', `Account "${result[0].email}" de-provisioned.`, null, req.ip);
    res.json({ message: 'User deleted.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message, code: 'INTERNAL_SERVER_ERROR' });
  }
});


// --------------------------------------------------------------------------------------
// SPA FALLBACK AND STATIC FILES ROUTING
// --------------------------------------------------------------------------------------
const distPath = path.join(process.cwd(), 'dist');
app.use(express.static(distPath));

app.get('*', (req, res) => {
  res.sendFile(path.join(distPath, 'index.html'));
});

// Server binding
app.listen(PORT, '0.0.0.0', () => {
  console.log(`[SERVER RUNNING] DR Walkthrough Agent backend listening at http://0.0.0.0:${PORT}`);
});
export default app;
