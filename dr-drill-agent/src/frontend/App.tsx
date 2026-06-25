import React, { useState, useEffect } from 'react';
import { 
  ShieldAlert, Terminal, RefreshCw, LogOut, FileText, CheckCircle2, 
  Activity, ListFilter, AlertTriangle, Cpu, Users
} from 'lucide-react';
import { User, Runbook, Drill } from '../types.js';

// Components
import RunbookEditor from './components/RunbookEditor.js';
import AgentMonitor from './components/AgentMonitor.js';
import ComplianceViewer from './components/ComplianceViewer.js';
import AuditTrail from './components/AuditTrail.js';
import DevOpsConsole from './components/DevOpsConsole.js';

export default function App() {
  const [token, setToken] = useState<string | null>(localStorage.getItem('dr_token'));
  const [user, setUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<'runbooks' | 'monitor' | 'reports' | 'audit' | 'console'>('runbooks');
  const [selectedDrillId, setSelectedDrillId] = useState<string | null>(null);
  
  // Auth state inputs
  const [email, setEmail] = useState('admin@dragent.com');
  const [password, setPassword] = useState('adminpassword');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  // General fetched items
  const [runbooks, setRunbooks] = useState<Runbook[]>([]);
  const [drills, setDrills] = useState<Drill[]>([]);
  const [refetchTrigger, setRefetchTrigger] = useState(0);

  // Authenticated fetches
  const authFetch = async (url: string, options: RequestInit = {}) => {
    const headers = {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
      ...options.headers,
    };
    const response = await fetch(url, { ...options, headers });
    if (response.status === 401) {
      handleLogout();
      throw new Error("Credentials expired or revoked.");
    }
    if (!response.ok) {
      const errPayload = await response.json().catch(() => ({}));
      throw new Error(errPayload.error || 'Request transaction failed.');
    }
    return response.json();
  };

  // Trigger login submit
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setAuthLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed validation check.');
      }
      const data = await res.json();
      localStorage.setItem('dr_token', data.token);
      setToken(data.token);
      setUser(data.user);
    } catch (err: any) {
      setLoginError(err.message);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('dr_token');
    setToken(null);
    setUser(null);
  };

  // Verify session on boot
  useEffect(() => {
    if (token) {
      authFetch('/api/auth/me')
        .then((res) => {
          setUser(res.user);
        })
        .catch(() => {
          handleLogout();
        });
    }
  }, [token]);

  // Load secondary records
  useEffect(() => {
    if (token && user) {
      authFetch('/api/runbooks')
        .then(setRunbooks)
        .catch(console.error);
        
      authFetch('/api/drills')
        .then((res) => {
          setDrills(res);
          // Auto-select latest drill if active
          const running = res.find((d: any) => d.status === 'RUNNING');
          if (running) {
            setSelectedDrillId(running.id);
            setActiveTab('monitor');
          } else if (res.length > 0 && !selectedDrillId) {
            setSelectedDrillId(res[0].id);
          }
        })
        .catch(console.error);
    }
  }, [token, user, refetchTrigger]);

  const triggerRefresh = () => setRefetchTrigger(prev => prev + 1);

  if (!token || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 px-4 font-sans grid-dots">
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/40 to-slate-900 pointer-events-none" />
        <div className="relative w-full max-w-md bg-slate-900/90 border border-slate-800 rounded-2xl p-8 shadow-2xl backdrop-blur-md">
          <div className="flex justify-center mb-6">
            <div className="p-3 bg-red-950/50 border border-red-500/30 rounded-xl text-red-500">
              <ShieldAlert className="w-10 h-10 animate-pulse" />
            </div>
          </div>
          <div className="text-center mb-8">
            <h1 className="text-2xl font-bold tracking-tight text-white mb-2">SRE Gatekeeper Protocol</h1>
            <p className="text-slate-400 text-sm">Disaster Recovery Drill Walkthrough Agent Portal</p>
          </div>

          <form onSubmit={handleLoginSubmit} className="space-y-5">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">SRE Email Address</label>
              <input 
                type="email" 
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-red-500/50 transition-colors"
                placeholder="operator@dragent.com"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">Gate Password</label>
              <input 
                type="password" 
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-red-500/50 transition-colors"
                placeholder="••••••••••••"
              />
            </div>

            {loginError && (
              <div className="bg-red-950/40 border border-red-500/30 rounded-xl p-3 text-xs text-red-400 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{loginError}</span>
              </div>
            )}

            <button 
              type="submit" 
              disabled={authLoading}
              className="w-full bg-red-600 hover:bg-red-500 active:bg-red-700 text-white text-sm font-semibold py-3.5 rounded-xl transition-all shadow-lg hover:shadow-red-600/10 cursor-pointer flex justify-center items-center gap-2"
            >
              {authLoading ? 'Verifying Credentials...' : 'Authenticate Identity'}
            </button>
            
            <div className="text-center text-xs text-slate-500 mt-4 h-5">
              Ref ID: DR-GATE-2026-612
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#070A13] flex flex-col font-sans">
      {/* Upper Navigation Header */}
      <header className="border-b border-slate-900 bg-slate-950/80 backdrop-blur sticky top-0 z-50 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-red-950/80 border border-red-500/40 rounded-xl text-red-400">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-white tracking-tight leading-none">DR Drill Walkthrough Agent</h1>
            <p className="text-xs text-slate-500 mt-1 font-mono">ROLE: {user.role} | OPERATOR: {user.name}</p>
          </div>
        </div>

        {/* Global tab controllers */}
        <nav className="hidden md:flex bg-slate-900 border border-slate-800 rounded-xl p-1 gap-1">
          <button 
            onClick={() => setActiveTab('runbooks')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold tracking-wide transition-all cursor-pointer ${activeTab === 'runbooks' ? 'bg-slate-800 text-white shadow-sm' : 'text-slate-400 hover:text-white'}`}
          >
            <FileText className="w-4 h-4" />
            Runbooks
          </button>
          <button 
            onClick={() => setActiveTab('monitor')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold tracking-wide transition-all cursor-pointer relative ${activeTab === 'monitor' ? 'bg-slate-800 text-white shadow-sm' : 'text-slate-400 hover:text-white'}`}
          >
            <Terminal className="w-4 h-4" />
            Agent Monitor
            {drills.some(d => d.status === 'RUNNING') && (
              <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-red-500 animate-ping" />
            )}
          </button>
          <button 
            onClick={() => setActiveTab('reports')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold tracking-wide transition-all cursor-pointer ${activeTab === 'reports' ? 'bg-slate-800 text-white shadow-sm' : 'text-slate-400 hover:text-white'}`}
          >
            <CheckCircle2 className="w-4 h-4" />
            Compliance
          </button>
          <button 
            onClick={() => setActiveTab('console')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold tracking-wide transition-all cursor-pointer ${activeTab === 'console' ? 'bg-slate-800 text-white shadow-sm' : 'text-slate-400 hover:text-white'}`}
          >
            <Cpu className="w-4 h-4" />
            Devops Console
          </button>
          {['Admin', 'Auditor'].includes(user.role) && (
            <button 
              onClick={() => setActiveTab('audit')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold tracking-wide transition-all cursor-pointer ${activeTab === 'audit' ? 'bg-slate-800 text-white shadow-sm' : 'text-slate-400 hover:text-white'}`}
            >
              <Users className="w-4 h-4" />
              Audit Logs
            </button>
          )}
        </nav>

        {/* User logout controls */}
        <div className="flex items-center gap-3">
          <button 
            onClick={triggerRefresh}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-900 border border-transparent hover:border-slate-800 rounded-xl transition"
            title="Force synchronization check"
          >
            <RefreshCw className="w-4.5 h-4.5" />
          </button>
          <div className="h-6 w-[1px] bg-slate-800 hidden md:block" />
          <button 
            onClick={handleLogout}
            className="bg-slate-900 hover:bg-slate-800 text-white max-md:py-2 max-md:px-2 py-2 px-4 rounded-xl text-xs font-semibold border border-slate-800 flex items-center gap-2 hover:text-red-400 transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span className="hidden md:inline">Terminate Keychain</span>
          </button>
        </div>
      </header>

      {/* Main dashboard routing panels */}
      <main className="flex-1 p-6 md:p-8 max-w-7xl w-full mx-auto">
        {activeTab === 'runbooks' && (
          <RunbookEditor 
            runbooks={runbooks} 
            drills={drills} 
            authFetch={authFetch} 
            triggerRefresh={triggerRefresh} 
            userRole={user.role} 
          />
        )}
        
        {activeTab === 'monitor' && (
          <AgentMonitor 
            drills={drills} 
            selectedDrillId={selectedDrillId} 
            setSelectedDrillId={setSelectedDrillId} 
            authFetch={authFetch} 
            triggerRefresh={triggerRefresh}
            userRole={user.role}
          />
        )}

        {activeTab === 'reports' && (
          <ComplianceViewer 
            drills={drills}
            selectedDrillId={selectedDrillId}
            setSelectedDrillId={setSelectedDrillId}
            authFetch={authFetch}
          />
        )}

        {activeTab === 'console' && (
          <DevOpsConsole drills={drills} />
        )}

        {activeTab === 'audit' && ['Admin', 'Auditor'].includes(user.role) && (
          <AuditTrail authFetch={authFetch} refetchTrigger={refetchTrigger} />
        )}
      </main>
    </div>
  );
}
