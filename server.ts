import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  getUserById,
  hasAnyRole,
  hashPassword,
  mapUserRow,
  requireAuth,
  requireRoles,
  signRoomToken,
  signSessionToken,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/auth.ts';
import { db, initializeDatabase, logActivity } from './server/db.ts';
import { attachRealtimeServer, broadcastAppEvent, forceCloseRoom } from './server/realtime.ts';
import { computeRecommendedSlots } from './server/scheduler.ts';
import type { Meeting, MeetingDetail, ReportsSummary, Role } from './src/types.ts';

dotenv.config();
initializeDatabase();

const app = express();
app.use(express.json({ limit: '2mb' }));

// Simple per-user sliding window rate limiter for sensitive token endpoint
const tokenRateBuckets = new Map<string, number[]>();
function checkTokenRateLimit(userId: string): boolean {
  const now = Date.now();
  const windowMs = 60_000;
  const maxRequests = 20;
  const prev = (tokenRateBuckets.get(userId) ?? []).filter((ts) => now - ts < windowMs);
  if (prev.length >= maxRequests) return false;
  prev.push(now);
  tokenRateBuckets.set(userId, prev);
  return true;
}

function canAccessMeeting(user: NonNullable<AuthenticatedRequest['user']>, meetingId: string): boolean {
  if (hasAnyRole(user, ['super_admin'])) return true;
  const meeting = db
    .prepare('SELECT organizerId, departmentId FROM meetings WHERE id = ?')
    .get(meetingId) as { organizerId: string; departmentId: string } | undefined;
  if (!meeting) return false;
  if (meeting.organizerId === user.id) return true;
  if (hasAnyRole(user, ['dept_head']) && meeting.departmentId === user.departmentId) return true;
  const part = db
    .prepare('SELECT id FROM meeting_participants WHERE meetingId = ? AND userId = ?')
    .get(meetingId, user.id);
  return Boolean(part);
}

function canManageMeeting(user: NonNullable<AuthenticatedRequest['user']>, meetingId: string): boolean {
  if (hasAnyRole(user, ['super_admin'])) return true;
  const meeting = db
    .prepare('SELECT organizerId, departmentId FROM meetings WHERE id = ?')
    .get(meetingId) as { organizerId: string; departmentId: string } | undefined;
  if (!meeting) return false;
  if (meeting.organizerId === user.id) return true;
  if (hasAnyRole(user, ['dept_head']) && meeting.departmentId === user.departmentId) return true;
  return false;
}

// ---------- AUTH ROUTES ----------

app.get('/api/auth/sandbox-profiles', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.rolesJson, u.designation, u.avatarUrl, d.name as departmentName
       FROM users u
       LEFT JOIN departments d ON u.departmentId = d.id
       WHERE u.isActive = 1 AND u.passwordHash IS NULL
       ORDER BY u.createdAt ASC
       LIMIT 6`
    )
    .all() as Array<{
    id: string;
    name: string;
    email: string;
    rolesJson: string;
    designation: string;
    avatarUrl: string | null;
    departmentName: string | null;
  }>;

  res.json({
    profiles: rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      roles: JSON.parse(r.rolesJson) as Role[],
      designation: r.designation,
      avatarUrl: r.avatarUrl,
      departmentName: r.departmentName,
    })),
  });
});

app.post('/api/auth/demo-login', (req, res) => {
  const schema = z.object({ userId: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user selection' });
    return;
  }

  const row = db
    .prepare('SELECT id, passwordHash, isActive FROM users WHERE id = ?')
    .get(parsed.data.userId) as { id: string; passwordHash: string | null; isActive: number } | undefined;

  if (!row || row.isActive !== 1 || row.passwordHash !== null) {
    res.status(403).json({ error: 'Demo access unavailable for password-protected accounts' });
    return;
  }

  const user = getUserById(row.id);
  if (!user) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  const token = signSessionToken(user.id);
  logActivity(user.id, 'auth.demo_login', 'user', user.id);
  res.json({ token, user });
});

app.post('/api/auth/login', (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    password: z.string().min(6),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and password (min 6 characters) required' });
    return;
  }

  const row = db
    .prepare('SELECT id, passwordHash, passwordSalt, isActive FROM users WHERE lower(email) = lower(?)')
    .get(parsed.data.email.trim()) as
    | { id: string; passwordHash: string | null; passwordSalt: string | null; isActive: number }
    | undefined;

  if (!row || row.isActive !== 1 || !row.passwordHash || !row.passwordSalt) {
    res.status(401).json({ error: 'Invalid credentials or account has not set a password yet' });
    return;
  }

  if (!verifyPassword(parsed.data.password, row.passwordHash, row.passwordSalt)) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  const user = getUserById(row.id);
  if (!user) {
    res.status(401).json({ error: 'Account not found' });
    return;
  }

  const token = signSessionToken(user.id);
  logActivity(user.id, 'auth.login', 'user', user.id);
  res.json({ token, user });
});

app.post('/api/auth/register', (req, res) => {
  const schema = z.object({
    name: z.string().min(2).max(80),
    email: z.string().email(),
    password: z.string().min(8).max(128),
    departmentId: z.string().min(1),
    designation: z.string().min(2).max(80),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid registration details (password must be 8+ chars)' });
    return;
  }

  const existing = db
    .prepare('SELECT id FROM users WHERE lower(email) = lower(?)')
    .get(parsed.data.email.trim());
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }

  const dept = db
    .prepare('SELECT id, facultyId FROM departments WHERE id = ?')
    .get(parsed.data.departmentId) as { id: string; facultyId: string } | undefined;
  if (!dept) {
    res.status(400).json({ error: 'Invalid department selected' });
    return;
  }

  const { hash, salt } = hashPassword(parsed.data.password);
  const newId = `usr-${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO users (id, name, email, passwordHash, passwordSalt, rolesJson, facultyId, departmentId, designation, avatarUrl, isActive, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?)`
  ).run(
    newId,
    parsed.data.name.trim(),
    parsed.data.email.trim().toLowerCase(),
    hash,
    salt,
    JSON.stringify(['teacher']),
    dept.facultyId,
    dept.id,
    parsed.data.designation.trim(),
    now
  );

  const user = getUserById(newId)!;
  const token = signSessionToken(user.id);
  logActivity(user.id, 'auth.register', 'user', user.id);
  res.status(201).json({ token, user });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

app.post('/api/auth/set-password', requireAuth, (req: AuthenticatedRequest, res) => {
  const schema = z.object({ password: z.string().min(8).max(128) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Password must be at least 8 characters' });
    return;
  }
  const { hash, salt } = hashPassword(parsed.data.password);
  db.prepare('UPDATE users SET passwordHash = ?, passwordSalt = ? WHERE id = ?').run(
    hash,
    salt,
    req.user!.id
  );
  logActivity(req.user!.id, 'auth.password_updated', 'user', req.user!.id);
  res.json({ ok: true, user: getUserById(req.user!.id) });
});

// ---------- ORGANIZATION & USERS ----------

app.get('/api/org/faculties', (_req, res) => {
  const faculties = db.prepare('SELECT * FROM faculties ORDER BY name ASC').all();
  res.json({ faculties });
});

app.post('/api/org/faculties', requireAuth, requireRoles('super_admin'), (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    name: z.string().min(2).max(100),
    code: z.string().min(2).max(12),
    deanName: z.string().min(2).max(80),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid faculty payload' });
    return;
  }
  const id = `fac-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  try {
    db.prepare('INSERT INTO faculties (id, name, code, deanName, createdAt) VALUES (?, ?, ?, ?, ?)').run(
      id,
      parsed.data.name.trim(),
      parsed.data.code.trim().toUpperCase(),
      parsed.data.deanName.trim(),
      now
    );
  } catch {
    res.status(409).json({ error: 'Faculty code already exists' });
    return;
  }
  logActivity(req.user!.id, 'faculty.created', 'faculty', id, { name: parsed.data.name });
  res.status(201).json({ faculty: db.prepare('SELECT * FROM faculties WHERE id = ?').get(id) });
});

