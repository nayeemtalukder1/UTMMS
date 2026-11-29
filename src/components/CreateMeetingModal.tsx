import React, { useState } from 'react';
import { CalendarClock, Check, Sparkles, Users, X } from 'lucide-react';
import { apiFetch, formatDateTime, formatTimeOnly } from '../lib/api.ts';
import type {
  Department,
  MeetingType,
  RecurrenceRule,
  SlotRecommendation,
  User,
} from '../types.ts';

interface CreateMeetingModalProps {
  currentUser: User;
  users: User[];
  departments: Department[];
  onClose: () => void;
  onCreated: (meetingId: string) => void;
}

function defaultDateStr(offsetDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

export const CreateMeetingModal: React.FC<CreateMeetingModalProps> = ({
  currentUser,
  users,
  departments,
  onClose,
  onCreated,
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [meetingType, setMeetingType] = useState<MeetingType>('hybrid');
  const [departmentId, setDepartmentId] = useState(
    currentUser.departmentId || departments[0]?.id || ''
  );
  const [location, setLocation] = useState('Senate Annex Room 304');
  const [recurrenceRule, setRecurrenceRule] = useState<RecurrenceRule>('none');
  const [recurrenceOccurrences, setRecurrenceOccurrences] = useState(3);
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(true);
  const [allowScreenShare, setAllowScreenShare] = useState(true);
  const [minQuorum, setMinQuorum] = useState(2);
  const [attendanceMinPercent, setAttendanceMinPercent] = useState(60);
  const [attendanceLateMinutes, setAttendanceLateMinutes] = useState(10);

  const [requiredIds, setRequiredIds] = useState<string[]>(
    users.filter((u) => u.id !== currentUser.id).slice(0, 2).map((u) => u.id)
  );
  const [optionalIds, setOptionalIds] = useState<string[]>([]);

  // Schedule fields
  const [startDate, setStartDate] = useState(defaultDateStr(1));
  const [startTime, setStartTime] = useState('10:00');
  const [durationMinutes, setDurationMinutes] = useState(60);

  // Smart scheduling
  const [rangeStart, setRangeStart] = useState(defaultDateStr(1));
  const [rangeEnd, setRangeEnd] = useState(defaultDateStr(5));
  const [recommendations, setRecommendations] = useState<SlotRecommendation[] | null>(null);
  const [recommending, setRecommending] = useState(false);

  const [agendaInput, setAgendaInput] = useState(
    'Opening & Attendance Check\nPrimary Discussion Item\nDecisions & Next Steps'
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleParticipant = (uid: string, list: 'required' | 'optional') => {
    if (list === 'required') {
      setRequiredIds((prev) => (prev.includes(uid) ? prev.filter((i) => i !== uid) : [...prev, uid]));
      setOptionalIds((prev) => prev.filter((i) => i !== uid));
    } else {
      setOptionalIds((prev) => (prev.includes(uid) ? prev.filter((i) => i !== uid) : [...prev, uid]));
      setRequiredIds((prev) => prev.filter((i) => i !== uid));
    }
  };

  const runSmartRecommend = async () => {
    setRecommending(true);
    setError(null);
    try {
      const res = await apiFetch<{ recommendations: SlotRecommendation[] }>(
        '/api/scheduling/recommend',
        {
          method: 'POST',
          body: JSON.stringify({
            startDate: rangeStart,
            endDate: rangeEnd,
            durationMinutes,
            requiredUserIds: requiredIds,
            optionalUserIds: optionalIds,
            minQuorum,
          }),
        }
      );
      setRecommendations(res.recommendations);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to evaluate slots');
    } finally {
      setRecommending(false);
    }
  };

  const applyRecommendedSlot = (slot: SlotRecommendation) => {
    const dt = new Date(slot.startTime);
    setStartDate(dt.toISOString().slice(0, 10));
    setStartTime(dt.toISOString().slice(11, 16));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const startIso = new Date(`${startDate}T${startTime}:00.000Z`).toISOString();
      const endIso = new Date(Date.parse(startIso) + durationMinutes * 60_000).toISOString();

      const res = await apiFetch<{ meetingId: string }>('/api/meetings', {
        method: 'POST',
        body: JSON.stringify({
          title,
          description,
          meetingType,
          scheduledStartTime: startIso,
          scheduledEndTime: endIso,
          location: meetingType === 'online' ? 'Online WebRTC Room' : location,
          recurrenceRule,
          recurrenceOccurrences: recurrenceRule === 'none' ? 1 : recurrenceOccurrences,
          waitingRoomEnabled,
          minQuorum,
          allowParticipantScreenShare: allowScreenShare,
          attendanceMinPercent,
          attendanceLateMinutes,
          departmentId,
          requiredUserIds: requiredIds,
          optionalUserIds: optionalIds,
          initialAgendaTitles: agendaInput
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      onCreated(res.meetingId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create meeting');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Schedule Faculty Meeting</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Configure modality, participants, smart availability scoring, and room rules
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-6 space-y-6">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
              {error}
            </div>
          )}

          {/* Core Details */}
          <div className="grid md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Meeting Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Spring Semester Course Allocation Committee"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
              <select
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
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
              <label className="block text-xs font-medium text-slate-700 mb-1">Modality</label>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {(['online', 'hybrid', 'physical'] as MeetingType[]).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setMeetingType(type)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                      meetingType === type
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {type}
                  </button>
                ))}
              </div>
            </div>

            {meetingType !== 'online' && (
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Physical Room / Venue
                </label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            )}

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Purpose & Context
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Outline meeting goals and preparation notes..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {/* Participants */}
          <div className="border-t border-slate-200 pt-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-600" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Participants ({requiredIds.length} Required · {optionalIds.length} Optional)
                </h3>
              </div>
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <span>Minimum Quorum:</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={minQuorum}
                  onChange={(e) => setMinQuorum(Number(e.target.value) || 1)}
                  className="w-16 px-2 py-1 border border-slate-300 rounded text-xs tabular-nums"
                />
              </div>
            </div>

            <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-200">
              {users
                .filter((u) => u.id !== currentUser.id)
                .map((u) => {
                  const isReq = requiredIds.includes(u.id);
                  const isOpt = optionalIds.includes(u.id);
                  return (
                    <div
                      key={u.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 truncate">{u.name}</div>
                        <div className="text-xs text-slate-500 truncate">
                          {u.designation} {u.departmentName ? `· ${u.departmentName}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => toggleParticipant(u.id, 'required')}
                          className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors ${
                            isReq
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          Required
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleParticipant(u.id, 'optional')}
                          className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors ${
                            isOpt
                              ? 'bg-slate-800 text-white border-slate-800'
                              : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          Optional
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>

          {/* Smart Slot Recommender */}
          <div className="border-t border-slate-200 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-blue-700" />
                  <span>Smart Availability Slot Recommender</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Evaluates teacher availability, lecture blocks, and meeting overlaps. You choose
                  the final time.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={rangeStart}
                  onChange={(e) => setRangeStart(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg tabular-nums"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="date"
                  value={rangeEnd}
                  onChange={(e) => setRangeEnd(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg tabular-nums"
                />
                <button
                  type="button"
                  disabled={recommending || requiredIds.length + optionalIds.length === 0}
                  onClick={runSmartRecommend}
                  className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  {recommending ? 'Analyzing...' : 'Recommend Slots'}
                </button>
              </div>
            </div>

            {recommendations && (
              <div className="mb-4 border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-56 overflow-y-auto">
                {recommendations.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">
                    No working-hour slots found in the selected date window.
                  </div>
                ) : (
                  recommendations.map((slot) => (
                    <div
                      key={slot.startTime}
                      className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs hover:bg-slate-50"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="font-semibold text-slate-900 tabular-nums">
                          {formatDateTime(slot.startTime)} – {formatTimeOnly(slot.endTime)}
                        </div>
                        <div className="text-slate-600 tabular-nums">
                          Score {slot.score}% · Required {slot.requiredAvailableCount}/
                          {slot.requiredTotal} · Optional {slot.optionalAvailableCount}/
                          {slot.optionalTotal} ·{' '}
                          <span
                            className={
                              slot.recommendationStatus === 'recommended'
                                ? 'text-emerald-700 font-medium'
                                : slot.recommendationStatus === 'partial'
                                ? 'text-amber-700 font-medium'
                                : 'text-red-700 font-medium'
                            }
                          >
                            {slot.recommendationStatus === 'recommended'
                              ? 'Recommended'
                              : slot.recommendationStatus === 'partial'
                              ? 'Partial Availability'
                              : 'Not Recommended (Below Quorum)'}
                          </span>
                        </div>
                        {slot.missingParticipants.length > 0 && (
                          <div className="text-slate-500">
                            Unavailable:{' '}
                            {slot.missingParticipants
                              .map((m) => `${m.name} (${m.reason})`)
                              .join('; ')}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => applyRecommendedSlot(slot)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md whitespace-nowrap shrink-0 flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Use Slot</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Final Confirmed Date/Time & Recurrence */}
            <div className="grid sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Date (UTC)
                </label>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Start Time (UTC)
                </label>
                <input
                  type="time"
                  required
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Duration (min)
                </label>
                <select
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white tabular-nums"
                >
                  <option value={30}>30 minutes</option>
                  <option value={60}>60 minutes</option>
                  <option value={90}>90 minutes</option>
                  <option value={120}>120 minutes</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Recurrence</label>
                <select
                  value={recurrenceRule}
                  onChange={(e) => setRecurrenceRule(e.target.value as RecurrenceRule)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="none">One-time</option>
                  <option value="weekly">Weekly</option>
                  <option value="biweekly">Bi-weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
            </div>

            {recurrenceRule !== 'none' && (
              <div className="mt-3 flex items-center gap-3 text-xs text-slate-600">
                <span>Number of recurring sessions to generate:</span>
                <input
                  type="number"
                  min={2}
                  max={8}
                  value={recurrenceOccurrences}
                  onChange={(e) => setRecurrenceOccurrences(Number(e.target.value) || 2)}
                  className="w-16 px-2 py-1 border border-slate-300 rounded tabular-nums"
                />
              </div>
            )}
          </div>

          {/* Room Controls & Attendance Rules */}
          <div className="border-t border-slate-200 pt-5 grid md:grid-cols-2 gap-4">
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-slate-800">Online Room & Attendance Rules</h4>
              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={waitingRoomEnabled}
                  onChange={(e) => setWaitingRoomEnabled(e.target.checked)}
                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                />
                <span>Enable Waiting Room (host admits participants)</span>
              </label>
              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowScreenShare}
                  onChange={(e) => setAllowScreenShare(e.target.checked)}
                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                />
                <span>Allow participant screen sharing</span>
              </label>
              <div className="flex items-center gap-4 pt-1 text-xs text-slate-600">
                <label className="flex items-center gap-1.5">
                  <span>Present threshold %:</span>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={attendanceMinPercent}
                    onChange={(e) => setAttendanceMinPercent(Number(e.target.value) || 60)}
                    className="w-14 px-2 py-1 border border-slate-300 rounded tabular-nums"
                  />
                </label>
                <label className="flex items-center gap-1.5">
                  <span>Late after (min):</span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={attendanceLateMinutes}
                    onChange={(e) => setAttendanceLateMinutes(Number(e.target.value) || 10)}
                    className="w-14 px-2 py-1 border border-slate-300 rounded tabular-nums"
                  />
                </label>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                Initial Agenda Items (one per line)
              </label>
              <textarea
                rows={4}
                value={agendaInput}
                onChange={(e) => setAgendaInput(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors disabled:opacity-60"
            >
              <CalendarClock className="w-4 h-4" />
              <span>{submitting ? 'Scheduling...' : 'Create Meeting & Send Invitations'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
