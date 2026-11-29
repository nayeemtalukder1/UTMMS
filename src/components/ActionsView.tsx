import React, { useMemo, useState } from 'react';
import { apiFetch, hasRole } from '../lib/api.ts';
import type { ActionItem, ActionStatus, User } from '../types.ts';

interface ActionsViewProps {
  currentUser: User;
  actions: ActionItem[];
  onOpenMeeting: (meetingId: string) => void;
  onRefresh: () => void;
}

export const ActionsView: React.FC<ActionsViewProps> = ({
  currentUser,
  actions,
  onOpenMeeting,
  onRefresh,
}) => {
  const [filter, setFilter] = useState<'all' | 'mine' | 'open' | 'completed'>('all');

  const isManager = hasRole(currentUser.roles, ['super_admin', 'dept_head', 'organizer']);

  const filtered = useMemo(() => {
    return actions.filter((a) => {
      if (filter === 'mine' && a.assigneeUserId !== currentUser.id) return false;
      if (filter === 'open' && a.status === 'completed') return false;
      if (filter === 'completed' && a.status !== 'completed') return false;
      return true;
    });
  }, [actions, filter, currentUser.id]);

  const updateStatus = async (actionId: string, status: ActionStatus) => {
    await apiFetch(`/api/actions/${actionId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    onRefresh();
  };

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Decisions & Action Item Tracker
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Track assigned responsibilities, deadlines, and completion status across university
            meetings
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              { id: 'all', label: 'All Tasks' },
              { id: 'mine', label: 'Assigned to Me' },
              { id: 'open', label: 'Active' },
              { id: 'completed', label: 'Completed' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                filter === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-8 text-sm text-slate-500 text-center">
            No action items match the selected filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4">Deliverable & Source Meeting</th>
                  <th className="py-3 px-4">Assignee</th>
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4">Due Date</th>
                  <th className="py-3 px-4 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.map((act) => {
                  const overdue = act.status !== 'completed' && act.dueDate < today;
                  const canEdit = act.assigneeUserId === currentUser.id || isManager;
                  return (
                    <tr key={act.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4 max-w-md">
                        <div className="font-medium text-slate-900">{act.title}</div>
                        <button
                          type="button"
                          onClick={() => onOpenMeeting(act.meetingId)}
                          className="text-xs text-blue-700 hover:underline mt-0.5 text-left"
                        >
                          {act.meetingTitle ?? 'View source meeting'}
                        </button>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700">{act.assigneeName}</td>
                      <td className="py-3.5 px-4 text-xs capitalize">
                        <span
                          className={
                            act.priority === 'high'
                              ? 'text-red-700 font-medium'
                              : act.priority === 'medium'
                              ? 'text-amber-700 font-medium'
                              : 'text-slate-600'
                          }
                        >
                          {act.priority}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs tabular-nums whitespace-nowrap">
                        <span className={overdue ? 'text-red-700 font-semibold' : 'text-slate-700'}>
                          {act.dueDate}
                          {overdue ? ' (Overdue)' : ''}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {canEdit ? (
                          <select
                            value={act.status}
                            onChange={(e) =>
                              updateStatus(act.id, e.target.value as ActionStatus)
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
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