app.get('/api/org/departments', (_req, res) => {
  const departments = db
    .prepare(
      `SELECT d.*, f.name as facultyName, u.name as headName
       FROM departments d
       LEFT JOIN faculties f ON d.facultyId = f.id
       LEFT JOIN users u ON d.headUserId = u.id
       ORDER BY d.name ASC`
    )
    .all();
  res.json({ departments });
});

app.post('/api/org/departments', requireAuth, requireRoles('super_admin'), (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    facultyId: z.string().min(1),
    name: z.string().min(2).max(100),
    code: z.string().min(2).max(12),
    headUserId: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid department payload' });
    return;
  }
  const id = `dept-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  try {
    db.prepare(
      'INSERT INTO departments (id, facultyId, name, code, headUserId, createdAt) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      id,
      parsed.data.facultyId,
      parsed.data.name.trim(),
      parsed.data.code.trim().toUpperCase(),
      parsed.data.headUserId ?? null,
      now
    );
  } catch {
    res.status(409).json({ error: 'Department code already exists or faculty invalid' });
    return;
  }
  logActivity(req.user!.id, 'department.created', 'department', id, { name: parsed.data.name });
  res.status(201).json({
    department: db
      .prepare(
        `SELECT d.*, f.name as facultyName, u.name as headName
         FROM departments d
         LEFT JOIN faculties f ON d.facultyId = f.id
         LEFT JOIN users u ON d.headUserId = u.id
         WHERE d.id = ?`
      )
      .get(id),
  });
});

app.get('/api/users', requireAuth, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT u.*, f.name as facultyName, d.name as departmentName
       FROM users u
       LEFT JOIN faculties f ON u.facultyId = f.id
       LEFT JOIN departments d ON u.departmentId = d.id
       ORDER BY u.name ASC`
    )
    .all() as Parameters<typeof mapUserRow>[0][];
  res.json({ users: rows.map(mapUserRow) });
});

app.post('/api/users', requireAuth, requireRoles('super_admin'), (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    name: z.string().min(2).max(80),
    email: z.string().email(),
    password: z.string().min(8).max(128).optional(),
    roles: z.array(z.enum(['super_admin', 'dept_head', 'organizer', 'teacher'])).min(1),
    departmentId: z.string().min(1),
    designation: z.string().min(2).max(80),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user details' });
    return;
  }
  const dept = db
    .prepare('SELECT id, facultyId FROM departments WHERE id = ?')
    .get(parsed.data.departmentId) as { id: string; facultyId: string } | undefined;
  if (!dept) {
    res.status(400).json({ error: 'Department not found' });
    return;
  }

  const id = `usr-${crypto.randomUUID().slice(0, 8)}`;
  const creds = parsed.data.password ? hashPassword(parsed.data.password) : null;
  try {
    db.prepare(
      `INSERT INTO users (id, name, email, passwordHash, passwordSalt, rolesJson, facultyId, departmentId, designation, avatarUrl, isActive, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?)`
    ).run(
      id,
      parsed.data.name.trim(),
      parsed.data.email.trim().toLowerCase(),
      creds ? creds.hash : null,
      creds ? creds.salt : null,
      JSON.stringify(parsed.data.roles),
      dept.facultyId,
      dept.id,
      parsed.data.designation.trim(),
      new Date().toISOString()
    );
  } catch {
    res.status(409).json({ error: 'Email already exists' });
    return;
  }

  logActivity(req.user!.id, 'user.created', 'user', id, { roles: parsed.data.roles });
  res.status(201).json({ user: getUserById(id) });
});

app.patch('/api/users/:id', requireAuth, requireRoles('super_admin'), (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    roles: z.array(z.enum(['super_admin', 'dept_head', 'organizer', 'teacher'])).min(1).optional(),
    departmentId: z.string().min(1).optional(),
    designation: z.string().min(2).max(80).optional(),
    isActive: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user update payload' });
    return;
  }

  const target = getUserById(req.params.id);
  if (!target) {
    res.status(404).json({ error: 'User not found' });
    return;
  }

  let facultyId = target.facultyId;
  let departmentId = target.departmentId;
  if (parsed.data.departmentId) {
    const dept = db
      .prepare('SELECT id, facultyId FROM departments WHERE id = ?')
      .get(parsed.data.departmentId) as { id: string; facultyId: string } | undefined;
    if (!dept) {
      res.status(400).json({ error: 'Invalid departmentId' });
      return;
    }
    facultyId = dept.facultyId;
    departmentId = dept.id;
  }

  db.prepare(
    `UPDATE users SET rolesJson = ?, facultyId = ?, departmentId = ?, designation = ?, isActive = ? WHERE id = ?`
  ).run(
    JSON.stringify(parsed.data.roles ?? target.roles),
    facultyId,
    departmentId,
    parsed.data.designation ?? target.designation,
    parsed.data.isActive !== undefined ? (parsed.data.isActive ? 1 : 0) : target.isActive ? 1 : 0,
    target.id
  );

  logActivity(req.user!.id, 'user.updated', 'user', target.id, parsed.data);
  res.json({ user: getUserById(target.id) });
});

app.get('/api/activity-logs', requireAuth, requireRoles('super_admin', 'dept_head'), (req: AuthenticatedRequest, res) => {
  const logs = db
    .prepare(
      `SELECT l.*, u.name as actorName
       FROM activity_logs l
       JOIN users u ON l.actorUserId = u.id
       ORDER BY l.createdAt DESC
       LIMIT 60`
    )
    .all();
  res.json({ logs });
});

// ---------- TEACHER AVAILABILITY ----------

app.get('/api/availability', requireAuth, (req: AuthenticatedRequest, res) => {
  const requestedUserId = typeof req.query.userId === 'string' ? req.query.userId : req.user!.id;
  if (
    requestedUserId !== req.user!.id &&
    !hasAnyRole(req.user!, ['super_admin', 'dept_head', 'organizer'])
  ) {
    res.status(403).json({ error: 'Cannot view another faculty member availability' });
    return;
  }

  const slots = db
    .prepare(
      `SELECT ta.*, u.name as userName
       FROM teacher_availability ta
       JOIN users u ON ta.userId = u.id
       WHERE ta.userId = ?
       ORDER BY ta.specificDate IS NOT NULL ASC, ta.dayOfWeek ASC, ta.specificDate ASC, ta.startTime ASC`
    )
    .all(requestedUserId);
  res.json({ slots });
});

