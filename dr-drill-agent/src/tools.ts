import { execFile } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import fs from 'fs';
import { DrillStep } from './types.js';

const execFileAsync = promisify(execFile);

export interface SpawnResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
}

/**
 * Executes a tool script by spawning python3 or node depending on mapping
 */
export async function spawnTool(toolFunction: string, rtoTargetS: number): Promise<SpawnResult> {
  const startedAt = new Date().toISOString();
  const startTime = Date.now();
  
  // Set up paths
  const toolDir = path.join(process.cwd(), 'tools');
  const customPythonPath = path.join(toolDir, `${toolFunction}.py`);
  const customNodePath = path.join(toolDir, `${toolFunction}.js`);
  
  let executable = 'python3';
  let args: string[] = [];
  
  if (toolFunction === 'verify_read_write') {
    if (!fs.existsSync(customNodePath)) {
      throw new Error(`CRITICAL: Hard failure trigger! Required verification script not found: ${customNodePath}`);
    }
    executable = 'node';
    args = [customNodePath, '--rto-seconds', String(rtoTargetS)];
    if (process.env.DRY_RUN === 'true') {
      args.push('--dry-run');
    }
  } else {
    if (!fs.existsSync(customPythonPath)) {
      throw new Error(`CRITICAL: Hard failure trigger! Required runbook automation script not found: ${customPythonPath}`);
    }
    executable = 'python3';
    args = [customPythonPath, '--rto-seconds', String(rtoTargetS)];
    if (process.env.DRY_RUN === 'true') {
      args.push('--dry-run');
    }
  }

  // Inject timeout margins
  const timeoutMs = (rtoTargetS + 5) * 1000;
  
  try {
    const { stdout, stderr } = await execFileAsync(executable, args, {
      timeout: timeoutMs,
      env: { ...process.env }
    });
    
    const durationMs = Date.now() - startTime;
    return {
      exitCode: 0,
      stdout,
      stderr: stderr || '',
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs
    };
  } catch (err: any) {
    const durationMs = Date.now() - startTime;
    console.error(`[SPAWN FAIL] Tool ${toolFunction} process exited:`, err.message || err);
    return {
      exitCode: err.code || 1,
      stdout: err.stdout || '',
      stderr: err.stderr || err.message || 'Process timed out or rejected.',
      startedAt,
      completedAt: new Date().toISOString(),
      durationMs
    };
  }
}

/**
 * Handles the retry loop and state management inside the runbook
 */
export async function executeStepWithRetry(
  step: DrillStep,
  logCallback: (msg: string) => Promise<void>,
  maxRetries = 2
): Promise<{ status: 'SUCCESS' | 'FAILURE' | 'SKIPPED'; stdout: string; stderr: string; exitCode: number; attempt: number; startedAt: string; completedAt: string; durationMs: number }> {
  
  let lastResult: SpawnResult | null = null;
  
  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    await logCallback(`[EXECUTE] Launching step "${step.name}" (Attempt ${attempt}/${maxRetries + 1}) using ${step.function}`);
    
    try {
      lastResult = await spawnTool(step.function, step.rtoTarget);
    } catch (err: any) {
      await logCallback(`[FATAL ERROR] Critical execution abort: ${err.message}`);
      return {
        status: 'FAILURE',
        stdout: '',
        stderr: err.message || 'Fatal execution error.',
        exitCode: 1,
        attempt,
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: 0
      };
    }
    
    if (lastResult.exitCode === 0) {
      await logCallback(`[VERIFY] Step "${step.name}" completed successfully on attempt ${attempt}. Code 0.`);
      return {
        status: 'SUCCESS',
        stdout: lastResult.stdout,
        stderr: lastResult.stderr,
        exitCode: 0,
        attempt,
        startedAt: lastResult.startedAt,
        completedAt: lastResult.completedAt,
        durationMs: lastResult.durationMs
      };
    }
    
    await logCallback(`[WARN] Step "${step.name}" failed verification with exit code ${lastResult.exitCode}. Stderr: ${lastResult.stderr.slice(0, 100)}...`);
    
    if (attempt <= maxRetries) {
      const waitMs = 2000;
      await logCallback(`[RETRY] Standing by ${waitMs / 1000}s before triggering retry ${attempt}/${maxRetries}...`);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
  
  const finalRes = lastResult!;
  await logCallback(`[FAILURE] Step "${step.name}" exceeded maximum retry allocation limits. Marking FAILED.`);
  return {
    status: 'FAILURE',
    stdout: finalRes.stdout,
    stderr: finalRes.stderr,
    exitCode: finalRes.exitCode,
    attempt: maxRetries + 1,
    startedAt: finalRes.startedAt,
    completedAt: finalRes.completedAt,
    durationMs: finalRes.durationMs
  };
}
