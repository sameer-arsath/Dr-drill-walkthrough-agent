import { GoogleGenAI, Type } from "@google/genai";
import { RunbookStep } from "./types.js";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

let aiInstance: GoogleGenAI | null = null;

function getGemini(): GoogleGenAI {
  if (!aiInstance) {
    if (!GEMINI_API_KEY) {
      console.warn("GEMINI_API_KEY environment variable is not defined. AI interactions will fail.");
    }
    aiInstance = new GoogleGenAI({
      apiKey: GEMINI_API_KEY || "stub-key-for-local-runs-without-ai",
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  }
  return aiInstance;
}

/**
 * MD / Doc Ingestion parsing using structured Gemini outputs
 */
export async function parseRunbook(rawMarkdown: string): Promise<RunbookStep[]> {
  const ai = getGemini();
  const prompt = `System: You are a DR runbook parser. Extract all steps from the following Markdown runbook.
For each step return a JSON array matching this schema exactly:
[{
  "id": "step-N",
  "name": "string",
  "function": "check_network|stop_primary_replica|failover_database|verify_read_write|dns_switchover|custom_shell",
  "rtoTarget": <integer seconds>,
  "description": "string"
}]
Return only valid JSON. No markdown fences, no explanation.

Runbook Markdown:
${rawMarkdown}`;

  try {
    const res = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              name: { type: Type.STRING },
              function: { type: Type.STRING },
              rtoTarget: { type: Type.INTEGER },
              description: { type: Type.STRING }
            },
            required: ["id", "name", "function", "rtoTarget", "description"]
          }
        }
      }
    });

    const jsonText = res.text?.trim() || "[]";
    return JSON.parse(jsonText) as RunbookStep[];
  } catch (err) {
    console.error("[GEMINI PARSER ERR] Failed to digest runbook structure:", err);
    throw new Error("Unable to parse runbook steps utilizing LLM microservice.");
  }
}

/**
 * Pre-Execution Planning verification utilizing Gemini logical sequencing checks
 */
export async function planDrill(steps: RunbookStep[]): Promise<{ approvedOrder: string[]; risks: string[]; recommendation: string }> {
  const ai = getGemini();
  const prompt = `System: You are a Principal SRE Agent specializing in site reliability and database failover engineering.
Analyze the following proposed DR steps for dependency order correctness, potential deadlocks, data safety split-brain hazards, and configuration risk.
Provide your response in JSON matching:
{
  "approvedOrder": ["id1", "id2"],
  "risks": ["list of structural risks"],
  "recommendation": "Executive high-level recommendation"
}

Steps Proposed:
${JSON.stringify(steps, null, 2)}`;

  try {
    const res = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            approvedOrder: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            risks: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            },
            recommendation: { type: Type.STRING }
          },
          required: ["approvedOrder", "risks", "recommendation"]
        }
      }
    });

    const text = res.text?.trim() || "{}";
    return JSON.parse(text);
  } catch (err) {
    console.error("[GEMINI PLANNER ERR] Planning check failed:", err);
    return {
      approvedOrder: steps.map(s => s.id),
      risks: ["Skipped visual order checks because Gemini plan services returned an error."],
      recommendation: "Execute using sequentially defined default runbook order."
    };
  }
}

/**
 * Comprehensive compliance post-mortem report auditor utilizing Gemini
 */
export async function generateComplianceReport(
  drillTitle: string,
  status: string,
  totalDurationS: number,
  stepsJson: string
): Promise<any> {
  const ai = getGemini();
  const prompt = `System: You are a Principal DR Consultant auditing a Disaster Recovery drill.
Generate a JSON response with:
{
  "executiveSummary": "1-paragraph CTO-level summary of drill outcome, compliance status, and business risk",
  "technicalSummary": "Detailed SRE/DBA summary: each step name, actual duration vs RTO target, pass/fail, specific failure reasons if any",
  "auditorChecklist": [
    { "rule": "SOC 2 CC7.3 – Resilience Test Documented", "passed": true, "evidence": "specific evidence string" },
    { "rule": "ISO 27001 A.17.1.3 – Recovery Procedures Verified", "passed": true, "evidence": "..." },
    { "rule": "RTO SLA ≥80% Steps Met Target", "passed": true, "evidence": "X of Y steps met RTO" },
    { "rule": "Full Audit Trail Maintained", "passed": true, "evidence": "..." },
    { "rule": "Database Read/Write Verified Post-Failover", "passed": true, "evidence": "..." }
  ]
}

Drill name: ${drillTitle}
Drill status: ${status}
Total duration: ${totalDurationS}s
Steps executed:
${stepsJson}`;

  try {
    const res = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            executiveSummary: { type: Type.STRING },
            technicalSummary: { type: Type.STRING },
            auditorChecklist: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  rule: { type: Type.STRING },
                  passed: { type: Type.BOOLEAN },
                  evidence: { type: Type.STRING }
                },
                required: ["rule", "passed", "evidence"]
              }
            }
          },
          required: ["executiveSummary", "technicalSummary", "auditorChecklist"]
        }
      }
    });

    const text = res.text?.trim() || "{}";
    return JSON.parse(text);
  } catch (err) {
    console.error("[GEMINI COMPLIANCE ERR] Error synthesizing auditing post-mortem:", err);
    throw new Error("Compliance synthesizing services offline.");
  }
}
