import React, { useMemo, useState } from 'react';
import { Plus, Search, Video } from 'lucide-react';
import { formatDateTime, hasRole } from '../lib/api.ts';
import type { Meeting, MeetingType, RoomStatus, User } from '../types.ts';

interface MeetingsViewProps {
  currentUser: User;
  meetings: Meeting[];
  onOpenMeeting: (meetingId: string) => void;
  onJoinRoom: (meetingId: string) => void;
  onNewMeeting: () => void;
}

export const MeetingsView: React.FC<MeetingsViewProps> = ({
  currentUser,
  meetings,
  onOpenMeeting,
  onJoinRoom,
  onNewMeeting,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | RoomStatus>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | MeetingType>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const canCreate = hasRole(currentUser.roles, ['super_admin', 'dept_head', 'organizer']);

  const filtered = useMemo(() => {
    return meetings.filter((m) => {
      if (statusFilter !== 'all' && m.roomStatus !== statusFilter) return false;
      if (typeFilter !== 'all' && m.meetingType !== typeFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hit =
          m.title.toLowerCase().includes(q) ||
          (m.departmentName ?? '').toLowerCase().includes(q) ||
          (m.organizerName ?? '').toLowerCase().includes(q) ||
          m.location.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [meetings, statusFilter, typeFilter, searchQuery]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Academic Meetings Directory
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Schedule, review invitations, launch WebRTC rooms, and inspect past records
          </p>
        </div>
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

      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'open', label: 'Live' },
                { id: 'scheduled', label: 'Scheduled' },
                { id: 'ended', label: 'Ended' },
                { id: 'archived', label: 'Archived' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | MeetingType)}
            aria-label="Filter by meeting modality"
            className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-700"
          >
            <option value="all">All Modalities</option>
            <option value="online">Online Only</option>
            <option value="hybrid">Hybrid</option>
            <option value="physical">Physical Only</option>
          </select>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search meetings, department, organizer..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <div className="text-sm font-medium text-slate-800">
              No meetings match your current filters
            </div>
            <p className="text-xs text-slate-500">
              Adjust your search terms or modality filters, or schedule a new department session.
            </p>
            {canCreate && (
              <button
                type="button"
                onClick={onNewMeeting}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Schedule First Meeting</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4">Meeting & Department</th>
                  <th className="py-3 px-4">Date & Time (EST)</th>
                  <th className="py-3 px-4">Modality</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Confirmed</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filtered.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3.5 px-4 max-w-md">
                      <button
                        type="button"
                        onClick={() => onOpenMeeting(m.id)}
                        className="font-semibold text-slate-900 hover:text-blue-700 text-left block"
                      >
                        {m.title}
                      </button>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {m.departmentName ?? 'University'} · Organizer: {m.organizerName}
                        {m.recurrenceRule !== 'none' ? ` · Recurring (${m.recurrenceRule})` : ''}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {formatDateTime(m.scheduledStartTime)}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700 capitalize whitespace-nowrap">
                      {m.meetingType}
                    </td>
                    <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                      <span
                        className={
                          m.roomStatus === 'open'
                            ? 'text-emerald-700 font-semibold'
                            : m.roomStatus === 'scheduled'
                            ? 'text-blue-700 font-medium'
                            : 'text-slate-500'
                        }
                      >
                        {m.roomStatus === 'open'
                          ? 'Live Open'
                          : m.roomStatus === 'scheduled'
                          ? m.approvalStatus === 'pending'
                            ? 'Scheduled (Pending Approval)'
                            : 'Scheduled'
                          : m.roomStatus === 'ended'
                          ? 'Ended'
                          : 'Archived'}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700 text-right tabular-nums whitespace-nowrap">
                      {m.acceptedCount ?? 0}/{m.participantCount ?? 0}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        {m.roomStatus === 'open' && m.meetingType !== 'physical' && (
                          <button
                            type="button"
                            onClick={() => onJoinRoom(m.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
                          >
                            <Video className="w-3.5 h-3.5" />
                            <span>Join</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenMeeting(m.id)}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
                        >
                          Manage
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
