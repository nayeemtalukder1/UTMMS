import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  CalendarClock,
  CalendarDays,
  CheckSquare,
  LayoutDashboard,
  LogOut,
  Menu,
  Shield,
  Video,
  X,
} from 'lucide-react';
import { ActionsView } from './components/ActionsView.tsx';
import { AdminView } from './components/AdminView.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { AvailabilityView } from './components/AvailabilityView.tsx';
import { CreateMeetingModal } from './components/CreateMeetingModal.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { MeetingDetailView } from './components/MeetingDetailView.tsx';
import { MeetingRoomView } from './components/MeetingRoomView.tsx';
import { MeetingsView } from './components/MeetingsView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import {
  apiFetch,
  formatDateTime,
  getAuthToken,
  getInitials,
  hasRole,
  roleLabel,
  setAuthToken,
} from './lib/api.ts';
import type {
  ActionItem,
  Department,
  Faculty,
  Meeting,
  NotificationItem,
  User,
} from './types.ts';

type NavTab =
  | 'overview'
  | 'meetings'
  | 'availability'
  | 'actions'
  | 'reports'
  | 'governance';

export default function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [activeRoomMeetingId, setActiveRoomMeetingId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  // Domain Data
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [actions, setActions] = useState<ActionItem[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [faculties, setFaculties] = useState<Faculty[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const loadWorkspaceData = useCallback(async () => {
    if (!getAuthToken()) return;
    try {
      const [mtgRes, actRes, usrRes, deptRes, facRes, notifRes] = await Promise.all([
        apiFetch<{ meetings: Meeting[] }>('/api/meetings'),
        apiFetch<{ actions: ActionItem[] }>('/api/actions'),
        apiFetch<{ users: User[] }>('/api/users'),
        apiFetch<{ departments: Department[] }>('/api/org/departments'),
        apiFetch<{ faculties: Faculty[] }>('/api/org/faculties'),
        apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);
      setMeetings(mtgRes.meetings);
      setActions(actRes.actions);
      setUsers(usrRes.users);
      setDepartments(deptRes.departments);
      setFaculties(facRes.faculties);
      setNotifications(notifRes.notifications);
    } catch {
      // Token may have expired
    }
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    loadWorkspaceData();

    const token = getAuthToken();
    if (!token) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/app?token=${encodeURIComponent(token)}`);

    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data as string) as { type?: string };
        if (msg.type === 'notifications:new' || msg.type === 'meeting:status_changed') {
          loadWorkspaceData();
        }
      } catch {
        // Ignore malformed
      }
    };

    return () => {
      ws.close();
    };
  }, [currentUser, loadWorkspaceData]);

  const handleSignOut = () => {
    setAuthToken(null);
    setCurrentUser(null);
    setSelectedMeetingId(null);
    setActiveRoomMeetingId(null);
    setActiveTab('overview');
  };

  const markNotifRead = async (id: string, relatedMeetingId: string | null) => {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
    setNotifOpen(false);
    if (relatedMeetingId) {
      setSelectedMeetingId(relatedMeetingId);
      setActiveTab('meetings');
    }
    loadWorkspaceData();
  };

  const markAllRead = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    loadWorkspaceData();
  };

  if (!currentUser) {
    return <AuthScreen onAuthenticated={(u) => setCurrentUser(u)} />;
  }

  // Full-screen WebRTC Meeting Room View
  if (activeRoomMeetingId) {
    return (
      <MeetingRoomView
        meetingId={activeRoomMeetingId}
        currentUser={currentUser}
        onExit={() => {
          setActiveRoomMeetingId(null);
          loadWorkspaceData();
        }}
      />
    );
  }

  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const canViewReports = hasRole(currentUser.roles, ['super_admin', 'dept_head', 'organizer']);

  const navItems: Array<{ id: NavTab; label: string; icon: React.FC<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'meetings', label: 'Meetings', icon: Video },
    { id: 'availability', label: 'Availability', icon: CalendarDays },
    { id: 'actions', label: 'Action Items', icon: CheckSquare },
    ...(canViewReports ? [{ id: 'reports' as const, label: 'Reports', icon: BarChart3 }] : []),
    { id: 'governance', label: 'Governance', icon: Shield },
  ];

  const activeNavLabel = navItems.find((i) => i.id === activeTab)?.label ?? 'Overview';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Left Sidebar (Desktop) */}
      <aside className="hidden lg:flex w-64 bg-slate-900 text-slate-200 flex-col justify-between shrink-0 border-r border-slate-800">
        <div>
          <div className="h-16 px-5 flex items-center border-b border-slate-800">
            <span className="font-display text-lg font-semibold tracking-tight text-white whitespace-nowrap">
              UTMMS
            </span>
          </div>

          <nav className="p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setSelectedMeetingId(null);
                  }}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* User Profile Footer */}
        <div className="p-4 border-t border-slate-800 space-y-3">
          <div className="flex items-center gap-3 min-w-0">
            {currentUser.avatarUrl ? (
              <img
                src={currentUser.avatarUrl}
                alt={currentUser.name}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-full object-cover border border-slate-700 shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-xs font-semibold text-white shrink-0">
                {getInitials(currentUser.name)}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">{currentUser.name}</div>
              <div className="text-[11px] text-slate-400 truncate">
                {currentUser.roles.map(roleLabel).join(', ')}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Switch Role / Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 bg-slate-900 text-white flex flex-col justify-between p-4 z-10">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-slate-800">
                <span className="font-display text-lg font-semibold">UTMMS</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1 text-slate-400 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="mt-4 space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setSelectedMeetingId(null);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg ${
                        activeTab === item.id ? 'bg-blue-700 text-white' : 'text-slate-300'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-800 rounded-lg"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Switch Role / Sign Out</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-16 px-4 sm:px-8 bg-white border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 flex items-center gap-2 truncate">
              <span className="font-medium text-slate-900">Academic Portal</span>
              <span aria-hidden="true">/</span>
              <span>{selectedMeetingId ? 'Meeting Workspace' : activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0 relative">
            {hasRole(currentUser.roles, ['super_admin', 'dept_head', 'organizer']) && (
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
              >
                <CalendarClock className="w-3.5 h-3.5" />
                <span>Schedule Meeting</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setNotifOpen((o) => !o)}
              aria-label="Notifications"
              className="relative p-2 text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-blue-700 text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-12 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl shadow-lg z-40 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    Notification Center
                  </span>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllRead}
                      className="text-xs text-blue-700 hover:underline"
                    >
                      Mark all read
                    </button>
                  )}
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                  {notifications.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500">No notifications yet.</div>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => markNotifRead(n.id, n.relatedMeetingId)}
                        className={`w-full text-left p-3.5 hover:bg-slate-50 transition-colors ${
                          !n.isRead ? 'bg-blue-50/40' : ''
                        }`}
                      >
                        <div className="text-xs font-semibold text-slate-900">{n.title}</div>
                        <div className="text-xs text-slate-600 mt-0.5">{n.message}</div>
                        <div className="text-[11px] text-slate-400 mt-1 tabular-nums">
                          {formatDateTime(n.createdAt)}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Main Scroll Viewport */}
        <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">
          {selectedMeetingId ? (
            <MeetingDetailView
              meetingId={selectedMeetingId}
              currentUser={currentUser}
              users={users}
              onBack={() => setSelectedMeetingId(null)}
              onJoinRoom={(id) => setActiveRoomMeetingId(id)}
              onGlobalRefresh={loadWorkspaceData}
            />
          ) : activeTab === 'overview' ? (
            <DashboardView
              currentUser={currentUser}
              meetings={meetings}
              actions={actions}
              onOpenMeeting={(id) => {
                setSelectedMeetingId(id);
                setActiveTab('meetings');
              }}
              onJoinRoom={(id) => setActiveRoomMeetingId(id)}
              onNewMeeting={() => setShowCreateModal(true)}
              onRefresh={loadWorkspaceData}
              onNavigate={(t) => setActiveTab(t as NavTab)}
            />
          ) : activeTab === 'meetings' ? (
            <MeetingsView
              currentUser={currentUser}
              meetings={meetings}
              onOpenMeeting={(id) => setSelectedMeetingId(id)}
              onJoinRoom={(id) => setActiveRoomMeetingId(id)}
              onNewMeeting={() => setShowCreateModal(true)}
            />
          ) : activeTab === 'availability' ? (
            <AvailabilityView currentUser={currentUser} users={users} />
          ) : activeTab === 'actions' ? (
            <ActionsView
              currentUser={currentUser}
              actions={actions}
              onOpenMeeting={(id) => {
                setSelectedMeetingId(id);
                setActiveTab('meetings');
              }}
              onRefresh={loadWorkspaceData}
            />
          ) : activeTab === 'reports' ? (
            <ReportsView />
          ) : (
            <AdminView
              currentUser={currentUser}
              users={users}
              departments={departments}
              faculties={faculties}
              onRefresh={loadWorkspaceData}
            />
          )}
        </main>
      </div>

      {showCreateModal && (
        <CreateMeetingModal
          currentUser={currentUser}
          users={users}
          departments={departments}
          onClose={() => setShowCreateModal(false)}
          onCreated={(meetingId) => {
            setShowCreateModal(false);
            loadWorkspaceData();
            setSelectedMeetingId(meetingId);
            setActiveTab('meetings');
          }}
        />
      )}
    </div>
  );
}
