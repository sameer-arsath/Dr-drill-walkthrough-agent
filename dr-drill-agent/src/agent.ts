import { EventEmitter } from 'events';
import { query, transaction } from './db.js';
import { planDrill } from './gemini.js';
import { executeStepWithRetry } from './tools.js';
import { Drill, DrillStep, DrillStepExecution } from './types.js';

export const agentEvents = new EventEmitter();

export class AgentRunner {
  private drillId: string;
  private currentDrill: Drill | null = null;

  constructor(drillId: string) {
    this.drillId = drillId;
  }

  private async log(message: string) {
    const timestamp = new Date().toISOString();
    const formattedLog = `[${timestamp}] ${message}`;
    console.log(`[AGENT ${this.drillId}] ${message}`);

    if (this.currentDrill) {
      this.currentDrill.logs.push(formattedLog);
      // Keep only last 100 entries for stability
      this.currentDrill.logs = this.currentDrill.logs.slice(-100);
      
      // Update database
      await query(
        "UPDATE drills SET logs = $1 WHERE id = $2",
        [JSON.stringify(this.currentDrill.logs), this.drillId]
      );
      
      // Fire live stream update event
      agentEvents.emit('update', { drillId: this.drillId, data: this.currentDrill });
    }
  }

  public async run() {
    try {
      // 1. Load active drill from DB
      const drills = await query<any>("SELECT * FROM drills WHERE id = $1", [this.drillId]);
      if (drills.length === 0) {
        throw new Error("Target drill not found in database.");
      }

      const rawDrill = drills[0];
      this.currentDrill = {
        id: rawDrill.id,
        runbook_id: rawDrill.runbook_id,
        runbook_title: rawDrill.runbook_title,
        status: rawDrill.status,
        agent_state: rawDrill.agent_state,
        steps: typeof rawDrill.steps === 'string' ? JSON.parse(rawDrill.steps) : rawDrill.steps,
        logs: typeof rawDrill.logs === 'string' ? JSON.parse(rawDrill.logs) : rawDrill.logs,
        rto_compliance_ratio: rawDrill.rto_compliance_ratio,
        infra_snapshot: rawDrill.infra_snapshot
      };

      await this.log(`[STATE: RUNBOOK_LOADED] Autonomous agent loop loaded drill runbook context.`);
      this.currentDrill.agent_state = 'RUNBOOK_LOADED';
      await query("UPDATE drills SET agent_state = 'RUNBOOK_LOADED' WHERE id = $1", [this.drillId]);

      // 2. Planning Phase with Gemini
      await this.log(`[STATE: PLANNING] Invoking Gemini to analyze step sequencing dependencies and identify risks...`);
      this.currentDrill.agent_state = 'PLANNING';
      await query("UPDATE drills SET agent_state = 'PLANNING' WHERE id = $1", [this.drillId]);

      const planningReport = await planDrill(this.currentDrill.steps);
      await this.log(`[PLANNING] Gemini sequence confirmation: ${planningReport.recommendation}`);
      if (planningReport.risks.length > 0) {
        for (const risk of planningReport.risks) {
          await this.log(`[PLANNING WARNING] Identified hazard: ${risk}`);
        }
      }

      // 3. Execution Phase
      await this.log(`[STATE: EXECUTING] Starting autonomous runbook execution traversal...`);
      this.currentDrill.agent_state = 'EXECUTING';
      await query("UPDATE drills SET agent_state = 'EXECUTING' WHERE id = $1", [this.drillId]);

      let finalDrillStatus: 'SUCCESS' | 'FAILURE' = 'SUCCESS';

      for (let i = 0; i < this.currentDrill.steps.length; i++) {
        const step = this.currentDrill.steps[i];
        
        // Check if aborted in the background
        const liveDrillData = await query<any>("SELECT status FROM drills WHERE id = $1", [this.drillId]);
        if (liveDrillData[0] && liveDrillData[0].status === 'ABORTED') {
          await this.log(`[ABORTED] Active walkthrough terminated manually by operator.`);
          return;
        }

        await this.log(`[OBSERVE] Step ${i + 1}/${this.currentDrill.steps.length}: Preparing checkout criteria for "${step.name}"...`);
        step.status = 'RUNNING';
        step.startedAt = new Date().toISOString();
        
        // Update drills steps list
        await query(
          "UPDATE drills SET steps = $1 WHERE id = $2",
          [JSON.stringify(this.currentDrill.steps), this.drillId]
        );
        agentEvents.emit('update', { drillId: this.drillId, data: this.currentDrill });

        // Trigger real child process spawn inside the tools wrapper
        const executionResult = await executeStepWithRetry(
          step,
          async (msg) => { await this.log(msg); }
        );

        // Calculate timing and compliance
        const completedAt = executionResult.completedAt;
        const actual_duration_s = executionResult.durationMs / 1000;
        const rto_met = actual_duration_s <= step.rtoTarget;

        step.status = executionResult.status;
        step.duration = actual_duration_s;
        step.completedAt = completedAt;
        step.output = executionResult.stdout;
        step.error = executionResult.stderr;
        step.attempt = executionResult.attempt;

        // Compile evidence_json
        const evidence_json = {
          toolName: step.function,
          exitCode: executionResult.exitCode,
          stdout: executionResult.stdout,
          stderr: executionResult.stderr,
          startedAt: executionResult.startedAt,
          completedAt,
          durationMs: executionResult.durationMs,
          attempt: executionResult.attempt,
          rtoTargetMs: step.rtoTarget * 1000,
          rtoMet: rto_met
        };

        // Write atomic step changes inside a DB transaction to satisfy requirements!
        await transaction(async (client) => {
          // A: Insert immutable step audit details
          await client.query(`
            INSERT INTO drill_step_executions (
              drill_id, step_id, step_name, tool_function, rto_target_s, 
              actual_duration_s, rto_met, status, stdout, stderr, 
              exit_code, started_at, completed_at, evidence_json
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
          `, [
            this.drillId, step.id, step.name, step.function, step.rtoTarget,
            actual_duration_s, rto_met, step.status, executionResult.stdout,
            executionResult.stderr, executionResult.exitCode, executionResult.startedAt,
            completedAt, JSON.stringify(evidence_json)
          ]);

          // B: Update drills steps state
          await client.query(
            "UPDATE drills SET steps = $1 WHERE id = $2",
            [JSON.stringify(this.currentDrill!.steps), this.drillId]
          );
        });

        agentEvents.emit('update', { drillId: this.drillId, data: this.currentDrill });

        if (step.status === 'FAILURE') {
          finalDrillStatus = 'FAILURE';
          await this.log(`[REASON] SRE agent identified fatal failure on step "${step.name}". Escalating rollback alerts...`);
          break; // Abort sequential runbook logic on hard failover error
        }
      }

      // 4. Verifying / Report Synthesizing
      await this.log(`[STATE: VERIFYING] Executed core sequence. Commencing final compliance audit checks...`);
      this.currentDrill.agent_state = 'VERIFYING';
      await query("UPDATE drills SET agent_state = 'VERIFYING' WHERE id = $1", [this.drillId]);

      // Calculate SLA met count
      const totalSteps = this.currentDrill.steps.length;
      const passedSteps = this.currentDrill.steps.filter(s => s.status === 'SUCCESS');
      const rtoMetSteps = this.currentDrill.steps.filter(s => {
        return s.status === 'SUCCESS' && (s.duration || 0) <= s.rtoTarget;
      });
      const complianceRatio = totalSteps > 0 ? Math.round((rtoMetSteps.length / totalSteps) * 100) : 0;

      this.currentDrill.status = finalDrillStatus === 'SUCCESS' ? 'SUCCESS' : 'FAILURE';
      this.currentDrill.agent_state = finalDrillStatus === 'SUCCESS' ? 'COMPLETED' : 'FAILED';
      this.currentDrill.completed_at = new Date().toISOString();
      this.currentDrill.rto_compliance_ratio = complianceRatio;

      await query(`
        UPDATE drills 
        SET status = $1, agent_state = $2, completed_at = $3, rto_compliance_ratio = $4 
        WHERE id = $5
      `, [
        this.currentDrill.status, this.currentDrill.agent_state, 
        this.currentDrill.completed_at, complianceRatio, this.drillId
      ]);

      await this.log(`[STATE: ${this.currentDrill.agent_state}] Runbook traversal process resolved. Final result status: ${this.currentDrill.status}`);
      agentEvents.emit('update', { drillId: this.drillId, data: this.currentDrill });

    } catch (err: any) {
      console.error(`[AGENT EXCEPTION] Error executing drill execution runner:`, err);
      if (this.currentDrill) {
        this.currentDrill.status = 'FAILURE';
        this.currentDrill.agent_state = 'FAILED';
        this.currentDrill.completed_at = new Date().toISOString();
        await query(
          "UPDATE drills SET status = 'FAILURE', agent_state = 'FAILED', completed_at = $1 WHERE id = $2",
          [this.currentDrill.completed_at, this.drillId]
        );
        await this.log(`[CRITICAL EXCEPTION] Autonomous thread aborted: ${err.message || err}`);
      }
    }
  }
}
