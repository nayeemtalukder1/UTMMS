import React from 'react';
import {
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Clock,
  Plus,
  Video,
} from 'lucide-react';
import { apiFetch, formatDateTime, hasRole, roleLabel } from '../lib/api.ts';
import type { ActionItem, Meeting, RsvpStatus, User } from '../types.ts';

interface DashboardViewProps {
  currentUser: User;
  meetings: Meeting[];
  actions: ActionItem[];
  onOpenMeeting: (meetingId: string) => void;
  onJoinRoom: (meetingId: string) => void;
  onNewMeeting: () => void;
  onRefresh: () => void;
  onNavigate: (tab: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  currentUser,
  meetings,
  actions,
  onOpenMeeting,
  onJoinRoom,
  onNewMeeting,
  onRefresh,
  onNavigate,
}) => {
  const canCreate = hasRole(currentUser.roles, ['super_admin', 'dept_head', 'organizer']);
  const liveMeetings = meetings.filter((m) => m.roomStatus === 'open');
  const upcomingMeetings = meetings.filter((m) => m.roomStatus === 'scheduled');
  const pendingInvites = meetings.filter(
    (m) =>
      (m.roomStatus === 'scheduled' || m.roomStatus === 'open') &&
      (m.myRsvpStatus === 'pending' || m.myRsvpStatus === 'tentative')
  );
  const myOpenActions = actions.filter(
    (a) => a.status !== 'completed' && (a.assigneeUserId === currentUser.id || canCreate)
  );

  const handleRsvp = async (meetingId: string, rsvpStatus: RsvpStatus) => {
    await apiFetch(`/api/meetings/${meetingId}/rsvp`, {
      method: 'POST',
      body: JSON.stringify({ rsvpStatus }),
    });
    onRefresh();
  };

  return (
    <div className="space-y-8">
      {/* Header Banner */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500">
            {currentUser.roles.map(roleLabel).join(' · ')}
            {currentUser.departmentName ? ` · ${currentUser.departmentName}` : ''}
          </div>
          <h1 className="mt-1 text-2xl font-semibold text-slate-900 tracking-tight">
            Welcome back, {currentUser.name}
          </h1>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('availability')}
            className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            Update Availability
          </button>
          {canCreate && (
            <button
              type="button"
              onClick={onNewMeeting}
              className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Schedule Meeting</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Live Meeting Rooms</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {liveMeetings.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">Ready for immediate WebRTC join</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Upcoming Scheduled</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {upcomingMeetings.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">Across your active scope</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Pending RSVPs</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {pendingInvites.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">Awaiting your confirmation</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Open Action Items</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {myOpenActions.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">Assigned deliverables & tasks</div>
        </div>
      </div>

      {/* Active / Live Meetings */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">Active Online & Hybrid Rooms</h2>
          <button
            type="button"
            onClick={() => onNavigate('meetings')}
            className="text-xs font-medium text-blue-700 hover:underline"
          >
            View all meetings
          </button>
        </div>

        {liveMeetings.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">
            No meeting rooms are currently live. Start a scheduled meeting from its workspace when
            ready.
          </div>
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {liveMeetings.map((m) => (
              <div
                key={m.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="text-xs text-emerald-700 font-medium">
                    Room Open · {m.meetingType.toUpperCase()} · {m.departmentName}
                  </div>
                  <h3 className="mt-1.5 text-base font-semibold text-slate-900">{m.title}</h3>
                  <p className="mt-1 text-xs text-slate-500 line-clamp-2">{m.description}</p>
                  <div className="mt-3 text-xs text-slate-600 tabular-nums">
                    Organizer: {m.organizerName} · {m.acceptedCount}/{m.participantCount} confirmed
                  </div>
                </div>
                <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => onOpenMeeting(m.id)}
                    className="text-xs font-medium text-slate-700 hover:text-slate-900 flex items-center gap-1"
                  >
                    <span>Open Workspace</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                  {m.meetingType !== 'physical' && (
                    <button
                      type="button"
                      onClick={() => onJoinRoom(m.id)}
                      className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                    >
                      <Video className="w-3.5 h-3.5" />
                      <span>Join WebRTC Room</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Two-Column Lower Grid: Upcoming + Invitations | Action Items */}
      <div className="grid lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-slate-500" />
              <span>Upcoming Schedule & Invitations</span>
            </h2>
            <span className="text-xs text-slate-500 tabular-nums">
              {upcomingMeetings.length} scheduled
            </span>
          </div>
          {upcomingMeetings.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">No upcoming scheduled meetings.</div>
          ) : (
            <div className="divide-y divide-slate-200">
              {upcomingMeetings.slice(0, 5).map((m) => (
                <div
                  key={m.id}
                  className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50"
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenMeeting(m.id)}
                      className="text-sm font-semibold text-slate-900 hover:text-blue-700 text-left truncate block"
                    >
                      {m.title}
                    </button>
                    <div className="mt-1 text-xs text-slate-500 tabular-nums">
                      {formatDateTime(m.scheduledStartTime)} · {m.meetingType} · {m.location}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {m.myRsvpStatus && (
                      <div className="flex items-center gap-1">
                        {(['accepted', 'tentative', 'declined'] as RsvpStatus[]).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => handleRsvp(m.id, st)}
                            className={`px-2 py-1 text-xs rounded border capitalize transition-colors ${
                              m.myRsvpStatus === st
                                ? st === 'accepted'
                                  ? 'bg-emerald-700 text-white border-emerald-700'
                                  : st === 'declined'
                                  ? 'bg-red-700 text-white border-red-700'
                                  : 'bg-amber-600 text-white border-amber-600'
                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-slate-500" />
              <span>Priority Action Items</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('actions')}
              className="text-xs font-medium text-blue-700 hover:underline"
            >
              All tasks
            </button>
          </div>
          {myOpenActions.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">All assigned action items are completed.</div>
          ) : (
            <div className="divide-y divide-slate-200">
              {myOpenActions.slice(0, 5).map((act) => (
                <div key={act.id} className="p-4 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-sm font-medium text-slate-900">{act.title}</div>
                    <span className="text-xs text-slate-500 capitalize shrink-0">
                      {act.status.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Due {act.dueDate} · {act.assigneeName} · {act.priority} priority
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