app.post('/api/availability', requireAuth, (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    dayOfWeek: z.number().int().min(0).max(6).nullable(),
    specificDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    startTime: z.string().regex(/^\d{2}:\d{2}$/),
    endTime: z.string().regex(/^\d{2}:\d{2}$/),
    slotType: z.enum(['available', 'blocked']),
    note: z.string().max(120).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid availability slot parameters' });
    return;
  }
  if (parsed.data.startTime >= parsed.data.endTime) {
    res.status(400).json({ error: 'End time must be after start time' });
    return;
  }
  if (parsed.data.dayOfWeek === null && parsed.data.specificDate === null) {
    res.status(400).json({ error: 'Specify either day of week or specific date' });
    return;
  }

  const id = `av-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO teacher_availability (id, userId, dayOfWeek, startTime, endTime, slotType, specificDate, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.user!.id,
    parsed.data.dayOfWeek,
    parsed.data.startTime,
    parsed.data.endTime,
    parsed.data.slotType,
    parsed.data.specificDate,
    parsed.data.note ?? ''
  );

  res.status(201).json({
    slot: db.prepare('SELECT * FROM teacher_availability WHERE id = ?').get(id),
  });
});

app.delete('/api/availability/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const slot = db
    .prepare('SELECT id, userId FROM teacher_availability WHERE id = ?')
    .get(req.params.id) as { id: string; userId: string } | undefined;
  if (!slot) {
    res.status(404).json({ error: 'Slot not found' });
    return;
  }
  if (slot.userId !== req.user!.id && !hasAnyRole(req.user!, ['super_admin'])) {
    res.status(403).json({ error: 'Cannot delete another user availability slot' });
    return;
  }
  db.prepare('DELETE FROM teacher_availability WHERE id = ?').run(slot.id);
  res.json({ ok: true });
});

// ---------- SMART SCHEDULING ----------

app.post(
  '/api/scheduling/recommend',
  requireAuth,
  requireRoles('super_admin', 'dept_head', 'organizer'),
  (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      durationMinutes: z.number().int().min(15).max(240),
      requiredUserIds: z.array(z.string()),
      optionalUserIds: z.array(z.string()),
      minQuorum: z.number().int().min(1).max(100),
      workingHoursStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
      workingHoursEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid scheduling query' });
      return;
    }

    const recommendations = computeRecommendedSlots(parsed.data);
    res.json({ recommendations });
  }
);

// ---------- MEETINGS ----------

app.get('/api/meetings', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const isSuper = hasAnyRole(user, ['super_admin']);
  const isDeptHead = hasAnyRole(user, ['dept_head']);

  const rows = db
    .prepare(
      `SELECT m.*, d.name as departmentName, u.name as organizerName,
        (SELECT COUNT(*) FROM meeting_participants mp WHERE mp.meetingId = m.id) as participantCount,
        (SELECT COUNT(*) FROM meeting_participants mp WHERE mp.meetingId = m.id AND mp.rsvpStatus = 'accepted') as acceptedCount,
        (SELECT mp.rsvpStatus FROM meeting_participants mp WHERE mp.meetingId = m.id AND mp.userId = ?) as myRsvpStatus
       FROM meetings m
       LEFT JOIN departments d ON m.departmentId = d.id
       LEFT JOIN users u ON m.organizerId = u.id
       ORDER BY
         CASE m.roomStatus WHEN 'open' THEN 0 WHEN 'scheduled' THEN 1 WHEN 'ended' THEN 2 ELSE 3 END,
         m.scheduledStartTime ASC`
    )
    .all(user.id) as Array<Record<string, unknown>>;

  const accessible = rows.filter((row) => {
    if (isSuper) return true;
    if (row.organizerId === user.id) return true;
    if (isDeptHead && row.departmentId === user.departmentId) return true;
    return row.myRsvpStatus !== null;
  });

  const meetings: Meeting[] = accessible.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    description: String(r.description),
    meetingType: r.meetingType as Meeting['meetingType'],
    meetingRoomId: String(r.meetingRoomId),
    roomStatus: r.roomStatus as Meeting['roomStatus'],
    scheduledStartTime: String(r.scheduledStartTime),
    scheduledEndTime: String(r.scheduledEndTime),
    actualStartTime: r.actualStartTime ? String(r.actualStartTime) : null,
    actualEndTime: r.actualEndTime ? String(r.actualEndTime) : null,
    location: String(r.location),
    recurrenceRule: r.recurrenceRule as Meeting['recurrenceRule'],
    recurrenceSeriesId: r.recurrenceSeriesId ? String(r.recurrenceSeriesId) : null,
    recurrenceExceptionDate: r.recurrenceExceptionDate ? String(r.recurrenceExceptionDate) : null,
    waitingRoomEnabled: r.waitingRoomEnabled === 1,
    minQuorum: Number(r.minQuorum),
    allowParticipantScreenShare: r.allowParticipantScreenShare === 1,
    attendanceMinPercent: Number(r.attendanceMinPercent),
    attendanceLateMinutes: Number(r.attendanceLateMinutes),
    departmentId: String(r.departmentId),
    departmentName: r.departmentName ? String(r.departmentName) : undefined,
    organizerId: String(r.organizerId),
    organizerName: r.organizerName ? String(r.organizerName) : undefined,
    approvalStatus: r.approvalStatus as Meeting['approvalStatus'],
    createdAt: String(r.createdAt),
    participantCount: Number(r.participantCount ?? 0),
    acceptedCount: Number(r.acceptedCount ?? 0),
    myRsvpStatus: (r.myRsvpStatus as Meeting['myRsvpStatus']) ?? null,
  }));

  res.json({ meetings });
});

app.post(
  '/api/meetings',
  requireAuth,
  requireRoles('super_admin', 'dept_head', 'organizer'),
  (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      title: z.string().min(3).max(160),
      description: z.string().max(1500).optional(),
      meetingType: z.enum(['online', 'physical', 'hybrid']),
      scheduledStartTime: z.string().datetime(),
      scheduledEndTime: z.string().datetime(),
      location: z.string().max(200).optional(),
      recurrenceRule: z.enum(['none', 'weekly', 'biweekly', 'monthly']).default('none'),
      recurrenceOccurrences: z.number().int().min(1).max(8).default(1),
      waitingRoomEnabled: z.boolean().default(true),
      minQuorum: z.number().int().min(1).max(100).default(2),
      allowParticipantScreenShare: z.boolean().default(true),
      attendanceMinPercent: z.number().int().min(10).max(100).default(60),
      attendanceLateMinutes: z.number().int().min(1).max(60).default(10),
      departmentId: z.string().min(1),
      requiredUserIds: z.array(z.string()),
      optionalUserIds: z.array(z.string()).default([]),
      initialAgendaTitles: z.array(z.string()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid meeting creation payload' });
      return;
    }

    const startMs = Date.parse(parsed.data.scheduledStartTime);
    const endMs = Date.parse(parsed.data.scheduledEndTime);
    if (endMs <= startMs) {
      res.status(400).json({ error: 'Scheduled end time must be after start time' });
      return;
    }

    const user = req.user!;
    const approvalStatus = hasAnyRole(user, ['super_admin', 'dept_head']) ? 'approved' : 'pending';
    const occurrences = parsed.data.recurrenceRule === 'none' ? 1 : parsed.data.recurrenceOccurrences;
    const seriesId = occurrences > 1 ? `series-${crypto.randomUUID().slice(0, 8)}` : null;

    const createdIds: string[] = [];
    const nowIso = new Date().toISOString();

    const insertMtg = db.prepare(
      `INSERT INTO meetings (
        id, title, description, meetingType, meetingRoomId, roomStatus,
        scheduledStartTime, scheduledEndTime, actualStartTime, actualEndTime,
        location, recurrenceRule, recurrenceSeriesId, recurrenceExceptionDate,
        waitingRoomEnabled, minQuorum, allowParticipantScreenShare,
        attendanceMinPercent, attendanceLateMinutes, departmentId, organizerId,
        approvalStatus, createdAt
      ) VALUES (?, ?, ?, ?, ?, 'scheduled', ?, ?, NULL, NULL, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const insertPart = db.prepare(
      `INSERT OR IGNORE INTO meeting_participants (id, meetingId, userId, requiredFlag, rsvpStatus, rsvpNote, respondedAt)
       VALUES (?, ?, ?, ?, ?, '', ?)`
    );

    const insertAgenda = db.prepare(
      `INSERT INTO meeting_agendas (id, meetingId, sortOrder, title, description, presenterUserId, durationMinutes, status)
       VALUES (?, ?, ?, ?, '', ?, 15, 'pending')`
    );

    const insertNotif = db.prepare(
      `INSERT INTO notifications (id, userId, type, title, message, relatedMeetingId, isRead, createdAt)
       VALUES (?, ?, 'invitation', ?, ?, ?, 0, ?)`
    );

    const notifyTargets = new Set<string>();

    for (let i = 0; i < occurrences; i++) {
      const occStart = new Date(startMs);
      const occEnd = new Date(endMs);
      if (i > 0) {
        if (parsed.data.recurrenceRule === 'weekly') {
          occStart.setUTCDate(occStart.getUTCDate() + 7 * i);
          occEnd.setUTCDate(occEnd.getUTCDate() + 7 * i);
        } else if (parsed.data.recurrenceRule === 'biweekly') {
          occStart.setUTCDate(occStart.getUTCDate() + 14 * i);
          occEnd.setUTCDate(occEnd.getUTCDate() + 14 * i);
        } else if (parsed.data.recurrenceRule === 'monthly') {
          occStart.setUTCMonth(occStart.getUTCMonth() + i);
          occEnd.setUTCMonth(occEnd.getUTCMonth() + i);
        }
      }

      const mtgId = `mtg-${crypto.randomUUID().slice(0, 8)}`;
      const roomId = `utmms-${crypto.randomBytes(4).toString('hex')}`;
      const occTitle = occurrences > 1 ? `${parsed.data.title.trim()} (Session ${i + 1})` : parsed.data.title.trim();

      insertMtg.run(
        mtgId,
        occTitle,
        parsed.data.description ?? '',
        parsed.data.meetingType,
        roomId,
        occStart.toISOString(),
        occEnd.toISOString(),
        parsed.data.location?.trim() || (parsed.data.meetingType === 'online' ? 'Online WebRTC Room' : 'University Hall'),
        parsed.data.recurrenceRule,
        seriesId,
        parsed.data.waitingRoomEnabled ? 1 : 0,
        parsed.data.minQuorum,
        parsed.data.allowParticipantScreenShare ? 1 : 0,
        parsed.data.attendanceMinPercent,
        parsed.data.attendanceLateMinutes,
        parsed.data.departmentId,
        user.id,
        approvalStatus,
        nowIso
      );

      // Always ensure organizer is accepted participant
      insertPart.run(`mp-${crypto.randomUUID().slice(0, 8)}`, mtgId, user.id, 1, 'accepted', nowIso);

      for (const uid of parsed.data.requiredUserIds) {
        if (uid === user.id) continue;
        insertPart.run(`mp-${crypto.randomUUID().slice(0, 8)}`, mtgId, uid, 1, 'pending', null);
        if (i === 0) {
          insertNotif.run(
            `notif-${crypto.randomUUID().slice(0, 8)}`,
            uid,
            `Invitation: ${parsed.data.title.trim()}`,
            `${user.name} invited you as a required participant.`,
            mtgId,
            nowIso
          );
          notifyTargets.add(uid);
        }
      }

      for (const uid of parsed.data.optionalUserIds) {
        if (uid === user.id || parsed.data.requiredUserIds.includes(uid)) continue;
        insertPart.run(`mp-${crypto.randomUUID().slice(0, 8)}`, mtgId, uid, 0, 'pending', null);
        if (i === 0) {
          insertNotif.run(
            `notif-${crypto.randomUUID().slice(0, 8)}`,
            uid,
            `Optional Invitation: ${parsed.data.title.trim()}`,
            `${user.name} invited you as an optional participant.`,
            mtgId,
            nowIso
          );
          notifyTargets.add(uid);
        }
      }

      if (parsed.data.initialAgendaTitles && parsed.data.initialAgendaTitles.length > 0) {
        parsed.data.initialAgendaTitles.forEach((agTitle, idx) => {
          if (!agTitle.trim()) return;
          insertAgenda.run(
            `ag-${crypto.randomUUID().slice(0, 8)}`,
            mtgId,
            idx + 1,
            agTitle.trim(),
            user.id
          );
        });
      }

      createdIds.push(mtgId);
    }

    logActivity(user.id, 'meeting.created', 'meeting', createdIds[0], {
      title: parsed.data.title,
      occurrences,
    });

    if (notifyTargets.size > 0) {
      broadcastAppEvent(Array.from(notifyTargets), {
        type: 'notifications:new',
        meetingId: createdIds[0],
      });
    }

    res.status(201).json({ meetingId: createdIds[0], createdCount: createdIds.length });
  }
);

