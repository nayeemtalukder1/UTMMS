export type Role = 'super_admin' | 'dept_head' | 'organizer' | 'teacher';

export type MeetingType = 'online' | 'physical' | 'hybrid';
export type RoomStatus = 'scheduled' | 'open' | 'ended' | 'archived';
export type RecurrenceRule = 'none' | 'weekly' | 'biweekly' | 'monthly';
export type RsvpStatus = 'pending' | 'accepted' | 'declined' | 'tentative';
export type AgendaStatus = 'pending' | 'discussed' | 'deferred';
export type MinutesStatus = 'draft' | 'pending_approval' | 'published';
export type ActionStatus = 'open' | 'in_progress' | 'completed';
export type AttendanceStatus = 'present' | 'late' | 'excused' | 'absent';

export interface Faculty {
  id: string;
  name: string;
  code: string;
  deanName: string;
  createdAt: string;
}

export interface Department {
  id: string;
  facultyId: string;
  facultyName?: string;
  name: string;
  code: string;
  headUserId: string | null;
  headName?: string | null;
  createdAt: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  roles: Role[];
  facultyId: string | null;
  facultyName?: string | null;
  departmentId: string | null;
  departmentName?: string | null;
  designation: string;
  avatarUrl: string | null;
  isActive: boolean;
  hasPassword?: boolean;
  createdAt: string;
}

export interface AvailabilitySlot {
  id: string;
  userId: string;
  userName?: string;
  dayOfWeek: number | null; // 0 = Sun ... 6 = Sat
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  slotType: 'available' | 'blocked';
  specificDate: string | null; // YYYY-MM-DD
  note: string;
}

export interface MeetingParticipant {
  id: string;
  meetingId: string;
  userId: string;
  userName: string;
  userEmail: string;
  userDesignation: string;
  userAvatarUrl: string | null;
  departmentName: string | null;
  requiredFlag: boolean;
  rsvpStatus: RsvpStatus;
  rsvpNote: string;
  respondedAt: string | null;
}

export interface AgendaItem {
  id: string;
  meetingId: string;
  sortOrder: number;
  title: string;
  description: string;
  presenterUserId: string | null;
  presenterName: string | null;
  durationMinutes: number;
  status: AgendaStatus;
}

export interface AttendanceRecord {
  id: string;
  meetingId: string;
  userId: string;
  userName: string;
  userDesignation: string;
  mode: 'online' | 'physical';
  connectedSeconds: number;
  suggestedStatus: AttendanceStatus;
  finalStatus: AttendanceStatus | null;
  confirmedBy: string | null;
  confirmedByName: string | null;
  confirmedAt: string | null;
  notes: string;
}

export interface MeetingSessionLog {
  id: string;
  meetingId: string;
  userId: string;
  userName: string;
  joinedAt: string;
  leftAt: string | null;
  connectionStatus: 'connected' | 'disconnected' | 'waiting';
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharingStatus: boolean;
}

export interface MeetingMinutes {
  id: string;
  meetingId: string;
  summary: string;
  keyDiscussions: string;
  status: MinutesStatus;
  authorId: string;
  authorName: string;
  approvedBy: string | null;
  approvedByName: string | null;
  publishedAt: string | null;
  updatedAt: string;
}

export interface MeetingDocument {
  id: string;
  meetingId: string;
  title: string;
  fileName: string;
  fileType: string;
  fileSizeBytes: number;
  uploadedBy: string;
  uploadedByName: string;
  createdAt: string;
}

export interface MeetingDecision {
  id: string;
  meetingId: string;
  meetingTitle?: string;
  title: string;
  rationale: string;
  ownerUserId: string;
  ownerName: string;
  decidedAt: string;
}

export interface ActionItem {
  id: string;
  decisionId: string | null;
  meetingId: string;
  meetingTitle?: string;
  title: string;
  description: string;
  assigneeUserId: string;
  assigneeName: string;
  dueDate: string;
  priority: 'high' | 'medium' | 'low';
  status: ActionStatus;
  updatedAt: string;
}

export interface Meeting {
  id: string;
  title: string;
  description: string;
  meetingType: MeetingType;
  meetingRoomId: string;
  roomStatus: RoomStatus;
  scheduledStartTime: string;
  scheduledEndTime: string;
  actualStartTime: string | null;
  actualEndTime: string | null;
  location: string;
  recurrenceRule: RecurrenceRule;
  recurrenceSeriesId: string | null;
  recurrenceExceptionDate: string | null;
  waitingRoomEnabled: boolean;
  minQuorum: number;
  allowParticipantScreenShare: boolean;
  attendanceMinPercent: number;
  attendanceLateMinutes: number;
  departmentId: string;
  departmentName?: string;
  organizerId: string;
  organizerName?: string;
  approvalStatus: 'pending' | 'approved';
  createdAt: string;
  participantCount?: number;
  acceptedCount?: number;
  myRsvpStatus?: RsvpStatus | null;
}

export interface MeetingDetail extends Meeting {
  participants: MeetingParticipant[];
  agendas: AgendaItem[];
  attendance: AttendanceRecord[];
  sessions: MeetingSessionLog[];
  minutes: MeetingMinutes | null;
  documents: MeetingDocument[];
  decisions: MeetingDecision[];
  actionItems: ActionItem[];
}

export interface NotificationItem {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  relatedMeetingId: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface ActivityLog {
  id: string;
  actorUserId: string;
  actorName: string;
  action: string;
  targetType: string;
  targetId: string;
  metadataJson: string;
  createdAt: string;
}

export interface SlotRecommendation {
  startTime: string;
  endTime: string;
  score: number;
  requiredAvailableCount: number;
  requiredTotal: number;
  optionalAvailableCount: number;
  optionalTotal: number;
  meetsQuorum: boolean;
  recommendationStatus: 'recommended' | 'partial' | 'not_recommended';
  missingParticipants: {
    userId: string;
    name: string;
    required: boolean;
    reason: string;
  }[];
  flags: string[];
}

export interface RoomTokenResponse {
  roomToken: string;
  roomId: string;
  meetingId: string;
  meetingTitle: string;
  meetingType: MeetingType;
  isHost: boolean;
  waitingRoomEnabled: boolean;
  allowParticipantScreenShare: boolean;
  iceServers: RTCIceServer[];
  scheduledStartTime: string;
  scheduledEndTime: string;
  actualStartTime: string | null;
}

export interface ReportsSummary {
  totalMeetings: number;
  liveMeetings: number;
  completedMeetings: number;
  scheduledMeetings: number;
  overallAttendanceRate: number;
  actionCompletionRate: number;
  overdueActionsCount: number;
  byModality: { modality: MeetingType; count: number }[];
  byDepartment: {
    departmentId: string;
    departmentName: string;
    meetingCount: number;
    attendanceRate: number;
    openActions: number;
  }[];
  monthlyTrend: { month: string; meetings: number; attendanceRate: number }[];
}
