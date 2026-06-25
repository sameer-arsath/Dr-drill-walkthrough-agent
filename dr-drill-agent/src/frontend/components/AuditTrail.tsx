import React, { useState, useEffect } from 'react';
import { ShieldCheck, History, Search, Cpu, ListFilter, AlertCircle } from 'lucide-react';
import { AuditEvent } from '../../types.js';

interface AuditTrailProps {
  authFetch: (url: string) => Promise<any>;
  refetchTrigger: number;
}

export default function AuditTrail({ authFetch, refetchTrigger }: AuditTrailProps) {
  const [logs, setLogs] = useState<AuditEvent[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    authFetch('/api/audit')
      .then(setLogs)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [refetchTrigger]);

  const filteredLogs = logs.filter(log => {
    const rawStr = `${log.user_email} ${log.action} ${log.details || ''} ${log.user_role}`.toLowerCase();
    return rawStr.includes(search.toLowerCase());
  });

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-red-500" />
            Security Audit Trail
          </h2>
          <p className="text-xs text-slate-500 mt-1">Immutable, system-wide transaction ledger tracking all operator logins, drills, and AI decisions.</p>
        </div>

        {/* Search bar input */}
        <div className="relative w-full md:max-w-xs shrink-0 select-text">
          <input 
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2 text-xs text-white focus:outline-none focus:border-red-500"
            placeholder="Filter by email or action..."
          />
        </div>
      </div>

      {loading ? (
        <div className="bg-[#0b0f1a]/40 border border-slate-900 rounded-2xl p-16 text-center text-slate-500">
          <p className="text-xs font-mono">Synchronizing ledger lines...</p>
        </div>
      ) : filteredLogs.length === 0 ? (
        <div className="bg-[#0b0f1a]/50 border border-dashed border-slate-850 rounded-2xl p-12 text-center text-slate-500">
          <AlertCircle className="w-8 h-8 text-slate-700 mx-auto mb-2" />
          <p className="text-xs">No audit logs matching query guidelines.</p>
        </div>
      ) : (
        <div className="bg-[#0b0f1a]/80 border border-slate-900 rounded-2xl overflow-hidden shadow-xl">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-950 border-b border-slate-900 text-slate-400 font-mono text-[10px]">
                  <th className="py-3 px-4 uppercase font-semibold">ISO Timestamp</th>
                  <th className="py-3 px-4 uppercase font-semibold">SRE Operator Identity</th>
                  <th className="py-3 px-4 uppercase font-semibold">User Role</th>
                  <th className="py-3 px-4 uppercase font-semibold">Action Trigger</th>
                  <th className="py-3 px-4 uppercase font-semibold">Audit Details</th>
                  <th className="py-3 px-4 uppercase font-semibold">Operator IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900 font-mono text-[11px] text-slate-350">
                {filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-900/30 transition">
                    <td className="py-3.5 px-4 text-slate-500 text-[10px] whitespace-nowrap">
                      {new Date(log.timestamp).toISOString()}
                    </td>
                    <td className="py-3.5 px-4 font-bold text-slate-200">
                      {log.user_email}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="bg-slate-950 border border-slate-850 px-2 py-0.5 rounded text-[10px] text-slate-400 font-bold uppercase">
                        {log.user_role}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="text-red-400 font-semibold uppercase">{log.action}</span>
                    </td>
                    <td className="py-3.5 px-4 font-sans text-slate-300 max-w-sm leading-relaxed">
                      {log.details}
                    </td>
                    <td className="py-3.5 px-4 text-slate-500 text-[10px]">
                      {log.ip_address || '127.0.0.1'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