app.get('/api/meetings/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const meetingId = req.params.id;
  if (!canAccessMeeting(req.user!, meetingId)) {
    res.status(403).json({ error: 'You are not authorized to access this meeting' });
    return;
  }

  const row = db
    .prepare(
      `SELECT m.*, d.name as departmentName, u.name as organizerName
       FROM meetings m
       LEFT JOIN departments d ON m.departmentId = d.id
       LEFT JOIN users u ON m.organizerId = u.id
       WHERE m.id = ?`
    )
    .get(meetingId) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: 'Meeting not found' });
    return;
  }

  const participants = db
    .prepare(
      `SELECT mp.*, u.name as userName, u.email as userEmail, u.designation as userDesignation,
              u.avatarUrl as userAvatarUrl, d.name as departmentName
       FROM meeting_participants mp
       JOIN users u ON mp.userId = u.id
       LEFT JOIN departments d ON u.departmentId = d.id
       WHERE mp.meetingId = ?
       ORDER BY mp.requiredFlag DESC, u.name ASC`
    )
    .all(meetingId) as Array<Record<string, unknown>>;

  const agendas = db
    .prepare(
      `SELECT ma.*, u.name as presenterName
       FROM meeting_agendas ma
       LEFT JOIN users u ON ma.presenterUserId = u.id
       WHERE ma.meetingId = ?
       ORDER BY ma.sortOrder ASC`
    )
    .all(meetingId);

  const attendance = db
    .prepare(
      `SELECT a.*, u.name as userName, u.designation as userDesignation, cu.name as confirmedByName
       FROM attendance a
       JOIN users u ON a.userId = u.id
       LEFT JOIN users cu ON a.confirmedBy = cu.id
       WHERE a.meetingId = ?
       ORDER BY u.name ASC`
    )
    .all(meetingId);

  const sessions = db
    .prepare(
      `SELECT ms.*, u.name as userName
       FROM meeting_sessions ms
       JOIN users u ON ms.userId = u.id
       WHERE ms.meetingId = ?
       ORDER BY ms.joinedAt DESC`
    )
    .all(meetingId);

  const minutes = db
    .prepare(
      `SELECT mm.*, au.name as authorName, ap.name as approvedByName
       FROM meeting_minutes mm
       JOIN users au ON mm.authorId = au.id
       LEFT JOIN users ap ON mm.approvedBy = ap.id
       WHERE mm.meetingId = ?`
    )
    .get(meetingId);

  const documents = db
    .prepare(
      `SELECT md.id, md.meetingId, md.title, md.fileName, md.fileType, md.fileSizeBytes, md.uploadedBy, md.createdAt,
              u.name as uploadedByName
       FROM meeting_documents md
       JOIN users u ON md.uploadedBy = u.id
       WHERE md.meetingId = ?
       ORDER BY md.createdAt DESC`
    )
    .all(meetingId);

  const decisions = db
    .prepare(
      `SELECT md.*, u.name as ownerName
       FROM meeting_decisions md
       JOIN users u ON md.ownerUserId = u.id
       WHERE md.meetingId = ?
       ORDER BY md.decidedAt DESC`
    )
    .all(meetingId);

  const actionItems = db
    .prepare(
      `SELECT ai.*, u.name as assigneeName
       FROM action_items ai
       JOIN users u ON ai.assigneeUserId = u.id
       WHERE ai.meetingId = ?
       ORDER BY ai.dueDate ASC`
    )
    .all(meetingId);

  const detail: MeetingDetail = {
    id: String(row.id),
    title: String(row.title),
    description: String(row.description),
    meetingType: row.meetingType as Meeting['meetingType'],
    meetingRoomId: String(row.meetingRoomId),
    roomStatus: row.roomStatus as Meeting['roomStatus'],
    scheduledStartTime: String(row.scheduledStartTime),
    scheduledEndTime: String(row.scheduledEndTime),
    actualStartTime: row.actualStartTime ? String(row.actualStartTime) : null,
    actualEndTime: row.actualEndTime ? String(row.actualEndTime) : null,
    location: String(row.location),
    recurrenceRule: row.recurrenceRule as Meeting['recurrenceRule'],
    recurrenceSeriesId: row.recurrenceSeriesId ? String(row.recurrenceSeriesId) : null,
    recurrenceExceptionDate: row.recurrenceExceptionDate ? String(row.recurrenceExceptionDate) : null,
    waitingRoomEnabled: row.waitingRoomEnabled === 1,
    minQuorum: Number(row.minQuorum),
    allowParticipantScreenShare: row.allowParticipantScreenShare === 1,
    attendanceMinPercent: Number(row.attendanceMinPercent),
    attendanceLateMinutes: Number(row.attendanceLateMinutes),
    departmentId: String(row.departmentId),
    departmentName: row.departmentName ? String(row.departmentName) : undefined,
    organizerId: String(row.organizerId),
    organizerName: row.organizerName ? String(row.organizerName) : undefined,
    approvalStatus: row.approvalStatus as Meeting['approvalStatus'],
    createdAt: String(row.createdAt),
    participants: participants.map((p) => ({
      id: String(p.id),
      meetingId: String(p.meetingId),
      userId: String(p.userId),
      userName: String(p.userName),
      userEmail: String(p.userEmail),
      userDesignation: String(p.userDesignation),
      userAvatarUrl: p.userAvatarUrl ? String(p.userAvatarUrl) : null,
      departmentName: p.departmentName ? String(p.departmentName) : null,
      requiredFlag: p.requiredFlag === 1,
      rsvpStatus: p.rsvpStatus as MeetingDetail['participants'][number]['rsvpStatus'],
      rsvpNote: String(p.rsvpNote ?? ''),
      respondedAt: p.respondedAt ? String(p.respondedAt) : null,
    })),
    agendas: agendas as MeetingDetail['agendas'],
    attendance: attendance as MeetingDetail['attendance'],
    sessions: (sessions as Array<Record<string, unknown>>).map((s) => ({
      id: String(s.id),
      meetingId: String(s.meetingId),
      userId: String(s.userId),
      userName: String(s.userName),
      joinedAt: String(s.joinedAt),
      leftAt: s.leftAt ? String(s.leftAt) : null,
      connectionStatus: s.connectionStatus as MeetingDetail['sessions'][number]['connectionStatus'],
      audioEnabled: s.audioEnabled === 1,
      videoEnabled: s.videoEnabled === 1,
      screenSharingStatus: s.screenSharingStatus === 1,
    })),
    minutes: (minutes as MeetingDetail['minutes']) ?? null,
    documents: documents as MeetingDetail['documents'],
    decisions: decisions as MeetingDetail['decisions'],
    actionItems: actionItems as MeetingDetail['actionItems'],
  };

  res.json({ meeting: detail });
});

