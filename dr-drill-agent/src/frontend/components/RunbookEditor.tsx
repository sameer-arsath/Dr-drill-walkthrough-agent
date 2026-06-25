import React, { useState, useRef } from 'react';
import { 
  FileText, Play, Plus, Trash, HelpCircle, Upload, CheckSquare, Clock, 
  ChevronRight, AlertTriangle 
} from 'lucide-react';
import { Runbook, Drill, RunbookStep } from '../../types.js';

interface RunbookEditorProps {
  runbooks: Runbook[];
  drills: Drill[];
  authFetch: (url: string, options?: RequestInit) => Promise<any>;
  triggerRefresh: () => void;
  userRole: string;
}

export default function RunbookEditor({ runbooks, drills, authFetch, triggerRefresh, userRole }: RunbookEditorProps) {
  const [selectedRunbook, setSelectedRunbook] = useState<Runbook | null>(null);
  
  // Create / Import Modals
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [runDrillLoading, setRunDrillLoading] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  // Manual form states
  const [manualTitle, setManualTitle] = useState('');
  const [manualDesc, setManualDesc] = useState('');
  const [manualMarkdown, setManualMarkdown] = useState('');
  
  // Ingest state
  const [ingestTitle, setIngestTitle] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Handle runbook selection
  const handleSelectRunbook = (rb: Runbook) => {
    setSelectedRunbook(rb);
  };

  // Submit manual runbook
  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await authFetch('/api/runbooks/import-markdown', {
        method: 'POST',
        body: JSON.stringify({
          title: manualTitle,
          description: manualDesc,
          raw_markdown: manualMarkdown
        })
      });
      setIsManualModalOpen(false);
      setManualTitle('');
      setManualDesc('');
      setManualMarkdown('');
      triggerRefresh();
    } catch (err: any) {
      alert(err.message || 'Verification failure parsing markdown.');
    }
  };

  // Drag and Drop files
  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    setFileError(null);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      await uploadFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    if (e.target.files && e.target.files[0]) {
      await uploadFile(e.target.files[0]);
    }
  };

  const uploadFile = async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('title', ingestTitle || file.name.split('.')[0]);

    try {
      const response = await fetch('/api/runbooks/upload-document', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('dr_token')}`
        },
        body: formData
      });
      
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || 'Server rejected file upload parsing.');
      }
      setIsUploadModalOpen(false);
      setIngestTitle('');
      triggerRefresh();
    } catch (err: any) {
      setFileError(err.message || 'File upload parsed with errors.');
    }
  };

  // Start active walkthrough drill
  const handleStartDrill = async (runbookId: string) => {
    setRunDrillLoading(runbookId);
    try {
      await authFetch('/api/drills/start', {
        method: 'POST',
        body: JSON.stringify({ runbookId })
      });
      triggerRefresh();
    } catch (err: any) {
      alert(err.message || 'Drill validation conflict or active walkthrough running.');
    } finally {
      setRunDrillLoading(null);
    }
  };

  // Delete runbook
  const handleDeleteRunbook = async (e: React.MouseEvent, runbookId: string) => {
    e.stopPropagation();
    if (!confirm('Are you sure you want to permanently remove this runbook and associated configurations?')) return;
    try {
      await authFetch(`/api/runbooks/${runbookId}`, { method: 'DELETE' });
      if (selectedRunbook?.id === runbookId) setSelectedRunbook(null);
      triggerRefresh();
    } catch (err: any) {
      alert(err.message || 'De-provisioning failed.');
    }
  };

  const activeRb = selectedRunbook || runbooks[0];

  return (
    <div className="space-y-6">
      {/* Sub header toolbar */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">
            <FileText className="w-5 h-5 text-red-500" />
            Configured DR Runbooks
          </h2>
          <p className="text-xs text-slate-500 mt-1">Ingest, structure, and initiate automated disaster recovery test trials.</p>
        </div>

        {['Admin', 'Operator'].includes(userRole) && (
          <div className="flex items-center gap-3">
            <button 
              onClick={() => setIsUploadModalOpen(true)}
              className="bg-slate-900 hover:bg-slate-800 border border-slate-800 text-white rounded-xl py-2 px-4 text-xs font-semibold flex items-center gap-2 transition cursor-pointer"
            >
              <Upload className="w-4 h-4 text-slate-400" />
              Upload Doc
            </button>
            <button 
              onClick={() => setIsManualModalOpen(true)}
              className="bg-red-600 hover:bg-red-500 text-white rounded-xl py-2 px-4 text-xs font-semibold flex items-center gap-2 shadow-lg shadow-red-500/15 transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Ingest Markdown
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Runbook cards listing */}
        <div className="lg:col-span-4 space-y-4">
          {runbooks.length === 0 ? (
            <div className="bg-slate-900/40 border border-slate-900 border-dashed rounded-2xl p-8 text-center text-slate-500 space-y-2">
              <AlertTriangle className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-400">No Runbooks Discovered</p>
              <p className="text-xs">Click Ingest Markdown or Upload Doc to parse SRE scripts.</p>
            </div>
          ) : (
            runbooks.map((rb) => (
              <div 
                key={rb.id}
                onClick={() => handleSelectRunbook(rb)}
                className={`border rounded-2xl p-5 cursor-pointer hover:bg-slate-900/50 transition-all ${activeRb?.id === rb.id ? 'bg-slate-900 border-red-500/50 shadow-md' : 'bg-[#0b0f1a]/80 border-slate-900'}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-white line-clamp-1">{rb.title}</h3>
                    <p className="text-xs text-slate-500 line-clamp-2 h-8">{rb.description}</p>
                  </div>
                  {userRole === 'Admin' && (
                    <button 
                      onClick={(e) => handleDeleteRunbook(e, rb.id)}
                      className="text-slate-500 hover:text-red-400 p-1 rounded-lg hover:bg-slate-950 transition"
                      title="De-provision runbook"
                    >
                      <Trash className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between border-t border-slate-950 mt-4 pt-3 text-xs text-slate-400 font-mono">
                  <span className="flex items-center gap-1">
                    <CheckSquare className="w-3.5 h-3.5" />
                    {typeof rb.steps === 'string' ? JSON.parse(rb.steps).length : rb.steps.length} Steps
                  </span>
                  <span className="flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    RTO Target: {
                      (typeof rb.steps === 'string' ? JSON.parse(rb.steps) : rb.steps).reduce((acc: number, cur: any) => acc + (cur.rtoTarget || 0), 0)
                    }s
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Selected Runbook specs and details */}
        <div className="lg:col-span-8">
          {activeRb ? (
            <div className="bg-[#0b0f1a]/80 border border-slate-900/80 rounded-2xl p-6 md:p-8 space-y-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-900 pb-5">
                <div>
                  <h3 className="text-lg font-bold text-white leading-tight">{activeRb.title}</h3>
                  <p className="text-xs text-slate-400 mt-1">{activeRb.description}</p>
                </div>

                {['Admin', 'Operator'].includes(userRole) && (
                  <button 
                    disabled={runDrillLoading === activeRb.id}
                    onClick={() => handleStartDrill(activeRb.id)}
                    className="bg-red-600 hover:bg-red-500 disabled:bg-slate-800 text-white font-semibold text-xs py-2.5 px-5 rounded-xl flex items-center justify-center gap-2 shadow-lg shadow-red-500/10 cursor-pointer self-start md:self-auto transition"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {runDrillLoading === activeRb.id ? 'Planning Drill Flow...' : 'Launch Automated Drill'}
                  </button>
                )}
              </div>

              {/* Steps checklist layout details */}
              <div className="space-y-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">Functional Process Checklist</h4>
                <div className="space-y-3">
                  {(typeof activeRb.steps === 'string' ? JSON.parse(activeRb.steps) : activeRb.steps).map((step: RunbookStep, idx: number) => (
                    <div 
                      key={step.id || idx}
                      className="bg-slate-900/60 border border-slate-950/60 rounded-xl p-4 flex items-start gap-4 hover:border-slate-800 transition"
                    >
                      <div className="h-6 w-6 rounded-lg bg-slate-950 border border-slate-800 text-slate-400 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                        {idx + 1}
                      </div>

                      <div className="flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <h5 className="text-xs font-bold text-slate-200">{step.name}</h5>
                          <span className="bg-red-950/40 border border-red-500/20 text-red-400 text-[10px] font-mono py-0.5 px-2 rounded-md">
                            RTO: {step.rtoTarget}s
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 leading-relaxed">{step.description}</p>
                        
                        <div className="flex items-center gap-3 pt-2 text-[10px] text-slate-500 font-mono">
                          <span>Exec mapping:</span>
                          <span className="bg-slate-950 border border-slate-850 px-2 py-0.5 rounded text-slate-400">
                            {step.function}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* RAW Markdown specifications */}
              <div className="border-t border-slate-900 pt-6 space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">Parsed Raw Markdown Spec</h4>
                <div className="bg-slate-950 border border-slate-900/50 rounded-xl p-4 max-h-60 overflow-y-auto font-mono text-xs text-slate-400 leading-relaxed whitespace-pre-wrap">
                  {activeRb.raw_markdown}
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-slate-900/20 border border-dashed border-slate-800 rounded-3xl p-12 text-center text-slate-500">
              <FileText className="w-12 h-12 text-slate-750 mx-auto mb-4" />
              <p className="text-sm font-semibold text-slate-400">No Runbook Selected</p>
              <p className="text-xs mt-1">Select a config card to view functional steps layout.</p>
            </div>
          )}
        </div>
      </div>

      {/* Manual Markdown input Modal */}
      {isManualModalOpen && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/50">
              <h3 className="text-sm font-bold text-white">Ingest Runbook via Markdown</h3>
              <button onClick={() => setIsManualModalOpen(false)} className="text-slate-400 hover:text-white font-mono text-sm leading-none p-1">✕</button>
            </div>

            <form onSubmit={handleManualSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
              <div>
                <label className="block text-xs uppercase tracking-wider text-slate-400 font-bold mb-2">Runbook Title</label>
                <input 
                  type="text"
                  required
                  value={manualTitle}
                  onChange={e => setManualTitle(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-850 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-red-500/50"
                  placeholder="AWS Aurora PostgreSQL Multi-Region Failover Plan"
                />
              </div>
              <div>
                <label className="block text-xs uppercase tracking-wider text-slate-400 font-bold mb-2">Description</label>
                <input 
                  type="text"
                  value={manualDesc}
                  onChange={e => setManualDesc(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-850 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-red-500/50"
                  placeholder="Official quarterly drill to audit RTO metrics against regional network pipelines."
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs uppercase tracking-wider text-slate-400 font-bold">Raw Markdown Code (Gemini parser will structure automatically)</label>
                  <span className="text-[10px] text-slate-500 italic">Supports "Function:" and "RTO Target:" tokens</span>
                </div>
                <textarea 
                  required
                  rows={10}
                  value={manualMarkdown}
                  onChange={e => setManualMarkdown(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-850 rounded-xl p-4 text-xs font-mono text-slate-300 focus:outline-none focus:border-red-500/50 leading-relaxed scrollbar-thin"
                  placeholder={`# Aurora Failover Runbook\n\n## Step 1: Health Diagnostics\nFunction: check_network\nRTO Target: 6s\nDescription: Measure secondary endpoints availability bounds.`}
                />
              </div>

              <div className="flex justify-end gap-3 border-t border-slate-800 pt-5">
                <button 
                  type="button"
                  onClick={() => setIsManualModalOpen(false)}
                  className="bg-slate-950 hover:bg-slate-850 border border-slate-850 text-slate-300 rounded-xl px-5 py-2.5 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button 
                  type="submit"
                  className="bg-red-600 hover:bg-red-500 text-white rounded-xl px-5 py-2.5 text-xs font-semibold shadow-lg shadow-red-500/10 cursor-pointer"
                >
                  Confirm & Ingest Structure
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Document Uploading ingestion Modal */}
      {isUploadModalOpen && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl flex flex-col">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/50">
              <h3 className="text-sm font-bold text-white">Import Runbook Document</h3>
              <button onClick={() => setIsUploadModalOpen(false)} className="text-slate-400 hover:text-white font-mono text-sm leading-none p-1">✕</button>
            </div>

            <div className="p-6 space-y-5">
              <div>
                <label className="block text-xs uppercase tracking-wider text-slate-400 font-bold mb-2">Optional Title Override</label>
                <input 
                  type="text"
                  value={ingestTitle}
                  onChange={e => setIngestTitle(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-850 rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none focus:border-red-500/50"
                  placeholder="AWS Cross-VPC Convergence Route Plan"
                />
              </div>

              {/* Drag and Drop Container box */}
              <div 
                onDragEnter={handleDrag}
                onDragOver={handleDrag}
                onDragLeave={handleDrag}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all ${dragActive ? 'border-red-500 bg-red-950/10' : 'border-slate-800 hover:border-slate-700 bg-slate-950/50'}`}
              >
                <input 
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileChange}
                  accept=".docx,.pdf,.md,.txt"
                  className="hidden"
                />
                <Upload className="w-10 h-10 text-slate-600 mx-auto mb-3" />
                <p className="text-xs font-bold text-slate-300">Drag & Drop files here, or click to browse</p>
                <p className="text-[10px] text-slate-500 mt-1">Supports DOCX (Word), PDF, or raw Markdown scripts</p>
              </div>

              {fileError && (
                <div className="bg-red-910/30 border border-red-500/20 rounded-xl p-3 text-xs text-red-400 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{fileError}</span>
                </div>
              )}

              <div className="flex justify-end gap-3 border-t border-slate-800 pt-5">
                <button 
                  type="button"
                  onClick={() => setIsUploadModalOpen(false)}
                  className="bg-slate-950 hover:bg-slate-850 border border-slate-850 text-slate-400 rounded-xl px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
