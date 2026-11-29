import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { ReportsSummary } from '../types.ts';

export const ReportsView: React.FC = () => {
  const [summary, setSummary] = useState<ReportsSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ summary: ReportsSummary }>('/api/reports/summary')
      .then((res) => setSummary(res.summary))
      .finally(() => setLoading(false));
  }, []);

  const exportCsv = () => {
    if (!summary) return;
    const rows = [
      ['Department', 'Total Meetings', 'Attendance Rate %', 'Open Action Items'],
      ...summary.byDepartment.map((d) => [
        d.departmentName,
        String(d.meetingCount),
        String(d.attendanceRate),
        String(d.openActions),
      ]),
    ];
    const csv = rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `utmms_governance_report_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading || !summary) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
        Computing university analytics...
      </div>
    );
  }

  const maxModality = Math.max(1, ...summary.byModality.map((m) => m.count));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Administrative Reports & Analytics
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Live meeting participation, attendance compliance, and action-item completion metrics
          </p>
        </div>
        <button
          type="button"
          onClick={exportCsv}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Download CSV Report</span>
        </button>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Meetings</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {summary.totalMeetings}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {summary.liveMeetings} live · {summary.scheduledMeetings} scheduled
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Attendance Compliance</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {summary.overallAttendanceRate}%
          </div>
          <div className="mt-1 text-xs text-slate-500">Present + late across recorded sessions</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Action Completion</div>
          <div className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">
            {summary.actionCompletionRate}%
          </div>
          <div className="mt-1 text-xs text-slate-500">Resolved deliverables</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Overdue Tasks</div>
          <div className="mt-2 text-2xl font-semibold text-red-700 tabular-nums">
            {summary.overdueActionsCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">Past target due date</div>
        </div>
      </div>

      {/* Charts & Breakdown */}
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Meetings by Modality</h2>
          <div className="space-y-4 pt-1">
            {summary.byModality.map((m) => {
              const pct = Math.round((m.count / maxModality) * 100);
              return (
                <div key={m.modality} className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-800 capitalize">{m.modality}</span>
                    <span className="text-slate-600 tabular-nums">{m.count} meeting(s)</span>
                  </div>
                  <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        m.modality === 'online'
                          ? 'bg-blue-700'
                          : m.modality === 'hybrid'
                          ? 'bg-slate-800'
                          : 'bg-slate-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Department Activity Breakdown</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4">Department</th>
                  <th className="py-3 px-4 text-right">Meetings</th>
                  <th className="py-3 px-4 text-right">Attendance Rate</th>
                  <th className="py-3 px-4 text-right">Open Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {summary.byDepartment.map((d) => (
                  <tr key={d.departmentId}>
                    <td className="py-3 px-4 font-medium text-slate-900">{d.departmentName}</td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                      {d.meetingCount}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                      {d.attendanceRate}%
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                      {d.openActions}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