app.patch('/api/meetings/:id/status', requireAuth, (req: AuthenticatedRequest, res) => {
  const schema = z.object({ roomStatus: z.enum(['scheduled', 'open', 'ended', 'archived']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid meeting status' });
    return;
  }

  const meetingId = req.params.id;
  if (!canManageMeeting(req.user!, meetingId)) {
    res.status(403).json({ error: 'Only the organizer, department head, or admin can change meeting status' });
    return;
  }

  const existing = db
    .prepare('SELECT id, title, meetingRoomId, actualStartTime FROM meetings WHERE id = ?')
    .get(meetingId) as
    | { id: string; title: string; meetingRoomId: string; actualStartTime: string | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Meeting not found' });
    return;
  }

  const nowIso = new Date().toISOString();
  if (parsed.data.roomStatus === 'open') {
    db.prepare(
      `UPDATE meetings SET roomStatus = 'open', actualStartTime = COALESCE(actualStartTime, ?) WHERE id = ?`
    ).run(nowIso, meetingId);

    const participantRows = db
      .prepare('SELECT userId FROM meeting_participants WHERE meetingId = ?')
      .all(meetingId) as { userId: string }[];
    const insertNotif = db.prepare(
      `INSERT INTO notifications (id, userId, type, title, message, relatedMeetingId, isRead, createdAt)
       VALUES (?, ?, 'meeting_live', ?, ?, ?, 0, ?)`
    );
    const notifyIds: string[] = [];
    for (const p of participantRows) {
      if (p.userId === req.user!.id) continue;
      insertNotif.run(
        `notif-${crypto.randomUUID().slice(0, 8)}`,
        p.userId,
        `Room Open: ${existing.title}`,
        `${req.user!.name} started the meeting room. Join when ready.`,
        meetingId,
        nowIso
      );
      notifyIds.push(p.userId);
    }
    if (notifyIds.length > 0) {
      broadcastAppEvent(notifyIds, { type: 'notifications:new', meetingId });
    }
  } else if (parsed.data.roomStatus === 'ended') {
    db.prepare(`UPDATE meetings SET roomStatus = 'ended', actualEndTime = ? WHERE id = ?`).run(
      nowIso,
      meetingId
    );
    forceCloseRoom(meetingId, existing.meetingRoomId);
  } else {
    db.prepare('UPDATE meetings SET roomStatus = ? WHERE id = ?').run(
      parsed.data.roomStatus,
      meetingId
    );
  }

  logActivity(req.user!.id, `meeting.${parsed.data.roomStatus}`, 'meeting', meetingId);
  broadcastAppEvent('all', {
    type: 'meeting:status_changed',
    meetingId,
    roomStatus: parsed.data.roomStatus,
  });

  res.json({ ok: true, roomStatus: parsed.data.roomStatus });
});

app.patch(
  '/api/meetings/:id/approve',
  requireAuth,
  requireRoles('super_admin', 'dept_head'),
  (req: AuthenticatedRequest, res) => {
    const meetingId = req.params.id;
    const meeting = db.prepare('SELECT id, departmentId, organizerId, title FROM meetings WHERE id = ?').get(meetingId) as
      | { id: string; departmentId: string; organizerId: string; title: string }
      | undefined;
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found' });
      return;
    }
    if (!hasAnyRole(req.user!, ['super_admin']) && meeting.departmentId !== req.user!.departmentId) {
      res.status(403).json({ error: 'Can only approve meetings in your own department' });
      return;
    }

    db.prepare("UPDATE meetings SET approvalStatus = 'approved' WHERE id = ?").run(meetingId);
    logActivity(req.user!.id, 'meeting.approved', 'meeting', meetingId);
    db.prepare(
      `INSERT INTO notifications (id, userId, type, title, message, relatedMeetingId, isRead, createdAt)
       VALUES (?, ?, 'approval_granted', ?, ?, ?, 0, ?)`
    ).run(
      `notif-${crypto.randomUUID().slice(0, 8)}`,
      meeting.organizerId,
      `Schedule Approved: ${meeting.title}`,
      `${req.user!.name} approved the meeting schedule.`,
      meetingId,
      new Date().toISOString()
    );
    broadcastAppEvent([meeting.organizerId], { type: 'notifications:new', meetingId });
    res.json({ ok: true });
  }
);

app.post('/api/meetings/:id/rsvp', requireAuth, (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    rsvpStatus: z.enum(['accepted', 'declined', 'tentative']),
    rsvpNote: z.string().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid RSVP status' });
    return;
  }

  const part = db
    .prepare('SELECT id FROM meeting_participants WHERE meetingId = ? AND userId = ?')
    .get(req.params.id, req.user!.id) as { id: string } | undefined;
  if (!part) {
    res.status(404).json({ error: 'You are not listed as an invitee for this meeting' });
    return;
  }

  db.prepare(
    `UPDATE meeting_participants SET rsvpStatus = ?, rsvpNote = ?, respondedAt = ? WHERE id = ?`
  ).run(parsed.data.rsvpStatus, parsed.data.rsvpNote ?? '', new Date().toISOString(), part.id);

  logActivity(req.user!.id, 'meeting.rsvp', 'meeting', req.params.id, {
    rsvpStatus: parsed.data.rsvpStatus,
  });
  res.json({ ok: true });
});

