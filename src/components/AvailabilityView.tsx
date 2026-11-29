import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Plus, Trash2 } from 'lucide-react';
import { apiFetch, hasRole } from '../lib/api.ts';
import type { AvailabilitySlot, User } from '../types.ts';

interface AvailabilityViewProps {
  currentUser: User;
  users: User[];
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const AvailabilityView: React.FC<AvailabilityViewProps> = ({ currentUser, users }) => {
  const canInspectOthers = hasRole(currentUser.roles, ['super_admin', 'dept_head', 'organizer']);
  const [selectedUserId, setSelectedUserId] = useState(currentUser.id);
  const [slots, setSlots] = useState<AvailabilitySlot[]>([]);
  const [loading, setLoading] = useState(true);

  const [mode, setMode] = useState<'weekly' | 'date'>('weekly');
  const [dayOfWeek, setDayOfWeek] = useState(1);
  const [specificDate, setSpecificDate] = useState(
    new Date(Date.now() + 86400_000).toISOString().slice(0, 10)
  );
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('11:00');
  const [slotType, setSlotType] = useState<'available' | 'blocked'>('blocked');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadSlots = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ slots: AvailabilitySlot[] }>(
        `/api/availability?userId=${encodeURIComponent(selectedUserId)}`
      );
      setSlots(res.slots);
    } finally {
      setLoading(false);
    }
  }, [selectedUserId]);

  useEffect(() => {
    loadSlots();
  }, [loadSlots]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/availability', {
        method: 'POST',
        body: JSON.stringify({
          dayOfWeek: mode === 'weekly' ? dayOfWeek : null,
          specificDate: mode === 'date' ? specificDate : null,
          startTime,
          endTime,
          slotType,
          note,
        }),
      });
      setNote('');
      await loadSlots();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save slot');
    }
  };

  const handleDelete = async (id: string) => {
    await apiFetch(`/api/availability/${id}`, { method: 'DELETE' });
    await loadSlots();
  };

  const isViewingSelf = selectedUserId === currentUser.id;
  const weeklySlots = slots.filter((s) => s.specificDate === null);
  const dateExceptions = slots.filter((s) => s.specificDate !== null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Teacher Availability & Lecture Blocks
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Declare available committee hours or blocked lecture windows for Smart Scheduling
          </p>
        </div>

        {canInspectOthers && (
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-slate-600">Viewing Faculty:</label>
            <select
              value={selectedUserId}
              onChange={(e) => setSelectedUserId(e.target.value)}
              className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} {u.id === currentUser.id ? '(You)' : ''}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-6">
          {/* Weekly Recurring Windows */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-slate-500" />
                <span>Weekly Recurring Schedule</span>
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">{weeklySlots.length} blocks</span>
            </div>

            {loading ? (
              <div className="p-6 text-sm text-slate-500">Loading availability...</div>
            ) : weeklySlots.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">No weekly availability windows set.</div>
            ) : (
              <div className="divide-y divide-slate-200">
                {weeklySlots.map((s) => (
                  <div key={s.id} className="px-5 py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-slate-900 tabular-nums">
                        {s.dayOfWeek !== null ? DAYS[s.dayOfWeek] : '—'} · {s.startTime} –{' '}
                        {s.endTime}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        <span
                          className={
                            s.slotType === 'available'
                              ? 'text-emerald-700 font-medium'
                              : 'text-red-700 font-medium'
                          }
                        >
                          {s.slotType === 'available' ? 'Available' : 'Blocked'}
                        </span>
                        {s.note ? ` · ${s.note}` : ''}
                      </div>
                    </div>
                    {(isViewingSelf || hasRole(currentUser.roles, ['super_admin'])) && (
                      <button
                        type="button"
                        onClick={() => handleDelete(s.id)}
                        aria-label="Remove availability block"
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Date-Specific Overrides */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Date-Specific Overrides</h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {dateExceptions.length} date override(s)
              </span>
            </div>
            {dateExceptions.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">No date-specific overrides recorded.</div>
            ) : (
              <div className="divide-y divide-slate-200">
                {dateExceptions.map((s) => (
                  <div key={s.id} className="px-5 py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-slate-900 tabular-nums">
                        {s.specificDate} · {s.startTime} – {s.endTime}
                      </div>
                      <div className="text-xs text-slate-500">
                        <span
                          className={
                            s.slotType === 'available'
                              ? 'text-emerald-700 font-medium'
                              : 'text-red-700 font-medium'
                          }
                        >
                          {s.slotType === 'available' ? 'Available' : 'Blocked'}
                        </span>
                        {s.note ? ` · ${s.note}` : ''}
                      </div>
                    </div>
                    {(isViewingSelf || hasRole(currentUser.roles, ['super_admin'])) && (
                      <button
                        type="button"
                        onClick={() => handleDelete(s.id)}
                        aria-label="Remove date override"
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Add Slot Form (only when viewing self) */}
        <div className="lg:col-span-4">
          <form
            onSubmit={handleAdd}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Add Availability / Block</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {isViewingSelf
                  ? 'Slots apply immediately to Smart Scheduling recommendations.'
                  : 'Switch back to your own profile to add new blocks.'}
              </p>
            </div>

            {error && (
              <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">
                {error}
              </div>
            )}

            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setMode('weekly')}
                className={`py-1.5 text-xs font-medium rounded-md ${
                  mode === 'weekly' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Weekly Day
              </button>
              <button
                type="button"
                onClick={() => setMode('date')}
                className={`py-1.5 text-xs font-medium rounded-md ${
                  mode === 'date' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Specific Date
              </button>
            </div>

            {mode === 'weekly' ? (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Day of Week</label>
                <select
                  value={dayOfWeek}
                  onChange={(e) => setDayOfWeek(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {[1, 2, 3, 4, 5].map((d) => (
                    <option key={d} value={d}>
                      {DAYS[d]}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                <input
                  type="date"
                  value={specificDate}
                  onChange={(e) => setSpecificDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Start (UTC)</label>
                <input
                  type="time"
                  required
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">End (UTC)</label>
                <input
                  type="time"
                  required
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
              <select
                value={slotType}
                onChange={(e) => setSlotType(e.target.value as 'available' | 'blocked')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="blocked">Blocked (Lecture / Conflict)</option>
                <option value="available">Available Window</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Note (optional)
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g., CS-204 Lab Session"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              disabled={!isViewingSelf}
              className="w-full flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save Availability Block</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
