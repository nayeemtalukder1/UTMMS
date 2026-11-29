import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Check,
  CheckSquare,
  Download,
  FileText,
  ListChecks,
  Play,
  Plus,
  Square,
  Upload,
  Users,
  Video,
} from 'lucide-react';
import {
  apiFetch,
  formatDateTime,
  formatDurationSeconds,
  getAuthToken,
  hasRole,
} from '../lib/api.ts';
import type {
  ActionStatus,
  AgendaStatus,
  AttendanceStatus,
  MeetingDetail,
  RsvpStatus,
  User,
} from '../types.ts';

interface MeetingDetailViewProps {
  meetingId: string;
  currentUser: User;
  users: User[];
  onBack: () => void;
  onJoinRoom: (meetingId: string) => void;
  onGlobalRefresh: () => void;
}

type DetailTab = 'overview' | 'agenda' | 'attendance' | 'minutes' | 'decisions';

export const MeetingDetailView: React.FC<MeetingDetailViewProps> = ({
  meetingId,
  currentUser,
  users,
  onBack,
  onJoinRoom,
  onGlobalRefresh,
}) => {
  const [meeting, setMeeting] = useState<MeetingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DetailTab>('overview');
  const [feedback, setFeedback] = useState<string | null>(null);

  // Agenda form
  const [agTitle, setAgTitle] = useState('');
  const [agDesc, setAgDesc] = useState('');
  const [agPresenter, setAgPresenter] = useState(currentUser.id);
  const [agDuration, setAgDuration] = useState(15);

  // Minutes form
  const [minSummary, setMinSummary] = useState('');
  const [minDiscussions, setMinDiscussions] = useState('');

  // Document form
  const [docTitle, setDocTitle] = useState('');
  const [docFileName, setDocFileName] = useState('');
  const [docContent, setDocContent] = useState('');

  // Decision & Action form
  const [decTitle, setDecTitle] = useState('');
  const [decRationale, setDecRationale] = useState('');
  const [actTitle, setActTitle] = useState('');
  const [actAssignee, setActAssignee] = useState(users[0]?.id ?? currentUser.id);
  const [actDue, setActDue] = useState(
    new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10)
  );
  const [actPriority, setActPriority] = useState<'high' | 'medium' | 'low'>('medium');

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ meeting: MeetingDetail }>(`/api/meetings/${meetingId}`);
      setMeeting(res.meeting);
      if (res.meeting.minutes) {
        setMinSummary(res.meeting.minutes.summary);
        setMinDiscussions(res.meeting.minutes.keyDiscussions);
      } else {
        setMinSummary('');
        setMinDiscussions('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load meeting');
    } finally {
      setLoading(false);
    }
  }, [meetingId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const showToast = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 3500);
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
        Loading meeting workspace...
      </div>
    );
  }

  if (error || !meeting) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-3">
        <div className="text-sm font-medium text-red-700">{error ?? 'Meeting not found'}</div>
        <button
          type="button"
          onClick={onBack}
          className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg"
        >
          Back to Meetings
        </button>
      </div>
    );
  }

  const isOrganizerOrHead =
    meeting.organizerId === currentUser.id ||
    hasRole(currentUser.roles, ['super_admin']) ||
    (hasRole(currentUser.roles, ['dept_head']) &&
      meeting.departmentId === currentUser.departmentId);

  const canApproveOrPublish =
    hasRole(currentUser.roles, ['super_admin']) ||
    (hasRole(currentUser.roles, ['dept_head']) &&
      meeting.departmentId === currentUser.departmentId);

  const myPart = meeting.participants.find((p) => p.userId === currentUser.id);

  const updateRoomStatus = async (roomStatus: 'open' | 'ended' | 'archived') => {
    await apiFetch(`/api/meetings/${meeting.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ roomStatus }),
    });
    await loadDetail();
    onGlobalRefresh();
    showToast(`Meeting room status updated to ${roomStatus}.`);
  };

  const approveMeeting = async () => {
    await apiFetch(`/api/meetings/${meeting.id}/approve`, { method: 'PATCH' });
    await loadDetail();
    onGlobalRefresh();
    showToast('Meeting schedule approved.');
  };

  const sendReminders = async () => {
    const res = await apiFetch<{ sentCount: number }>(`/api/meetings/${meeting.id}/remind`, {
      method: 'POST',
    });
    showToast(`Dispatched ${res.sentCount} reminder notification(s) to pending invitees.`);
  };

  const submitRsvp = async (rsvpStatus: RsvpStatus) => {
    await apiFetch(`/api/meetings/${meeting.id}/rsvp`, {
      method: 'POST',
      body: JSON.stringify({ rsvpStatus }),
    });
    await loadDetail();
    onGlobalRefresh();
    showToast(`Your RSVP is recorded as ${rsvpStatus}.`);
  };

  const addAgendaItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agTitle.trim()) return;
    await apiFetch(`/api/meetings/${meeting.id}/agendas`, {
      method: 'POST',
      body: JSON.stringify({
        title: agTitle,
        description: agDesc,
        presenterUserId: agPresenter || null,
        durationMinutes: agDuration,
      }),
    });
    setAgTitle('');
    setAgDesc('');
    await loadDetail();
  };

  const updateAgendaStatus = async (agendaId: string, status: AgendaStatus) => {
    await apiFetch(`/api/agendas/${agendaId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await loadDetail();
  };

  const markManualAttendance = async (
    userId: string,
    mode: 'online' | 'physical',
    finalStatus: AttendanceStatus
  ) => {
    await apiFetch(`/api/meetings/${meeting.id}/attendance/manual`, {
      method: 'POST',
      body: JSON.stringify({ userId, mode, finalStatus }),
    });
    await loadDetail();
  };

  const finalizeAttendance = async () => {
    await apiFetch(`/api/meetings/${meeting.id}/attendance/finalize`, { method: 'POST' });
    await loadDetail();
    showToast('Official attendance finalized for all participants.');
  };

  const saveMinutes = async (status: 'draft' | 'pending_approval') => {
    await apiFetch(`/api/meetings/${meeting.id}/minutes`, {
      method: 'PUT',
      body: JSON.stringify({ summary: minSummary, keyDiscussions: minDiscussions, status }),
    });
    await loadDetail();
    showToast(status === 'pending_approval' ? 'Minutes submitted for Dept Head approval.' : 'Minutes draft saved.');
  };

  const publishMinutes = async () => {
    await apiFetch(`/api/meetings/${meeting.id}/minutes/publish`, { method: 'POST' });
    await loadDetail();
    showToast('Official meeting minutes published.');
  };

  const addDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docTitle.trim() || !docContent.trim()) return;
    await apiFetch(`/api/meetings/${meeting.id}/documents`, {
      method: 'POST',
      body: JSON.stringify({
        title: docTitle,
        fileName: docFileName.trim() || `${docTitle.trim().toLowerCase().replace(/\s+/g, '_')}.txt`,
        contentText: docContent,
      }),
    });
    setDocTitle('');
    setDocFileName('');
    setDocContent('');
    await loadDetail();
    showToast('Document attached to meeting record.');
  };

  const downloadDocument = async (docId: string, fileName: string) => {
    const token = getAuthToken();
    const res = await fetch(`/api/documents/${docId}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const addDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decTitle.trim()) return;
    await apiFetch(`/api/meetings/${meeting.id}/decisions`, {
      method: 'POST',
      body: JSON.stringify({
        title: decTitle,
        rationale: decRationale,
        ownerUserId: currentUser.id,
      }),
    });
    setDecTitle('');
    setDecRationale('');
    await loadDetail();
  };

  const addActionItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actTitle.trim()) return;
    await apiFetch(`/api/meetings/${meeting.id}/actions`, {
      method: 'POST',
      body: JSON.stringify({
        title: actTitle,
        assigneeUserId: actAssignee,
        dueDate: actDue,
        priority: actPriority,
      }),
    });
    setActTitle('');
    await loadDetail();
    onGlobalRefresh();
  };

  const updateActionStatus = async (actionId: string, status: ActionStatus) => {
    await apiFetch(`/api/actions/${actionId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await loadDetail();
    onGlobalRefresh();
  };

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb + Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Meetings</span>
          </button>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">{meeting.title}</h1>
          <div className="text-xs text-slate-500 tabular-nums">
            {meeting.departmentName} · {formatDateTime(meeting.scheduledStartTime)} ·{' '}
            <span className="capitalize">{meeting.meetingType}</span> · {meeting.location} · Status:{' '}
            <span className="font-semibold text-slate-800 capitalize">{meeting.roomStatus}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {meeting.approvalStatus === 'pending' && canApproveOrPublish && (
            <button
              type="button"
              onClick={approveMeeting}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Approve Schedule</span>
            </button>
          )}

          {isOrganizerOrHead && meeting.roomStatus === 'scheduled' && (
            <>
              <button
                type="button"
                onClick={sendReminders}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>Remind Pending</span>
              </button>
              <button
                type="button"
                onClick={() => updateRoomStatus('open')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Start Meeting Room</span>
              </button>
            </>
          )}

          {meeting.roomStatus === 'open' && meeting.meetingType !== 'physical' && (
            <button
              type="button"
              onClick={() => onJoinRoom(meeting.id)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
            >
              <Video className="w-3.5 h-3.5" />
              <span>Join WebRTC Room</span>
            </button>
          )}

          {isOrganizerOrHead && meeting.roomStatus === 'open' && (
            <button
              type="button"
              onClick={() => updateRoomStatus('ended')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg"
            >
              <Square className="w-3.5 h-3.5" />
              <span>End Meeting</span>
            </button>
          )}

          {isOrganizerOrHead && meeting.roomStatus === 'ended' && (
            <button
              type="button"
              onClick={() => updateRoomStatus('archived')}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              Archive Record
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800">
          {feedback}
        </div>
      )}

      {/* Workspace Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
        {(
          [
            { id: 'overview', label: 'Overview & RSVPs', icon: Users },
            { id: 'agenda', label: `Agenda (${meeting.agendas.length})`, icon: ListChecks },
            { id: 'attendance', label: 'Attendance', icon: CheckSquare },
            { id: 'minutes', label: 'Minutes & Docs', icon: FileText },
            {
              id: 'decisions',
              label: `Decisions & Actions (${meeting.actionItems.length})`,
              icon: Check,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      {activeTab === 'overview' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">Meeting Configuration</h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              {meeting.description || 'No additional description provided.'}
            </p>
            <dl className="divide-y divide-slate-100 text-xs pt-2">
              <div className="py-2.5 flex justify-between gap-2">
                <dt className="text-slate-500">Organizer</dt>
                <dd className="font-medium text-slate-900">{meeting.organizerName}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <dt className="text-slate-500">Room ID</dt>
                <dd className="font-mono text-slate-800">{meeting.meetingRoomId}</dd>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <dt className="text-slate-500">Waiting Room</dt>
                <dd className="font-medium text-slate-900">
                  {meeting.waitingRoomEnabled ? 'Enabled (Host Admits)' : 'Direct Join'}
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <dt className="text-slate-500">Attendance Rule</dt>
                <dd className="font-medium text-slate-900 tabular-nums">
                  ≥ {meeting.attendanceMinPercent}% duration · Late after{' '}
                  {meeting.attendanceLateMinutes}m
                </dd>
              </div>
              <div className="py-2.5 flex justify-between gap-2">
                <dt className="text-slate-500">Minimum Quorum</dt>
                <dd className="font-medium text-slate-900 tabular-nums">
                  {meeting.minQuorum} participant(s)
                </dd>
              </div>
            </dl>

            {myPart && (
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="text-xs font-semibold text-slate-800">
                  Your Invitation Response ({myPart.rsvpStatus})
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['accepted', 'tentative', 'declined'] as RsvpStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => submitRsvp(st)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border capitalize transition-colors ${
                        myPart.rsvpStatus === st
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                Invited Faculty & Response Status ({meeting.participants.length})
              </h2>
            </div>
            <div className="divide-y divide-slate-200">
              {meeting.participants.map((p) => (
                <div key={p.id} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900">
                      {p.userName}{' '}
                      <span className="text-xs font-normal text-slate-500">
                        · {p.requiredFlag ? 'Required' : 'Optional'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 truncate">
                      {p.userDesignation} {p.rsvpNote ? `· "${p.rsvpNote}"` : ''}
                    </div>
                  </div>
                  <div
                    className={`text-xs font-medium capitalize shrink-0 ${
                      p.rsvpStatus === 'accepted'
                        ? 'text-emerald-700'
                        : p.rsvpStatus === 'declined'
                        ? 'text-red-700'
                        : p.rsvpStatus === 'tentative'
                        ? 'text-amber-700'
                        : 'text-slate-500'
                    }`}
                  >
                    {p.rsvpStatus}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'agenda' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Ordered Meeting Agenda</h2>
            </div>
            {meeting.agendas.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">No agenda items added yet.</div>
            ) : (
              <div className="divide-y divide-slate-200">
                {meeting.agendas.map((ag) => (
                  <div key={ag.id} className="p-4 flex items-start justify-between gap-4">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        {ag.sortOrder}. {ag.title}
                      </div>
                      {ag.description && (
                        <p className="text-xs text-slate-600 mt-1">{ag.description}</p>
                      )}
                      <div className="text-xs text-slate-500 mt-1.5 tabular-nums">
                        Presenter: {ag.presenterName ?? 'Unassigned'} · {ag.durationMinutes} min
                      </div>
                    </div>
                    {isOrganizerOrHead ? (
                      <select
                        value={ag.status}
                        onChange={(e) => updateAgendaStatus(ag.id, e.target.value as AgendaStatus)}
                        className="px-2.5 py-1 text-xs border border-slate-300 rounded-md bg-white capitalize"
                      >
                        <option value="pending">Pending</option>
                        <option value="discussed">Discussed</option>
                        <option value="deferred">Deferred</option>
                      </select>
                    ) : (
                      <span className="text-xs font-medium text-slate-600 capitalize">
                        {ag.status}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {isOrganizerOrHead && (
            <form
              onSubmit={addAgendaItem}
              className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3 h-fit"
            >
              <h3 className="text-sm font-semibold text-slate-900">Add Agenda Item</h3>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Topic</label>
                <input
                  type="text"
                  required
                  value={agTitle}
                  onChange={(e) => setAgTitle(e.target.value)}
                  placeholder="Topic title"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={agDesc}
                  onChange={(e) => setAgDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Presenter</label>
                  <select
                    value={agPresenter}
                    onChange={(e) => setAgPresenter(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Duration (min)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={120}
                    value={agDuration}
                    onChange={(e) => setAgDuration(Number(e.target.value) || 15)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="w-full flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add to Agenda</span>
              </button>
            </form>
          )}
        </div>
      )}

      {activeTab === 'attendance' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Unified Attendance Register (Online WebRTC Logs + Physical Check-In)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Online durations are recorded by server WebSocket lifecycle events; organizer
                  confirms final attendance.
                </p>
              </div>
              {isOrganizerOrHead && (
                <button
                  type="button"
                  onClick={finalizeAttendance}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                >
                  Confirm & Finalize All
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-600">
                    <th className="py-3 px-4">Participant</th>
                    <th className="py-3 px-4">Mode</th>
                    <th className="py-3 px-4">Connected Time</th>
                    <th className="py-3 px-4">System Suggestion</th>
                    <th className="py-3 px-4">Final Confirmed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {meeting.participants.map((p) => {
                    const rec = meeting.attendance.find((a) => a.userId === p.userId);
                    return (
                      <tr key={p.id}>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{p.userName}</div>
                          <div className="text-xs text-slate-500">{p.userDesignation}</div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 capitalize">
                          {rec?.mode ?? (meeting.meetingType === 'physical' ? 'physical' : 'online')}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 tabular-nums">
                          {rec ? formatDurationSeconds(rec.connectedSeconds) : '0m'}
                        </td>
                        <td className="py-3 px-4 text-xs capitalize text-slate-600">
                          {rec?.suggestedStatus ?? 'absent'}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          {isOrganizerOrHead ? (
                            <div className="flex items-center gap-2">
                              <select
                                value={rec?.finalStatus ?? ''}
                                onChange={(e) => {
                                  if (!e.target.value) return;
                                  markManualAttendance(
                                    p.userId,
                                    meeting.meetingType === 'physical' ? 'physical' : rec?.mode ?? 'physical',
                                    e.target.value as AttendanceStatus
                                  );
                                }}
                                className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white capitalize"
                              >
                                <option value="">Unconfirmed</option>
                                <option value="present">Present (Online/Confirmed)</option>
                                <option value="late">Late</option>
                                <option value="excused">Excused</option>
                                <option value="absent">Absent</option>
                              </select>
                              {meeting.meetingType !== 'online' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    markManualAttendance(p.userId, 'physical', 'present')
                                  }
                                  className="px-2 py-1 text-xs border border-slate-300 rounded hover:bg-slate-50 whitespace-nowrap"
                                >
                                  Mark In-Person
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="capitalize font-medium text-slate-800">
                              {rec?.finalStatus ?? 'Pending confirmation'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {meeting.sessions.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200">
                <h3 className="text-xs font-semibold text-slate-800">
                  Server-Logged Real-Time Session Events ({meeting.sessions.length})
                </h3>
              </div>
              <div className="divide-y divide-slate-200 text-xs">
                {meeting.sessions.map((s) => (
                  <div key={s.id} className="px-5 py-2.5 flex items-center justify-between gap-4">
                    <span className="font-medium text-slate-800">{s.userName}</span>
                    <span className="text-slate-500 tabular-nums">
                      Joined {formatDateTime(s.joinedAt)}
                      {s.leftAt ? ` · Left ${formatDateTime(s.leftAt)}` : ' · Currently Connected'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'minutes' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Official Meeting Minutes</h2>
                <div className="text-xs text-slate-500 mt-0.5">
                  Status:{' '}
                  <span className="font-medium text-slate-800 capitalize">
                    {meeting.minutes?.status.replace('_', ' ') ?? 'Not started'}
                  </span>
                  {meeting.minutes?.approvedByName
                    ? ` · Published by ${meeting.minutes.approvedByName}`
                    : ''}
                </div>
              </div>
              {canApproveOrPublish &&
                meeting.minutes &&
                meeting.minutes.status !== 'published' && (
                  <button
                    type="button"
                    onClick={publishMinutes}
                    className="px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
                  >
                    Publish Minutes
                  </button>
                )}
            </div>

            {isOrganizerOrHead ? (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Executive Summary
                  </label>
                  <textarea
                    rows={3}
                    value={minSummary}
                    onChange={(e) => setMinSummary(e.target.value)}
                    placeholder="Summarize primary outcomes and resolutions..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Key Discussions & Deliberations
                  </label>
                  <textarea
                    rows={7}
                    value={minDiscussions}
                    onChange={(e) => setMinDiscussions(e.target.value)}
                    placeholder="Record numbered discussion points per agenda item..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => saveMinutes('draft')}
                    className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                  >
                    Save Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => saveMinutes('pending_approval')}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                  >
                    Submit for Dept Head Approval
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 text-sm text-slate-700">
                <div>
                  <div className="text-xs font-semibold text-slate-500">Executive Summary</div>
                  <p className="mt-1 whitespace-pre-line">
                    {meeting.minutes?.summary || 'Minutes have not been drafted yet.'}
                  </p>
                </div>
                {meeting.minutes?.keyDiscussions && (
                  <div>
                    <div className="text-xs font-semibold text-slate-500">Key Discussions</div>
                    <p className="mt-1 whitespace-pre-line">{meeting.minutes.keyDiscussions}</p>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">
                  Meeting Documents ({meeting.documents.length})
                </h3>
              </div>
              {meeting.documents.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">No documents attached yet.</div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {meeting.documents.map((d) => (
                    <div key={d.id} className="p-4 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 truncate">{d.title}</div>
                        <div className="text-xs text-slate-500 tabular-nums">
                          {d.fileName} · {d.uploadedByName} · {(d.fileSizeBytes / 1024).toFixed(1)}{' '}
                          KB
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => downloadDocument(d.id, d.fileName)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form
              onSubmit={addDocument}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
            >
              <h3 className="text-sm font-semibold text-slate-900">Attach Reference Document</h3>
              <input
                type="text"
                required
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                placeholder="Document title (e.g., Syllabus Briefing)"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                value={docFileName}
                onChange={(e) => setDocFileName(e.target.value)}
                placeholder="File name (e.g., briefing_notes.txt)"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <textarea
                required
                rows={3}
                value={docContent}
                onChange={(e) => setDocContent(e.target.value)}
                placeholder="Paste document text or briefing summary..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Attach Document</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {activeTab === 'decisions' && (
        <div className="grid lg:grid-cols-12 gap-6">
          {/* Formal Decisions */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">
                  Formal Decisions ({meeting.decisions.length})
                </h2>
              </div>
              {meeting.decisions.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">No formal decisions recorded yet.</div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {meeting.decisions.map((dec) => (
                    <div key={dec.id} className="p-4 space-y-1">
                      <div className="text-sm font-semibold text-slate-900">{dec.title}</div>
                      {dec.rationale && <p className="text-xs text-slate-600">{dec.rationale}</p>}
                      <div className="text-xs text-slate-500 tabular-nums">
                        Recorded by {dec.ownerName} · {formatDateTime(dec.decidedAt)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {isOrganizerOrHead && (
              <form
                onSubmit={addDecision}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <h3 className="text-sm font-semibold text-slate-900">Record Formal Decision</h3>
                <input
                  type="text"
                  required
                  value={decTitle}
                  onChange={(e) => setDecTitle(e.target.value)}
                  placeholder="Decision resolution title"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <textarea
                  rows={2}
                  value={decRationale}
                  onChange={(e) => setDecRationale(e.target.value)}
                  placeholder="Rationale or vote summary..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  className="w-full px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  Log Decision
                </button>
              </form>
            )}
          </div>

          {/* Action Items */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">
                  Assigned Action Items ({meeting.actionItems.length})
                </h2>
              </div>
              {meeting.actionItems.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">No action items assigned yet.</div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {meeting.actionItems.map((act) => {
                    const canEdit =
                      act.assigneeUserId === currentUser.id || isOrganizerOrHead;
                    return (
                      <div key={act.id} className="p-4 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900">{act.title}</div>
                          <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                            Assignee: {act.assigneeName} · Due {act.dueDate} · {act.priority}{' '}
                            priority
                          </div>
                        </div>
                        {canEdit ? (
                          <select
                            value={act.status}
                            onChange={(e) =>
                              updateActionStatus(act.id, e.target.value as ActionStatus)
                            }
                            className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white capitalize"
                          >
                            <option value="open">Open</option>
                            <option value="in_progress">In Progress</option>
                            <option value="completed">Completed</option>
                          </select>
                        ) : (
                          <span className="text-xs capitalize text-slate-600">
                            {act.status.replace('_', ' ')}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {isOrganizerOrHead && (
              <form
                onSubmit={addActionItem}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <h3 className="text-sm font-semibold text-slate-900">Assign Action Item</h3>
                <input
                  type="text"
                  required
                  value={actTitle}
                  onChange={(e) => setActTitle(e.target.value)}
                  placeholder="Action deliverable title"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <div className="grid sm:grid-cols-3 gap-2">
                  <select
                    value={actAssignee}
                    onChange={(e) => setActAssignee(e.target.value)}
                    className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    required
                    value={actDue}
                    onChange={(e) => setActDue(e.target.value)}
                    className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg tabular-nums"
                  />
                  <select
                    value={actPriority}
                    onChange={(e) => setActPriority(e.target.value as 'high' | 'medium' | 'low')}
                    className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="high">High Priority</option>
                    <option value="medium">Medium Priority</option>
                    <option value="low">Low Priority</option>
                  </select>
                </div>
                <button
                  type="submit"
                  className="w-full px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                >
                  Assign Action Item
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
