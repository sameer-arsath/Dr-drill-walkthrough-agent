import React from 'react';
import { 
  Cpu, Database, RefreshCw, Layers, CheckCircle2, AlertTriangle, Activity, 
  MapPin, Radio, KeyRound
} from 'lucide-react';
import { Drill } from '../../types.js';

interface DevOpsConsoleProps {
  drills: Drill[];
}

export default function DevOpsConsole({ drills }: DevOpsConsoleProps) {
  // Compute active state based on latest drill
  const latestCompletedDrill = drills.find(d => d.status !== 'RUNNING');
  
  const isFailedOver = latestCompletedDrill?.status === 'SUCCESS' && 
                       latestCompletedDrill.steps.some(s => s.function === 'failover_database' && s.status === 'SUCCESS');

  const primaryDbStatus = isFailedOver ? 'OFFLINE (ISOLATED)' : 'ONLINE';
  const replicaDbStatus = isFailedOver ? 'PRIMARY (PROMOTED)' : 'REPLICATING (STANDBY)';
  const activeZone = isFailedOver ? 'AWS US-WEST-2 (BACKUP)' : 'AWS US-EAST-1 (PRIMARY)';
  const dnsRecordsPointer = isFailedOver ? 'aws-failover-lb.dragent.com' : 'aws-primary-lb.dragent.com';

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div>
        <h2 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">
          <Cpu className="w-5 h-5 text-red-500 animate-pulse" />
          Container Cluster Console
        </h2>
        <p className="text-xs text-slate-500 mt-1">Real-time status of underlying simulated cluster nodes, databases, and geo-routing channels.</p>
      </div>

      {/* Cluster Node map summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Core Primary Database Docker Container info */}
        <div className="bg-[#0b0f1a]/80 border border-slate-900 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-bold font-mono text-slate-400">
              <Database className="w-4.5 h-4.5 text-blue-400" />
              postgres-primary
            </span>
            <span className={`h-2.5 w-2.5 rounded-full ${isFailedOver ? 'bg-red-500 animate-pulse' : 'bg-emerald-500 animate-pulse'}`} />
          </div>
          
          <div className="space-y-3 font-mono text-xs text-slate-400 border-t border-slate-950 pt-3.5">
            <div className="flex justify-between">
              <span>Container Status:</span>
              <span className={isFailedOver ? 'text-red-400 font-bold' : 'text-emerald-400 font-bold'}>{primaryDbStatus}</span>
            </div>
            <div className="flex justify-between">
              <span>Primary Port:</span>
              <span>5432</span>
            </div>
            <div className="flex justify-between">
              <span>VPC Endpoint:</span>
              <span>pg-primary.dr.internal</span>
            </div>
            <div className="flex justify-between">
              <span>Write Lock:</span>
              <span>{isFailedOver ? 'ENABLED (ISOLATED)' : 'DISABLED'}</span>
            </div>
          </div>
        </div>

        {/* Replica Secondary Database Container info */}
        <div className="bg-[#0b0f1a]/80 border border-slate-900 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-bold font-mono text-slate-400">
              <Database className="w-4.5 h-4.5 text-orange-400" />
              postgres-replica
            </span>
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
          </div>
          
          <div className="space-y-3 font-mono text-xs text-slate-400 border-t border-slate-950 pt-3.5">
            <div className="flex justify-between">
              <span>Container Status:</span>
              <span className="text-emerald-400 font-bold">{replicaDbStatus}</span>
            </div>
            <div className="flex justify-between">
              <span>Secondary Port:</span>
              <span>5433</span>
            </div>
            <div className="flex justify-between">
              <span>VPC Endpoint:</span>
              <span>pg-standby.dr.internal</span>
            </div>
            <div className="flex justify-between">
              <span>WAL Replication Gap:</span>
              <span>{isFailedOver ? '0 bytes (PROMOTED)' : '0 bytes (STANDBY)'}</span>
            </div>
          </div>
        </div>

        {/* DNS / geo-routing and cluster orchestration */}
        <div className="bg-[#0b0f1a]/80 border border-slate-900 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-bold font-mono text-slate-400">
              <Radio className="w-4.5 h-4.5 text-indigo-400" />
              route53-dns-zones
            </span>
            <span className="h-2.5 w-2.5 rounded-full bg-indigo-500 animate-pulse" />
          </div>
          
          <div className="space-y-3 font-mono text-xs text-slate-400 border-t border-slate-950 pt-3.5">
            <div className="flex justify-between">
              <span>Convergence Zone:</span>
              <span className="text-indigo-400 font-bold">{activeZone}</span>
            </div>
            <div className="flex justify-between">
              <span>Primary TTL:</span>
              <span>5s (FAST_CONVERGE)</span>
            </div>
            <div className="flex justify-between">
              <span>Active DNS Pointer:</span>
              <span className="text-[10px] text-slate-300">{dnsRecordsPointer}</span>
            </div>
            <div className="flex justify-between">
              <span>Traffic Share:</span>
              <span>100% active routing</span>
            </div>
          </div>
        </div>
      </div>

      {/* Cluster Schema visual map */}
      <div className="bg-[#0b0f1a]/80 border border-slate-900 rounded-2xl p-6 md:p-8 space-y-4">
        <h3 className="text-xs uppercase tracking-wider font-bold text-slate-400">Failover Architectural Scheme Map</h3>

        <div className="border border-slate-950 rounded-2xl p-6 bg-slate-950/20 flex flex-col md:flex-row items-center justify-around gap-6 py-10 font-mono text-xs relative">
          
          {/* Node A */}
          <div className={`border rounded-xl p-4 w-48 text-center bg-slate-900/50 flex flex-col items-center gap-2 ${isFailedOver ? 'border-slate-800 opacity-40' : 'border-blue-500 bg-blue-950/10'}`}>
            <Database className={`w-8 h-8 ${isFailedOver ? 'text-slate-650' : 'text-blue-500'}`} />
            <span className="font-bold text-slate-200">postgres-primary</span>
            <span className="text-[10px] text-slate-500">us-east-1a (Active)</span>
            <span className={`text-[9px] font-bold py-0.5 px-2 rounded ${isFailedOver ? 'bg-slate-900 text-slate-500' : 'bg-emerald-950 text-emerald-400 border border-emerald-500/20'}`}>
              {isFailedOver ? 'ISOLATED' : 'MASTER (RW)'}
            </span>
          </div>

          {/* Connection replication bridge line */}
          <div className="flex flex-col items-center gap-1 shrink-0">
            <span className="text-[10px] text-slate-500 font-bold uppercase">WAL WAL REPLAY</span>
            <div className="flex items-center gap-1">
              <div className="h-1.5 w-1.5 rounded-full bg-slate-600" />
              <div className="h-[2px] w-24 bg-gradient-to-r from-blue-500 via-slate-600 to-emerald-500" />
              <div className="h-1.5 w-1.5 rounded-full bg-slate-600 animate-ping" />
            </div>
          </div>

          {/* Node B */}
          <div className={`border rounded-xl p-4 w-48 text-center bg-slate-900/50 flex flex-col items-center gap-2 ${isFailedOver ? 'border-emerald-500 bg-emerald-950/10' : 'border-slate-800'}`}>
            <Database className={`w-8 h-8 ${isFailedOver ? 'text-emerald-400' : 'text-slate-550'}`} />
            <span className="font-bold text-slate-200">postgres-replica</span>
            <span className="text-[10px] text-slate-500">us-west-2b (Failover)</span>
            <span className={`text-[9px] font-bold py-0.5 px-2 rounded ${isFailedOver ? 'bg-emerald-950 text-emerald-400 border border-emerald-500/20' : 'bg-amber-950 text-amber-400 border border-amber-500/20'}`}>
              {isFailedOver ? 'MASTER (PROMOTED)' : 'REPLICA (STANDBY)'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
