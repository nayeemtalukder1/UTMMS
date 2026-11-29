import React, { useEffect, useState } from 'react';
import { Building2, KeyRound, Plus, ScrollText, Users } from 'lucide-react';
import { apiFetch, formatDateTime, hasRole, roleLabel } from '../lib/api.ts';
import type { ActivityLog, Department, Faculty, Role, User } from '../types.ts';

interface AdminViewProps {
  currentUser: User;
  users: User[];
  departments: Department[];
  faculties: Faculty[];
  onRefresh: () => void;
}

const ALL_ROLES: Role[] = ['super_admin', 'dept_head', 'organizer', 'teacher'];

export const AdminView: React.FC<AdminViewProps> = ({
  currentUser,
  users,
  departments,
  faculties,
  onRefresh,
}) => {
  const isSuper = hasRole(currentUser.roles, ['super_admin']);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [tab, setTab] = useState<'users' | 'org' | 'logs' | 'security'>(
    isSuper ? 'users' : 'logs'
  );

  // New Faculty
  const [facName, setFacName] = useState('');
  const [facCode, setFacCode] = useState('');
  const [facDean, setFacDean] = useState('');

  // New Department
  const [deptFacultyId, setDeptFacultyId] = useState(faculties[0]?.id ?? '');
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');

  // New User
  const [userName, setUserName] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [userDeptId, setUserDeptId] = useState(departments[0]?.id ?? '');
  const [userDesig, setUserDesig] = useState('Assistant Professor');
  const [userRoles, setUserRoles] = useState<Role[]>(['teacher']);

  // Set own password
  const [newPassword, setNewPassword] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (hasRole(currentUser.roles, ['super_admin', 'dept_head'])) {
      apiFetch<{ logs: ActivityLog[] }>('/api/activity-logs')
        .then((res) => setLogs(res.logs))
        .catch(() => {});
    }
  }, [currentUser.roles]);

  const showToast = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 3500);
  };

  const toggleUserRole = async (target: User, role: Role) => {
    const has = target.roles.includes(role);
    const next = has ? target.roles.filter((r) => r !== role) : [...target.roles, role];
    if (next.length === 0) return;
    await apiFetch(`/api/users/${target.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ roles: next }),
    });
    onRefresh();
    showToast(`Updated roles for ${target.name}.`);
  };

  const createFaculty = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/org/faculties', {
      method: 'POST',
      body: JSON.stringify({ name: facName, code: facCode, deanName: facDean }),
    });
    setFacName('');
    setFacCode('');
    setFacDean('');
    onRefresh();
    showToast('Faculty created.');
  };

  const createDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/org/departments', {
      method: 'POST',
      body: JSON.stringify({ facultyId: deptFacultyId, name: deptName, code: deptCode }),
    });
    setDeptName('');
    setDeptCode('');
    onRefresh();
    showToast('Department created.');
  };

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/users', {
      method: 'POST',
      body: JSON.stringify({
        name: userName,
        email: userEmail,
        departmentId: userDeptId,
        designation: userDesig,
        roles: userRoles,
      }),
    });
    setUserName('');
    setUserEmail('');
    onRefresh();
    showToast('Faculty/staff account created.');
  };

  const updateOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/auth/set-password', {
      method: 'POST',
      body: JSON.stringify({ password: newPassword }),
    });
    setNewPassword('');
    showToast('Account password updated. You can now sign in via email & password.');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
          Governance, Structure & Security
        </h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Manage faculties, departments, multi-role scoped accounts, audit trails, and password
          credentials
        </p>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800">
          {feedback}
        </div>
      )}

      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {isSuper && (
          <>
            <button
              type="button"
              onClick={() => setTab('users')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md ${
                tab === 'users' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Users & Roles</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('org')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md ${
                tab === 'org' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Faculties & Departments</span>
            </button>
          </>
        )}
        {hasRole(currentUser.roles, ['super_admin', 'dept_head']) && (
          <button
            type="button"
            onClick={() => setTab('logs')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md ${
              tab === 'logs' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <ScrollText className="w-3.5 h-3.5" />
            <span>Audit Logs</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setTab('security')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md ${
            tab === 'security' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
          }`}
        >
          <KeyRound className="w-3.5 h-3.5" />
          <span>My Credentials</span>
        </button>
      </div>

      {tab === 'users' && isSuper && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">
                University Accounts & Multi-Role Matrix ({users.length})
              </h2>
            </div>
            <div className="divide-y divide-slate-200">
              {users.map((u) => (
                <div
                  key={u.id}
                  className="p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900">{u.name}</div>
                    <div className="text-xs text-slate-500">
                      {u.email} · {u.departmentName ?? 'University'}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ALL_ROLES.map((r) => {
                      const active = u.roles.includes(r);
                      return (
                        <button
                          key={r}
                          type="button"
                          onClick={() => toggleUserRole(u, r)}
                          className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
                            active
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {roleLabel(r)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <form
            onSubmit={createUser}
            className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3 h-fit"
          >
            <h3 className="text-sm font-semibold text-slate-900">Add Faculty / Staff Member</h3>
            <input
              type="text"
              required
              value={userName}
              onChange={(e) => setUserName(e.target.value)}
              placeholder="Full Name"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <input
              type="email"
              required
              value={userEmail}
              onChange={(e) => setUserEmail(e.target.value)}
              placeholder="Academic Email"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              required
              value={userDesig}
              onChange={(e) => setUserDesig(e.target.value)}
              placeholder="Designation"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <select
              value={userDeptId}
              onChange={(e) => setUserDeptId(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-700">Assigned Roles</div>
              <div className="flex flex-wrap gap-1.5">
                {ALL_ROLES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() =>
                      setUserRoles((prev) =>
                        prev.includes(r)
                          ? prev.length > 1
                            ? prev.filter((x) => x !== r)
                            : prev
                          : [...prev, r]
                      )
                    }
                    className={`px-2 py-1 text-[11px] rounded border ${
                      userRoles.includes(r)
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-300'
                    }`}
                  >
                    {roleLabel(r)}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="submit"
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Provision Account</span>
            </button>
          </form>
        </div>
      )}

      {tab === 'org' && isSuper && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">
              University Faculties ({faculties.length})
            </h2>
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
              {faculties.map((f) => (
                <div key={f.id} className="p-3 text-xs">
                  <div className="font-semibold text-slate-900">
                    {f.name} ({f.code})
                  </div>
                  <div className="text-slate-500">Dean: {f.deanName}</div>
                </div>
              ))}
            </div>
            <form onSubmit={createFaculty} className="space-y-2.5 pt-2 border-t border-slate-200">
              <div className="text-xs font-semibold text-slate-800">Create Faculty</div>
              <input
                type="text"
                required
                value={facName}
                onChange={(e) => setFacName(e.target.value)}
                placeholder="Faculty Name"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={facCode}
                  onChange={(e) => setFacCode(e.target.value)}
                  placeholder="Code (e.g. FMED)"
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  required
                  value={facDean}
                  onChange={(e) => setFacDean(e.target.value)}
                  placeholder="Dean Name"
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                Add Faculty
              </button>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Academic Departments ({departments.length})
            </h2>
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg max-h-64 overflow-y-auto">
              {departments.map((d) => (
                <div key={d.id} className="p-3 text-xs">
                  <div className="font-semibold text-slate-900">
                    {d.name} ({d.code})
                  </div>
                  <div className="text-slate-500">
                    {d.facultyName} · Head: {d.headName ?? 'Unassigned'}
                  </div>
                </div>
              ))}
            </div>
            <form onSubmit={createDepartment} className="space-y-2.5 pt-2 border-t border-slate-200">
              <div className="text-xs font-semibold text-slate-800">Create Department</div>
              <select
                value={deptFacultyId}
                onChange={(e) => setDeptFacultyId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {faculties.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                  placeholder="Department Name"
                  className="col-span-2 px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  required
                  value={deptCode}
                  onChange={(e) => setDeptCode(e.target.value)}
                  placeholder="Code"
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                Add Department
              </button>
            </form>
          </div>
        </div>
      )}

      {tab === 'logs' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              System Audit & Activity Trail
            </h2>
          </div>
          <div className="divide-y divide-slate-200 text-xs">
            {logs.map((l) => (
              <div key={l.id} className="px-5 py-3 flex items-center justify-between gap-4">
                <div>
                  <span className="font-semibold text-slate-900">{l.actorName}</span>{' '}
                  <span className="text-slate-600">executed</span>{' '}
                  <span className="font-mono text-slate-800">{l.action}</span>{' '}
                  <span className="text-slate-500">
                    on {l.targetType} ({l.targetId})
                  </span>
                </div>
                <span className="text-slate-500 tabular-nums whitespace-nowrap">
                  {formatDateTime(l.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'security' && (
        <form
          onSubmit={updateOwnPassword}
          className="max-w-md bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Account Password</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Set a scrypt-protected password for {currentUser.email} to enable credential sign-in.
            </p>
          </div>
          <input
            type="password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="New password (minimum 8 characters)"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <button
            type="submit"
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
          >
            Save Password
          </button>
        </form>
      )}
    </div>
  );
};