app.post('/api/meetings/:id/token', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  if (!checkTokenRateLimit(user.id)) {
    res.status(429).json({ error: 'Too many room token requests; please wait a moment' });
    return;
  }

  const meetingId = req.params.id;
  if (!canAccessMeeting(user, meetingId)) {
    res.status(403).json({ error: 'You are not authorized to join this meeting room' });
    return;
  }

  const meeting = db.prepare('SELECT * FROM meetings WHERE id = ?').get(meetingId) as
    | {
        id: string;
        title: string;
        meetingType: 'online' | 'physical' | 'hybrid';
        meetingRoomId: string;
        roomStatus: string;
        organizerId: string;
        departmentId: string;
        waitingRoomEnabled: number;
        allowParticipantScreenShare: number;
        scheduledStartTime: string;
        scheduledEndTime: string;
        actualStartTime: string | null;
      }
    | undefined;

  if (!meeting) {
    res.status(404).json({ error: 'Meeting not found' });
    return;
  }

  if (meeting.meetingType === 'physical') {
    res.status(400).json({ error: 'Physical-only meetings do not have an online WebRTC room' });
    return;
  }

  if (meeting.roomStatus !== 'open') {
    res.status(409).json({ error: 'Meeting room is not currently open. Organizer must start the meeting first.' });
    return;
  }

  const isHost =
    meeting.organizerId === user.id ||
    hasAnyRole(user, ['super_admin']) ||
    (hasAnyRole(user, ['dept_head']) && meeting.departmentId === user.departmentId);

  const roomToken = signRoomToken({
    sub: user.id,
    meetingId: meeting.id,
    roomId: meeting.meetingRoomId,
    name: user.name,
    isHost,
    waitingRoomEnabled: meeting.waitingRoomEnabled === 1,
  });

  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  if (process.env.TURN_SERVER_URL) {
    iceServers.push({
      urls: process.env.TURN_SERVER_URL,
      username: process.env.TURN_USERNAME || undefined,
      credential: process.env.TURN_CREDENTIAL || undefined,
    });
  }

  logActivity(user.id, 'meeting.token_issued', 'meeting', meeting.id, { isHost });

  res.json({
    roomToken,
    roomId: meeting.meetingRoomId,
    meetingId: meeting.id,
    meetingTitle: meeting.title,
    meetingType: meeting.meetingType,
    isHost,
    waitingRoomEnabled: meeting.waitingRoomEnabled === 1,
    allowParticipantScreenShare: meeting.allowParticipantScreenShare === 1,
    iceServers,
    scheduledStartTime: meeting.scheduledStartTime,
    scheduledEndTime: meeting.scheduledEndTime,
    actualStartTime: meeting.actualStartTime,
  });
});

// ---------- AGENDAS ----------

app.post('/api/meetings/:id/agendas', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!canManageMeeting(req.user!, req.params.id)) {
    res.status(403).json({ error: 'Only organizer or department head can modify agenda' });
    return;
  }
  const schema = z.object({
    title: z.string().min(2).max(160),
    description: z.string().max(600).optional(),
    presenterUserId: z.string().nullable().optional(),
    durationMinutes: z.number().int().min(5).max(180).default(15),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid agenda item' });
    return;
  }
  const maxOrder = db
    .prepare('SELECT COALESCE(MAX(sortOrder), 0) as m FROM meeting_agendas WHERE meetingId = ?')
    .get(req.params.id) as { m: number };
  const id = `ag-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO meeting_agendas (id, meetingId, sortOrder, title, description, presenterUserId, durationMinutes, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`
  ).run(
    id,
    req.params.id,
    maxOrder.m + 1,
    parsed.data.title.trim(),
    parsed.data.description ?? '',
    parsed.data.presenterUserId ?? null,
    parsed.data.durationMinutes
  );
  res.status(201).json({ ok: true, id });
});

app.patch('/api/agendas/:agendaId', requireAuth, (req: AuthenticatedRequest, res) => {
  const ag = db.prepare('SELECT meetingId FROM meeting_agendas WHERE id = ?').get(req.params.agendaId) as
    | { meetingId: string }
    | undefined;
  if (!ag) {
    res.status(404).json({ error: 'Agenda item not found' });
    return;
  }
  if (!canManageMeeting(req.user!, ag.meetingId)) {
    res.status(403).json({ error: 'Insufficient permission to update agenda item' });
    return;
  }
  const schema = z.object({ status: z.enum(['pending', 'discussed', 'deferred']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid agenda status' });
    return;
  }
  db.prepare('UPDATE meeting_agendas SET status = ? WHERE id = ?').run(
    parsed.data.status,
    req.params.agendaId
  );
  res.json({ ok: true });
});

// ---------- ATTENDANCE ----------

app.post('/api/meetings/:id/attendance/manual', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!canManageMeeting(req.user!, req.params.id)) {
    res.status(403).json({ error: 'Only organizer or department head can record attendance' });
    return;
  }
  const schema = z.object({
    userId: z.string().min(1),
    mode: z.enum(['online', 'physical']),
    finalStatus: z.enum(['present', 'late', 'excused', 'absent']),
    notes: z.string().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid attendance payload' });
    return;
  }

  const nowIso = new Date().toISOString();
  const existing = db
    .prepare('SELECT id FROM attendance WHERE meetingId = ? AND userId = ?')
    .get(req.params.id, parsed.data.userId) as { id: string } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE attendance SET mode = ?, finalStatus = ?, confirmedBy = ?, confirmedAt = ?, notes = ? WHERE id = ?`
    ).run(
      parsed.data.mode,
      parsed.data.finalStatus,
      req.user!.id,
      nowIso,
      parsed.data.notes ?? '',
      existing.id
    );
  } else {
    db.prepare(
      `INSERT INTO attendance (id, meetingId, userId, mode, connectedSeconds, suggestedStatus, finalStatus, confirmedBy, confirmedAt, notes)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
    ).run(
      `att-${crypto.randomUUID().slice(0, 8)}`,
      req.params.id,
      parsed.data.userId,
      parsed.data.mode,
      parsed.data.finalStatus,
      parsed.data.finalStatus,
      req.user!.id,
      nowIso,
      parsed.data.notes ?? ''
    );
  }
  logActivity(req.user!.id, 'attendance.updated', 'meeting', req.params.id, {
    targetUserId: parsed.data.userId,
    finalStatus: parsed.data.finalStatus,
  });
  res.json({ ok: true });
});

app.post('/api/meetings/:id/attendance/finalize', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!canManageMeeting(req.user!, req.params.id)) {
    res.status(403).json({ error: 'Only organizer or department head can finalize attendance' });
    return;
  }
  const nowIso = new Date().toISOString();
  const participants = db
    .prepare('SELECT userId FROM meeting_participants WHERE meetingId = ?')
    .all(req.params.id) as { userId: string }[];

  for (const p of participants) {
    const existing = db
      .prepare('SELECT id, suggestedStatus, finalStatus FROM attendance WHERE meetingId = ? AND userId = ?')
      .get(req.params.id, p.userId) as
      | { id: string; suggestedStatus: string; finalStatus: string | null }
      | undefined;

    if (existing) {
      if (!existing.finalStatus) {
        db.prepare(
          'UPDATE attendance SET finalStatus = ?, confirmedBy = ?, confirmedAt = ? WHERE id = ?'
        ).run(existing.suggestedStatus, req.user!.id, nowIso, existing.id);
      }
    } else {
      db.prepare(
        `INSERT INTO attendance (id, meetingId, userId, mode, connectedSeconds, suggestedStatus, finalStatus, confirmedBy, confirmedAt, notes)
         VALUES (?, ?, ?, 'online', 0, 'absent', 'absent', ?, ?, 'No session or physical check-in recorded')`
      ).run(`att-${crypto.randomUUID().slice(0, 8)}`, req.params.id, p.userId, req.user!.id, nowIso);
    }
  }
  logActivity(req.user!.id, 'attendance.finalized', 'meeting', req.params.id);
  res.json({ ok: true });
});

// ---------- MINUTES & DOCUMENTS ----------

