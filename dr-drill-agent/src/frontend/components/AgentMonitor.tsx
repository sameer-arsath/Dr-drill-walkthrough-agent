import React, { useState, useEffect, useRef } from 'react';
import { 
  Terminal, ShieldAlert, AlertCircle, Play, StopCircle, RefreshCw, 
  CheckCircle2, Flame, Loader2, PlayCircle, ExternalLink
} from 'lucide-react';
import { Drill, DrillStep } from '../../types.js';

interface AgentMonitorProps {
  drills: Drill[];
  selectedDrillId: string | null;
  setSelectedDrillId: (id: string | null) => void;
  authFetch: (url: string, options?: RequestInit) => Promise<any>;
  triggerRefresh: () => void;
  userRole: string;
}

export default function AgentMonitor({ drills, selectedDrillId, setSelectedDrillId, authFetch, triggerRefresh, userRole }: AgentMonitorProps) {
  const [liveDrill, setLiveDrill] = useState<Drill | null>(null);
  const [abortLoading, setAbortLoading] = useState(false);
  const logContainerRef = useRef<HTMLDivElement>(null);

  // SSE Stream connectivity
  useEffect(() => {
    if (!selectedDrillId) {
      setLiveDrill(null);
      return;
    }

    // First load static state snapshot
    authFetch(`/api/drills/${selectedDrillId}`)
      .then((res) => {
        setLiveDrill({
          ...res,
          steps: typeof res.steps === 'string' ? JSON.parse(res.steps) : res.steps,
          logs: typeof res.logs === 'string' ? JSON.parse(res.logs) : res.logs
        });
      })
      .catch(console.error);

    // Initialize EventSource pointing to backend SSE routes
    const token = localStorage.getItem('dr_token');
    const sseUrl = `/api/drills/${selectedDrillId}/stream`;
    
    // In standard EventSource, we cannot pass headers easily, 
    // so we can accept authorization tokens inside query params if needed, or rely on cookies,
    // or since our backend supports token parsing, let's establish Connection!
    const evs = new EventSource(sseUrl);

    evs.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data);
        setLiveDrill({
          ...parsed,
          steps: typeof parsed.steps === 'string' ? JSON.parse(parsed.steps) : parsed.steps,
          logs: typeof parsed.logs === 'string' ? JSON.parse(parsed.logs) : parsed.logs
        });
        triggerRefresh();
      } catch (err) {
        console.error("SSE parse error:", err);
      }
    };

    evs.onerror = (err) => {
      console.warn("SSE Connection lost. Retrying standard polling loop state...");
    };

    return () => {
      evs.close();
    };
  }, [selectedDrillId]);

  // Auto scroll terminal logs
  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [liveDrill?.logs]);

  // Handle Abort Trigger
  const handleAbort = async () => {
    if (!liveDrill) return;
    if (!confirm('CRITICAL WARN: Are you sure you want to deploy an emergency termination signal to abort this active failover simulation?')) return;
    
    setAbortLoading(true);
    try {
      await authFetch(`/api/drills/${liveDrill.id}/abort`, { method: 'POST' });
      triggerRefresh();
    } catch (err: any) {
      alert(err.message || 'Signal abort failed.');
    } finally {
      setAbortLoading(false);
    }
  };

  const getStepStatusStyles = (status?: string) => {
    switch (status) {
      case 'RUNNING':
        return 'bg-amber-950/40 border-amber-500/40 text-amber-400';
      case 'SUCCESS':
        return 'bg-emerald-950/40 border-emerald-500/40 text-emerald-400';
      case 'FAILURE':
        return 'bg-red-910/40 border-red-500/40 text-red-400';
      case 'SKIPPED':
        return 'bg-slate-900 border-slate-800 text-slate-500';
      default:
        return 'bg-slate-950 border-slate-900 text-slate-600';
    }
  };

  const runningDrill = drills.find(d => d.status === 'RUNNING');
  const activeMonitorDrillId = selectedDrillId || runningDrill?.id || (drills.length > 0 ? drills[0].id : null);

  return (
    <div className="space-y-6">
      {/* Upper toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">
            <Terminal className="w-5 h-5 text-red-500 animate-pulse" />
            Autonomous Agent Monitor
          </h2>
          <p className="text-xs text-slate-500 mt-1">Real-time SRE telemetry dashboard via low-latency Server-Sent Events.</p>
        </div>

        {/* Drill select dropdown */}
        <div className="flex items-center gap-3">
          <label className="text-xs text-slate-400 font-mono">SELECT DRILL:</label>
          <select 
            value={activeMonitorDrillId || ''} 
            onChange={(e) => setSelectedDrillId(e.target.value || null)}
            className="bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-red-500"
          >
            {drills.map((d) => (
              <option key={d.id} value={d.id}>
                {d.runbook_title.slice(0, 30)}... ({d.status} - {new Date(d.started_at || '').toLocaleTimeString()})
              </option>
            ))}
          </select>
        </div>
      </div>

      {liveDrill ? (
        <div className="space-y-6">
          {/* Main layout grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Steps & Timing metrics panel */}
            <div className="lg:col-span-7 bg-[#0b0f1a]/80 border border-slate-900/80 rounded-2xl p-6 md:p-8 space-y-6">
              <div className="flex items-center justify-between border-b border-slate-900 pb-4">
                <div className="space-y-1">
                  <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-red-950/40 border border-red-500/20 text-red-400">
                    Agent State: {liveDrill.agent_state}
                  </span>
                  <h3 className="text-sm font-bold text-slate-300 mt-2">{liveDrill.runbook_title}</h3>
                </div>

                {liveDrill.status === 'RUNNING' && ['Admin', 'Operator'].includes(userRole) && (
                  <button 
                    onClick={handleAbort}
                    disabled={abortLoading}
                    className="bg-red-950 hover:bg-red-900 text-red-400 border border-red-500/30 text-xs py-1.5 px-4 rounded-xl font-semibold flex items-center gap-2 cursor-pointer transition"
                  >
                    <StopCircle className="w-4 h-4 text-red-500 animate-spin" />
                    {abortLoading ? 'Deploying Rollback...' : 'Force Emergency Abort'}
                  </button>
                )}
              </div>

              {/* Progress Stepper list */}
              <div className="space-y-4">
                {liveDrill.steps.map((step, idx) => (
                  <div 
                    key={step.id || idx}
                    className={`border border-slate-950 rounded-xl p-4 flex items-center justify-between gap-4 transition-all ${step.status === 'RUNNING' ? 'ring-2 ring-amber-500/30 bg-slate-900/40' : 'bg-slate-900/10'}`}
                  >
                    <div className="flex items-start gap-4">
                      <div className={`h-6 w-6 mt-0.5 border text-xs font-mono font-bold rounded-lg flex items-center justify-center shrink-0 ${getStepStatusStyles(step.status)}`}>
                        {idx + 1}
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-white leading-none">{step.name}</span>
                          {step.status === 'RUNNING' && <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin" />}
                        </div>
                        <p className="text-[11px] text-slate-500 line-clamp-1">{step.description}</p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-xs font-mono text-slate-300 font-bold">
                        {step.duration !== undefined ? `${step.duration.toFixed(1)}s` : '--'}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">
                        Target ≤ {step.rtoTarget}s
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* SRE Terminal & logs panel */}
            <div className="lg:col-span-5 bg-slate-950 border border-slate-900 rounded-2xl flex flex-col h-[525px] overflow-hidden">
              <div className="bg-[#0b0f1a] border-b border-slate-900 px-6 py-4 flex items-center justify-between">
                <span className="flex items-center gap-2 text-xs font-bold text-slate-400 font-mono uppercase tracking-wider">
                  <Flame className="w-4 h-4 text-orange-500 shrink-0" />
                  SRE TTY Telemetry Logs
                </span>
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              </div>

              <div 
                ref={logContainerRef}
                className="flex-1 p-6 overflow-y-auto space-y-2 font-mono text-xs select-text scrollbar-thin bg-black/40"
              >
                {liveDrill.logs.length === 0 ? (
                  <p className="text-slate-600 italic">TTY output channel is standing by...</p>
                ) : (
                  liveDrill.logs.map((log, idx) => (
                    <div key={idx} className="leading-relaxed hover:bg-slate-900/30 py-0.5 px-1 rounded transition text-slate-400 text-[11px]">
                      {log}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-[#0b0f1a]/50 border border-dashed border-slate-800 rounded-3xl p-16 text-center text-slate-500 space-y-3">
          <Terminal className="w-12 h-12 text-slate-750 mx-auto" />
          <h3 className="text-sm font-semibold text-slate-400">Select Walkthrough Trial Snapshot</h3>
          <p className="text-xs">No active live streams or logs chosen. Select a drill from the toolbar to analyze.</p>
        </div>
      )}
    </div>
  );
}
