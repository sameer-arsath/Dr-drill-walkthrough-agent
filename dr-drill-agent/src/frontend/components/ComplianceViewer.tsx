import React, { useState, useEffect } from 'react';
import { 
  FileCheck, Shield, CheckCircle2, XCircle, AlertTriangle, Cpu, 
  ArrowRight, FileSpreadsheet, Loader2, Award
} from 'lucide-react';
import { Drill, ComplianceReport } from '../../types.js';

interface ComplianceViewerProps {
  drills: Drill[];
  selectedDrillId: string | null;
  setSelectedDrillId: (id: string | null) => void;
  authFetch: (url: string, options?: RequestInit) => Promise<any>;
}

export default function ComplianceViewer({ drills, selectedDrillId, setSelectedDrillId, authFetch }: ComplianceViewerProps) {
  const [report, setReport] = useState<ComplianceReport | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load report
  useEffect(() => {
    if (!selectedDrillId) return;
    
    setError(null);
    setReport(null);
    authFetch(`/api/reports/${selectedDrillId}`)
      .then(setReport)
      .catch((err) => {
        // Fallback: report doesn't exist yet but can be generated
        console.log("No report found for selected drill:", err.message);
      });
  }, [selectedDrillId]);

  // Generate Report
  const handleGenerateReport = async () => {
    if (!selectedDrillId) return;
    setGenerating(true);
    setError(null);
    try {
      const res = await authFetch('/api/reports/generate', {
        method: 'POST',
        body: JSON.stringify({ drillId: selectedDrillId })
      });
      setReport(res.report);
    } catch (err: any) {
      setError(err.message || 'Report generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const completedDrills = drills.filter(d => d.status !== 'RUNNING');
  const activeDrillId = selectedDrillId || (completedDrills.length > 0 ? completedDrills[0].id : null);
  const targetDrill = drills.find(d => d.id === activeDrillId);

  return (
    <div className="space-y-6">
      {/* Upper toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-red-500" />
            Compliance Certifications
          </h2>
          <p className="text-xs text-slate-500 mt-1">SLA matrices and smart ISO / SOC 2 check reports synthesized via LLM Microservices.</p>
        </div>

        {/* Drill select dropdown */}
        <div className="flex items-center gap-3">
          <label className="text-xs text-slate-400 font-mono">SELECT COMPLETED DRILL:</label>
          <select 
            value={activeDrillId || ''} 
            onChange={(e) => setSelectedDrillId(e.target.value || null)}
            className="bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-red-500"
          >
            {completedDrills.map((d) => (
              <option key={d.id} value={d.id}>
                {d.runbook_title.slice(0, 30)}... ({d.status} - {new Date(d.started_at || '').toLocaleDateString()})
              </option>
            ))}
          </select>
        </div>
      </div>

      {targetDrill ? (
        <div className="space-y-6">
          {report ? (
            <div className="space-y-6">
              {/* Compliance score cards */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="bg-[#0b0f1a]/80 border border-slate-900 rounded-2xl p-5 flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-[10px] uppercase font-mono tracking-wider text-slate-500">SLA Conformity</p>
                    <p className="text-2xl font-bold text-white font-mono">{report.rto_compliance_percent}%</p>
                  </div>
                  <Award className="w-8 h-8 text-red-500 opacity-60" />
                </div>

                <div className="bg-[#0b0f1a]/80 border border-slate-900 rounded-2xl p-5 flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-[10px] uppercase font-mono tracking-wider text-slate-500">RTO Met Steps</p>
                    <p className="text-2xl font-bold text-white font-mono">{report.rto_met} / {report.total_steps}</p>
                  </div>
                  <CheckCircle2 className="w-8 h-8 text-emerald-500 opacity-60" />
                </div>

                <div className="bg-[#0b0f1a]/80 border border-slate-900 rounded-2xl p-5 flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-[10px] uppercase font-mono tracking-wider text-slate-500">Accumulated RTO</p>
                    <p className="text-2xl font-bold text-white font-mono">{report.total_duration_s.toFixed(1)}s</p>
                  </div>
                  <Cpu className="w-8 h-8 text-sky-500 opacity-60" />
                </div>

                <div className="bg-[#0b0f1a]/80 border border-slate-900 rounded-2xl p-5 flex items-center justify-between">
                  <div className="space-y-1">
                    <p className="text-[10px] uppercase font-mono tracking-wider text-slate-500">Certificate State</p>
                    <span className={`inline-block py-0.5 px-2.5 rounded text-[10px] font-bold uppercase tracking-wide font-mono ${report.is_compliant ? 'bg-emerald-950 text-emerald-400 border border-emerald-500/20' : 'bg-red-950 text-red-400 border border-red-500/20'}`}>
                      {report.is_compliant ? 'Soc 2 Compliant' : 'Non-Compliant'}
                    </span>
                  </div>
                  <Shield className="w-8 h-8 text-purple-500 opacity-60" />
                </div>
              </div>

              {/* In-depth summaries split layout */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Executive summaries */}
                <div className="lg:col-span-6 bg-[#0b0f1a]/80 border border-slate-900 rounded-2xl p-6 md:p-8 space-y-4">
                  <h3 className="text-xs uppercase tracking-wider font-bold text-slate-400">Executive Summary</h3>
                  <p className="text-xs text-slate-300 leading-relaxed font-sans">{report.executive_summary}</p>
                </div>

                <div className="lg:col-span-6 bg-[#0b0f1a]/80 border border-slate-900 rounded-2xl p-6 md:p-8 space-y-4">
                  <h3 className="text-xs uppercase tracking-wider font-bold text-slate-400">Technical Post-Mortem SRE Details</h3>
                  <p className="text-xs text-slate-300 leading-relaxed font-sans whitespace-pre-wrap">{report.technical_summary}</p>
                </div>
              </div>

              {/* SOC2 Auditor validation check table */}
              <div className="bg-[#0b0f1a]/80 border border-slate-900 rounded-2xl p-6 md:p-8 space-y-4">
                <h3 className="text-xs uppercase tracking-wider font-bold text-slate-400">SOC 2 CC7.3 / ISO 27001 Auditor Checklist</h3>
                
                <div className="overflow-x-auto border border-slate-950 rounded-xl bg-slate-950/20">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-950 border-b border-slate-900 text-slate-400 font-mono text-[10px]">
                        <th className="py-3 px-4 uppercase font-semibold">Standard Reference Rule</th>
                        <th className="py-3 px-4 uppercase font-semibold">Result Status</th>
                        <th className="py-3 px-4 uppercase font-semibold">Auditor Log Evidence</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-900">
                      {(typeof report.auditor_checklist === 'string' ? JSON.parse(report.auditor_checklist) : report.auditor_checklist).map((item: any, idx: number) => (
                        <tr key={idx} className="hover:bg-slate-900/30 transition text-[11px] text-slate-300">
                          <td className="py-3 px-4 font-semibold text-slate-200">{item.rule}</td>
                          <td className="py-3 px-4">
                            <span className={`inline-flex items-center gap-1.5 py-0.5 px-2 rounded-md font-mono font-bold text-[9px] uppercase ${item.passed ? 'bg-emerald-950/50 border border-emerald-500/20 text-emerald-400' : 'bg-red-950/50 border border-red-500/25 text-red-400'}`}>
                              {item.passed ? 'PASSED' : 'FAILED'}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-slate-400">{item.evidence}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-[#0b0f1a]/50 border border-dashed border-slate-800 rounded-3xl p-16 text-center space-y-4">
              <FileCheck className="w-12 h-12 text-slate-750 mx-auto" />
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-400">Generate Compliance Certification</h3>
                <p className="text-xs text-slate-500">Generate SOC 2 audit mappings and SRE post-mortems via LLM automation.</p>
              </div>

              {error && (
                <div className="bg-red-950/35 border border-red-500/15 max-w-md mx-auto p-3 rounded-xl text-xs text-red-400 flex items-center gap-2 justify-center">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
                  <span>{error}</span>
                </div>
              )}

              <button 
                onClick={handleGenerateReport}
                disabled={generating}
                className="bg-red-600 hover:bg-red-500 active:bg-red-700 disabled:bg-slate-850 text-white text-xs font-semibold py-2.5 px-6 rounded-xl shadow-lg transition flex items-center gap-2 mx-auto cursor-pointer"
              >
                {generating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Engaging Gemini Auditor...
                  </>
                ) : (
                  <>
                    <Award className="w-4 h-4" />
                    Synthesize Compliance Post-Mortem
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-slate-900/10 border border-dashed border-slate-800 rounded-3xl p-12 text-center text-slate-500">
          <Award className="w-12 h-12 text-slate-750 mx-auto mb-4" />
          <p className="text-sm font-semibold text-slate-400">Select Active Walkthrough Trial</p>
          <p className="text-xs mt-1">Choose a resolved or failed drill schema from the toolbar to review.</p>
        </div>
      )}
    </div>
  );
}