app.put('/api/meetings/:id/minutes', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!canManageMeeting(req.user!, req.params.id)) {
    res.status(403).json({ error: 'Only organizer or department head can edit meeting minutes' });
    return;
  }
  const schema = z.object({
    summary: z.string().min(5).max(4000),
    keyDiscussions: z.string().max(12000),
    status: z.enum(['draft', 'pending_approval']).default('draft'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid meeting minutes payload' });
    return;
  }

  const nowIso = new Date().toISOString();
  const existing = db
    .prepare('SELECT id FROM meeting_minutes WHERE meetingId = ?')
    .get(req.params.id) as { id: string } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE meeting_minutes SET summary = ?, keyDiscussions = ?, status = ?, updatedAt = ? WHERE id = ?`
    ).run(parsed.data.summary, parsed.data.keyDiscussions, parsed.data.status, nowIso, existing.id);
  } else {
    db.prepare(
      `INSERT INTO meeting_minutes (id, meetingId, summary, keyDiscussions, status, authorId, approvedBy, publishedAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?)`
    ).run(
      `min-${crypto.randomUUID().slice(0, 8)}`,
      req.params.id,
      parsed.data.summary,
      parsed.data.keyDiscussions,
      parsed.data.status,
      req.user!.id,
      nowIso
    );
  }
  logActivity(req.user!.id, 'minutes.saved', 'meeting', req.params.id, { status: parsed.data.status });
  res.json({ ok: true });
});

app.post(
  '/api/meetings/:id/minutes/publish',
  requireAuth,
  requireRoles('super_admin', 'dept_head'),
  (req: AuthenticatedRequest, res) => {
    const meeting = db
      .prepare('SELECT departmentId, title FROM meetings WHERE id = ?')
      .get(req.params.id) as { departmentId: string; title: string } | undefined;
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found' });
      return;
    }
    if (!hasAnyRole(req.user!, ['super_admin']) && meeting.departmentId !== req.user!.departmentId) {
      res.status(403).json({ error: 'Only the Department Head or Admin can publish minutes' });
      return;
    }
    const existing = db
      .prepare('SELECT id FROM meeting_minutes WHERE meetingId = ?')
      .get(req.params.id) as { id: string } | undefined;
    if (!existing) {
      res.status(400).json({ error: 'Draft minutes must be saved before publishing' });
      return;
    }
    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE meeting_minutes SET status = 'published', approvedBy = ?, publishedAt = ?, updatedAt = ? WHERE id = ?`
    ).run(req.user!.id, nowIso, nowIso, existing.id);

    logActivity(req.user!.id, 'minutes.published', 'meeting', req.params.id);
    res.json({ ok: true });
  }
);

app.post('/api/meetings/:id/documents', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!canAccessMeeting(req.user!, req.params.id)) {
    res.status(403).json({ error: 'Unauthorized' });
    return;
  }
  const schema = z.object({
    title: z.string().min(2).max(160),
    fileName: z.string().min(1).max(120),
    contentText: z.string().min(1).max(100000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid document payload' });
    return;
  }
  const safeFileName = path.basename(parsed.data.fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const id = `doc-${crypto.randomUUID().slice(0, 8)}`;
  const bytes = Buffer.byteLength(parsed.data.contentText, 'utf8');
  db.prepare(
    `INSERT INTO meeting_documents (id, meetingId, title, fileName, fileType, fileSizeBytes, contentText, uploadedBy, createdAt)
     VALUES (?, ?, ?, ?, 'text/plain', ?, ?, ?, ?)`
  ).run(
    id,
    req.params.id,
    parsed.data.title.trim(),
    safeFileName,
    bytes,
    parsed.data.contentText,
    req.user!.id,
    new Date().toISOString()
  );
  logActivity(req.user!.id, 'document.uploaded', 'meeting_document', id, { meetingId: req.params.id });
  res.status(201).json({ ok: true, id });
});

app.get('/api/documents/:docId/download', requireAuth, (req: AuthenticatedRequest, res) => {
  const doc = db
    .prepare('SELECT id, meetingId, fileName, fileType, contentText FROM meeting_documents WHERE id = ?')
    .get(req.params.docId) as
    | { id: string; meetingId: string; fileName: string; fileType: string; contentText: string }
    | undefined;
  if (!doc) {
    res.status(404).json({ error: 'Document not found' });
    return;
  }
  if (!canAccessMeeting(req.user!, doc.meetingId)) {
    res.status(403).json({ error: 'Unauthorized document access' });
    return;
  }
  const safeName = path.basename(doc.fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(doc.contentText);
});

// ---------- DECISIONS & ACTION ITEMS ----------

app.post('/api/meetings/:id/decisions', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!canManageMeeting(req.user!, req.params.id)) {
    res.status(403).json({ error: 'Only organizer or department head can log formal decisions' });
    return;
  }
  const schema = z.object({
    title: z.string().min(3).max(200),
    rationale: z.string().max(1000).optional(),
    ownerUserId: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid decision payload' });
    return;
  }
  const id = `dec-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO meeting_decisions (id, meetingId, title, rationale, ownerUserId, decidedAt)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    req.params.id,
    parsed.data.title.trim(),
    parsed.data.rationale ?? '',
    parsed.data.ownerUserId,
    new Date().toISOString()
  );
  logActivity(req.user!.id, 'decision.recorded', 'meeting_decision', id, { meetingId: req.params.id });
  res.status(201).json({ ok: true, id });
});

app.get('/api/actions', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const isSuper = hasAnyRole(user, ['super_admin']);
  const isDeptHead = hasAnyRole(user, ['dept_head']);

  const rows = db
    .prepare(
      `SELECT ai.*, u.name as assigneeName, m.title as meetingTitle, m.departmentId, m.organizerId
       FROM action_items ai
       JOIN users u ON ai.assigneeUserId = u.id
       JOIN meetings m ON ai.meetingId = m.id
       ORDER BY
         CASE ai.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
         ai.dueDate ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const filtered = rows.filter((r) => {
    if (isSuper) return true;
    if (r.assigneeUserId === user.id || r.organizerId === user.id) return true;
    if (isDeptHead && r.departmentId === user.departmentId) return true;
    return canAccessMeeting(user, String(r.meetingId));
  });

  res.json({ actions: filtered });
});

app.post('/api/meetings/:id/actions', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!canManageMeeting(req.user!, req.params.id)) {
    res.status(403).json({ error: 'Only organizer or department head can assign action items' });
    return;
  }
  const schema = z.object({
    decisionId: z.string().nullable().optional(),
    title: z.string().min(3).max(200),
    description: z.string().max(1000).optional(),
    assigneeUserId: z.string().min(1),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    priority: z.enum(['high', 'medium', 'low']).default('medium'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid action item payload' });
    return;
  }
  const id = `act-${crypto.randomUUID().slice(0, 8)}`;
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO action_items (id, decisionId, meetingId, title, description, assigneeUserId, dueDate, priority, status, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
  ).run(
    id,
    parsed.data.decisionId ?? null,
    req.params.id,
    parsed.data.title.trim(),
    parsed.data.description ?? '',
    parsed.data.assigneeUserId,
    parsed.data.dueDate,
    parsed.data.priority,
    nowIso
  );

  db.prepare(
    `INSERT INTO notifications (id, userId, type, title, message, relatedMeetingId, isRead, createdAt)
     VALUES (?, ?, 'action_assigned', ?, ?, ?, 0, ?)`
  ).run(
    `notif-${crypto.randomUUID().slice(0, 8)}`,
    parsed.data.assigneeUserId,
    `Action Item Assigned: ${parsed.data.title.trim()}`,
    `Due ${parsed.data.dueDate} (${parsed.data.priority} priority). Assigned by ${req.user!.name}.`,
    req.params.id,
    nowIso
  );

  broadcastAppEvent([parsed.data.assigneeUserId], { type: 'notifications:new', meetingId: req.params.id });
  logActivity(req.user!.id, 'action_item.created', 'action_item', id, { assignee: parsed.data.assigneeUserId });
  res.status(201).json({ ok: true, id });
});

app.patch('/api/actions/:actionId', requireAuth, (req: AuthenticatedRequest, res) => {
  const action = db
    .prepare('SELECT id, meetingId, assigneeUserId FROM action_items WHERE id = ?')
    .get(req.params.actionId) as { id: string; meetingId: string; assigneeUserId: string } | undefined;
  if (!action) {
    res.status(404).json({ error: 'Action item not found' });
    return;
  }
  if (action.assigneeUserId !== req.user!.id && !canManageMeeting(req.user!, action.meetingId)) {
    res.status(403).json({ error: 'Only assignee or organizer can update this action item' });
    return;
  }
  const schema = z.object({ status: z.enum(['open', 'in_progress', 'completed']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid action status' });
    return;
  }
  db.prepare('UPDATE action_items SET status = ?, updatedAt = ? WHERE id = ?').run(
    parsed.data.status,
    new Date().toISOString(),
    action.id
  );
  logActivity(req.user!.id, 'action_item.updated', 'action_item', action.id, { status: parsed.data.status });
  res.json({ ok: true });
});

// ---------- NOTIFICATIONS & REMINDERS ----------

app.get('/api/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(
      `SELECT * FROM notifications WHERE userId = ? ORDER BY createdAt DESC LIMIT 40`
    )
    .all(req.user!.id) as Array<Record<string, unknown>>;

  res.json({
    notifications: rows.map((n) => ({
      id: String(n.id),
      userId: String(n.userId),
      type: String(n.type),
      title: String(n.title),
      message: String(n.message),
      relatedMeetingId: n.relatedMeetingId ? String(n.relatedMeetingId) : null,
      isRead: n.isRead === 1,
      createdAt: String(n.createdAt),
    })),
  });
});

app.post('/api/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare('UPDATE notifications SET isRead = 1 WHERE id = ? AND userId = ?').run(
    req.params.id,
    req.user!.id
  );
  res.json({ ok: true });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare('UPDATE notifications SET isRead = 1 WHERE userId = ?').run(req.user!.id);
  res.json({ ok: true });
});

