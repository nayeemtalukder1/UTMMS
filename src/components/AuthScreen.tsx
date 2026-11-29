import React, { useEffect, useState } from 'react';
import { ArrowRight, KeyRound, ShieldCheck, UserPlus, Video } from 'lucide-react';
import { apiFetch, getInitials, roleLabel, setAuthToken } from '../lib/api.ts';
import type { Department, Role, User } from '../types.ts';

interface SandboxProfile {
  id: string;
  name: string;
  email: string;
  roles: Role[];
  designation: string;
  avatarUrl: string | null;
  departmentName: string | null;
}

interface AuthScreenProps {
  onAuthenticated: (user: User) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<'sandbox' | 'signin' | 'register'>('sandbox');
  const [profiles, setProfiles] = useState<SandboxProfile[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sign-in form
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Register form
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regDeptId, setRegDeptId] = useState('');
  const [regDesignation, setRegDesignation] = useState('Assistant Professor');

  useEffect(() => {
    apiFetch<{ profiles: SandboxProfile[] }>('/api/auth/sandbox-profiles')
      .then((res) => setProfiles(res.profiles))
      .catch(() => {});
    apiFetch<{ departments: Department[] }>('/api/org/departments')
      .then((res) => {
        setDepartments(res.departments);
        if (res.departments.length > 0) setRegDeptId(res.departments[0].id);
      })
      .catch(() => {});
  }, []);

  const handleSandboxLogin = async (userId: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ token: string; user: User }>('/api/auth/demo-login', {
        method: 'POST',
        body: JSON.stringify({ userId }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ token: string; user: User }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ token: string; user: User }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name: regName,
          email: regEmail,
          password: regPassword,
          departmentId: regDeptId,
          designation: regDesignation,
        }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 grid lg:grid-cols-12 items-stretch">
      {/* Left Architectural Panel */}
      <div className="relative lg:col-span-6 bg-slate-900 text-white flex flex-col justify-between p-8 lg:p-12 overflow-hidden min-h-[320px]">
        <img
          src="/src/assets/images/campus_senate_hall_1795959652963.jpg"
          alt="University academic senate conference hall"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-40"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-900/75 to-slate-900/50" />

        <div className="relative z-10">
          <div className="text-sm font-medium tracking-wide text-slate-300">
            Academic Governance Platform
          </div>
          <h1 className="mt-3 text-3xl lg:text-4xl font-semibold tracking-tight text-white max-w-xl text-balance">
            University Teacher Meeting Management System
          </h1>
          <p className="mt-4 text-slate-300 text-base leading-relaxed max-w-lg">
            Centralize faculty scheduling, availability-weighted slot recommendations, integrated
            browser WebRTC meetings, verified attendance, minutes, and action tracking.
          </p>
        </div>

        <div className="relative z-10 pt-8 border-t border-white/15 grid grid-cols-3 gap-6 text-sm">
          <div>
            <div className="text-slate-400 text-xs">Real-Time Rooms</div>
            <div className="mt-1 font-medium text-white flex items-center gap-1.5">
              <Video className="w-4 h-4 text-blue-400 shrink-0" />
              <span>Integrated WebRTC</span>
            </div>
          </div>
          <div>
            <div className="text-slate-400 text-xs">Access Control</div>
            <div className="mt-1 font-medium text-white flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0" />
              <span>4-Role Scoped RBAC</span>
            </div>
          </div>
          <div>
            <div className="text-slate-400 text-xs">Display Standard</div>
            <div className="mt-1 font-medium text-white tabular-nums">UTC / EST Synced</div>
          </div>
        </div>
      </div>

      {/* Right Authentication Panel */}
      <div className="lg:col-span-6 flex items-center justify-center p-6 sm:p-10 lg:p-14">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-200">
            <div>
              <h2 className="text-xl font-semibold text-slate-900">Faculty & Staff Portal</h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Select a university role profile or sign in with credentials
              </p>
            </div>
          </div>

          {/* Mode Tabs */}
          <div className="mt-5 grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setMode('sandbox');
                setError(null);
              }}
              className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'sandbox'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Role Profiles
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
              }}
              className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'signin'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Password Sign-In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'register'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Register Faculty
            </button>
          </div>

          {error && (
            <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
              {error}
            </div>
          )}

          {mode === 'sandbox' && (
            <div className="mt-5 space-y-2.5">
              <p className="text-xs text-slate-500">
                Choose a pre-configured faculty or administrative account to explore role-scoped
                permissions and live WebRTC rooms:
              </p>
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                {profiles.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={loading}
                    onClick={() => handleSandboxLogin(p.id)}
                    className="w-full flex items-center justify-between gap-3 p-3.5 text-left bg-white hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-60"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {p.avatarUrl ? (
                        <img
                          src={p.avatarUrl}
                          alt={p.name}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 rounded-full object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0">
                          {getInitials(p.name)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 truncate">{p.name}</div>
                        <div className="text-xs text-slate-500 truncate">
                          {p.roles.map(roleLabel).join(' · ')}
                          {p.departmentName ? ` · ${p.departmentName}` : ''}
                        </div>
                      </div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
              <p className="text-xs text-slate-500 pt-1">
                Tip: Open a second browser tab with another faculty profile to test real-time WebRTC
                video, waiting room admission, and server attendance logs.
              </p>
            </div>
          )}

          {mode === 'signin' && (
            <form onSubmit={handlePasswordLogin} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  University Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="faculty@university.edu"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Password</label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60"
              >
                <KeyRound className="w-4 h-4" />
                <span>{loading ? 'Signing in...' : 'Sign In'}</span>
              </button>
              <p className="text-xs text-slate-500">
                Registered accounts or sandbox users who set a password in Profile Settings sign in
                here.
              </p>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="mt-5 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="Dr. Sophia Martinez"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Academic Email
                  </label>
                  <input
                    type="email"
                    required
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="s.martinez@university.edu"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Designation
                  </label>
                  <input
                    type="text"
                    required
                    value={regDesignation}
                    onChange={(e) => setRegDesignation(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
                <select
                  value={regDeptId}
                  onChange={(e) => setRegDeptId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.code})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Password (min 8 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  placeholder="Create a strong password"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60"
              >
                <UserPlus className="w-4 h-4" />
                <span>{loading ? 'Creating account...' : 'Create Teacher Account'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