app.post('/api/meetings/:id/remind', requireAuth, (req: AuthenticatedRequest, res) => {
  if (!canManageMeeting(req.user!, req.params.id)) {
    res.status(403).json({ error: 'Only organizer or department head can send reminders' });
    return;
  }
  const meeting = db.prepare('SELECT id, title, scheduledStartTime FROM meetings WHERE id = ?').get(req.params.id) as
    | { id: string; title: string; scheduledStartTime: string }
    | undefined;
  if (!meeting) {
    res.status(404).json({ error: 'Meeting not found' });
    return;
  }

  const pending = db
    .prepare(
      `SELECT userId FROM meeting_participants WHERE meetingId = ? AND rsvpStatus IN ('pending', 'tentative')`
    )
    .all(req.params.id) as { userId: string }[];

  const nowIso = new Date().toISOString();
  const insertNotif = db.prepare(
    `INSERT INTO notifications (id, userId, type, title, message, relatedMeetingId, isRead, createdAt)
     VALUES (?, ?, 'reminder', ?, ?, ?, 0, ?)`
  );
  const targets: string[] = [];
  for (const p of pending) {
    insertNotif.run(
      `notif-${crypto.randomUUID().slice(0, 8)}`,
      p.userId,
      `Reminder: ${meeting.title}`,
      `Please confirm your RSVP before ${new Date(meeting.scheduledStartTime).toUTCString()}.`,
      meeting.id,
      nowIso
    );
    targets.push(p.userId);
  }
  if (targets.length > 0) {
    broadcastAppEvent(targets, { type: 'notifications:new', meetingId: meeting.id });
  }
  res.json({ ok: true, sentCount: targets.length });
});

// ---------- REPORTS & ANALYTICS ----------

app.get('/api/reports/summary', requireAuth, (req: AuthenticatedRequest, res) => {
  const meetings = db.prepare('SELECT id, meetingType, roomStatus, departmentId, scheduledStartTime FROM meetings').all() as Array<{
    id: string;
    meetingType: 'online' | 'physical' | 'hybrid';
    roomStatus: string;
    departmentId: string;
    scheduledStartTime: string;
  }>;

  const totalMeetings = meetings.length;
  const liveMeetings = meetings.filter((m) => m.roomStatus === 'open').length;
  const completedMeetings = meetings.filter((m) => m.roomStatus === 'ended' || m.roomStatus === 'archived').length;
  const scheduledMeetings = meetings.filter((m) => m.roomStatus === 'scheduled').length;

  const attendanceRows = db
    .prepare('SELECT meetingId, suggestedStatus, finalStatus FROM attendance')
    .all() as Array<{ meetingId: string; suggestedStatus: string; finalStatus: string | null }>;

  const attendedCount = attendanceRows.filter((a) => {
    const st = a.finalStatus ?? a.suggestedStatus;
    return st === 'present' || st === 'late';
  }).length;
  const overallAttendanceRate =
    attendanceRows.length > 0 ? Math.round((attendedCount / attendanceRows.length) * 100) : 100;

  const actions = db.prepare('SELECT meetingId, status, dueDate FROM action_items').all() as Array<{
    meetingId: string;
    status: string;
    dueDate: string;
  }>;
  const completedActions = actions.filter((a) => a.status === 'completed').length;
  const actionCompletionRate =
    actions.length > 0 ? Math.round((completedActions / actions.length) * 100) : 100;
  const todayStr = new Date().toISOString().slice(0, 10);
  const overdueActionsCount = actions.filter((a) => a.status !== 'completed' && a.dueDate < todayStr).length;

  const byModality: ReportsSummary['byModality'] = [
    { modality: 'online', count: meetings.filter((m) => m.meetingType === 'online').length },
    { modality: 'hybrid', count: meetings.filter((m) => m.meetingType === 'hybrid').length },
    { modality: 'physical', count: meetings.filter((m) => m.meetingType === 'physical').length },
  ];

  const departments = db.prepare('SELECT id, name FROM departments ORDER BY name ASC').all() as {
    id: string;
    name: string;
  }[];

  const byDepartment = departments
    .map((d) => {
      const deptMeetings = meetings.filter((m) => m.departmentId === d.id);
      const deptMeetingIds = new Set(deptMeetings.map((m) => m.id));
      const deptAtt = attendanceRows.filter((a) => deptMeetingIds.has(a.meetingId));
      const deptPresent = deptAtt.filter((a) => {
        const st = a.finalStatus ?? a.suggestedStatus;
        return st === 'present' || st === 'late';
      }).length;
      const deptActions = actions.filter((a) => deptMeetingIds.has(a.meetingId) && a.status !== 'completed').length;

      return {
        departmentId: d.id,
        departmentName: d.name,
        meetingCount: deptMeetings.length,
        attendanceRate: deptAtt.length > 0 ? Math.round((deptPresent / deptAtt.length) * 100) : 0,
        openActions: deptActions,
      };
    })
    .filter((d) => d.meetingCount > 0 || d.openActions > 0);

  const monthMap = new Map<string, { meetings: number; attTotal: number; attPresent: number }>();
  for (const m of meetings) {
    const key = m.scheduledStartTime.slice(0, 7);
    const cur = monthMap.get(key) ?? { meetings: 0, attTotal: 0, attPresent: 0 };
    cur.meetings++;
    const mAtt = attendanceRows.filter((a) => a.meetingId === m.id);
    cur.attTotal += mAtt.length;
    cur.attPresent += mAtt.filter((a) => {
      const st = a.finalStatus ?? a.suggestedStatus;
      return st === 'present' || st === 'late';
    }).length;
    monthMap.set(key, cur);
  }

  const monthlyTrend = Array.from(monthMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, v]) => ({
      month,
      meetings: v.meetings,
      attendanceRate: v.attTotal > 0 ? Math.round((v.attPresent / v.attTotal) * 100) : 100,
    }));

  const summary: ReportsSummary = {
    totalMeetings,
    liveMeetings,
    completedMeetings,
    scheduledMeetings,
    overallAttendanceRate,
    actionCompletionRate,
    overdueActionsCount,
    byModality,
    byDepartment,
    monthlyTrend,
  };

  res.json({ summary });
});

// ---------- SERVER BOOTSTRAP ----------

async function startServer() {
  const server = http.createServer(app);
  attachRealtimeServer(server);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`UTMMS Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
