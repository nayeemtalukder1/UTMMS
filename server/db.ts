import Database from 'better-sqlite3';
import crypto from 'crypto';
import path from 'path';

const dbPath = path.resolve(process.cwd(), 'utmms.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initializeDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS faculties (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      deanName TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      facultyId TEXT NOT NULL REFERENCES faculties(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      headUserId TEXT,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      passwordHash TEXT,
      passwordSalt TEXT,
      rolesJson TEXT NOT NULL,
      facultyId TEXT REFERENCES faculties(id) ON DELETE SET NULL,
      departmentId TEXT REFERENCES departments(id) ON DELETE SET NULL,
      designation TEXT NOT NULL,
      avatarUrl TEXT,
      isActive INTEGER NOT NULL DEFAULT 1,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS teacher_availability (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      dayOfWeek INTEGER,
      startTime TEXT NOT NULL,
      endTime TEXT NOT NULL,
      slotType TEXT NOT NULL CHECK(slotType IN ('available', 'blocked')),
      specificDate TEXT,
      note TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS meetings (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      meetingType TEXT NOT NULL CHECK(meetingType IN ('online', 'physical', 'hybrid')),
      meetingRoomId TEXT NOT NULL UNIQUE,
      roomStatus TEXT NOT NULL CHECK(roomStatus IN ('scheduled', 'open', 'ended', 'archived')),
      scheduledStartTime TEXT NOT NULL,
      scheduledEndTime TEXT NOT NULL,
      actualStartTime TEXT,
      actualEndTime TEXT,
      location TEXT NOT NULL DEFAULT '',
      recurrenceRule TEXT NOT NULL DEFAULT 'none' CHECK(recurrenceRule IN ('none', 'weekly', 'biweekly', 'monthly')),
      recurrenceSeriesId TEXT,
      recurrenceExceptionDate TEXT,
      waitingRoomEnabled INTEGER NOT NULL DEFAULT 1,
      minQuorum INTEGER NOT NULL DEFAULT 2,
      allowParticipantScreenShare INTEGER NOT NULL DEFAULT 1,
      attendanceMinPercent INTEGER NOT NULL DEFAULT 60,
      attendanceLateMinutes INTEGER NOT NULL DEFAULT 10,
      departmentId TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      organizerId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      approvalStatus TEXT NOT NULL DEFAULT 'approved' CHECK(approvalStatus IN ('pending', 'approved')),
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meeting_participants (
      id TEXT PRIMARY KEY,
      meetingId TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
      userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      requiredFlag INTEGER NOT NULL DEFAULT 1,
      rsvpStatus TEXT NOT NULL DEFAULT 'pending' CHECK(rsvpStatus IN ('pending', 'accepted', 'declined', 'tentative')),
      rsvpNote TEXT NOT NULL DEFAULT '',
      respondedAt TEXT,
      UNIQUE(meetingId, userId)
    );

    CREATE TABLE IF NOT EXISTS meeting_agendas (
      id TEXT PRIMARY KEY,
      meetingId TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
      sortOrder INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      presenterUserId TEXT REFERENCES users(id) ON DELETE SET NULL,
      durationMinutes INTEGER NOT NULL DEFAULT 15,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'discussed', 'deferred'))
    );

    CREATE TABLE IF NOT EXISTS meeting_sessions (
      id TEXT PRIMARY KEY,
      meetingId TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
      userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joinedAt TEXT NOT NULL,
      leftAt TEXT,
      connectionStatus TEXT NOT NULL CHECK(connectionStatus IN ('connected', 'disconnected', 'waiting')),
      audioEnabled INTEGER NOT NULL DEFAULT 1,
      videoEnabled INTEGER NOT NULL DEFAULT 1,
      screenSharingStatus INTEGER NOT NULL DEFAULT 0,
      webhookEventId TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id TEXT PRIMARY KEY,
      meetingId TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
      userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      mode TEXT NOT NULL CHECK(mode IN ('online', 'physical')),
      connectedSeconds INTEGER NOT NULL DEFAULT 0,
      suggestedStatus TEXT NOT NULL CHECK(suggestedStatus IN ('present', 'late', 'excused', 'absent')),
      finalStatus TEXT CHECK(finalStatus IN ('present', 'late', 'excused', 'absent')),
      confirmedBy TEXT REFERENCES users(id) ON DELETE SET NULL,
      confirmedAt TEXT,
      notes TEXT NOT NULL DEFAULT '',
      UNIQUE(meetingId, userId)
    );

    CREATE TABLE IF NOT EXISTS meeting_minutes (
      id TEXT PRIMARY KEY,
      meetingId TEXT NOT NULL UNIQUE REFERENCES meetings(id) ON DELETE CASCADE,
      summary TEXT NOT NULL DEFAULT '',
      keyDiscussions TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'pending_approval', 'published')),
      authorId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      approvedBy TEXT REFERENCES users(id) ON DELETE SET NULL,
      publishedAt TEXT,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meeting_documents (
      id TEXT PRIMARY KEY,
      meetingId TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      fileName TEXT NOT NULL,
      fileType TEXT NOT NULL,
      fileSizeBytes INTEGER NOT NULL,
      contentText TEXT NOT NULL,
      uploadedBy TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meeting_decisions (
      id TEXT PRIMARY KEY,
      meetingId TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      rationale TEXT NOT NULL DEFAULT '',
      ownerUserId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      decidedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS action_items (
      id TEXT PRIMARY KEY,
      decisionId TEXT REFERENCES meeting_decisions(id) ON DELETE SET NULL,
      meetingId TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      assigneeUserId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      dueDate TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('high', 'medium', 'low')),
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'in_progress', 'completed')),
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      relatedMeetingId TEXT REFERENCES meetings(id) ON DELETE CASCADE,
      isRead INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id TEXT PRIMARY KEY,
      actorUserId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      targetType TEXT NOT NULL,
      targetId TEXT NOT NULL,
      metadataJson TEXT NOT NULL DEFAULT '{}',
      createdAt TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_meetings_dept_start ON meetings(departmentId, scheduledStartTime);
    CREATE INDEX IF NOT EXISTS idx_avail_user_date ON teacher_availability(userId, specificDate);
    CREATE INDEX IF NOT EXISTS idx_sessions_meeting_user ON meeting_sessions(meetingId, userId);
    CREATE INDEX IF NOT EXISTS idx_notif_user_read ON notifications(userId, isRead);
  `);

  const existingUsers = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
  if (existingUsers.count === 0) {
    seedInitialData();
  }
}

function isoOffset(daysOffset: number, hour: number, minute = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysOffset);
  d.setUTCHours(hour, minute, 0, 0);
  return d.toISOString();
}

function dateOffset(daysOffset: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysOffset);
  return d.toISOString().slice(0, 10);
}

function seedInitialData(): void {
  const now = new Date().toISOString();

  // Faculties
  const insertFaculty = db.prepare(
    'INSERT INTO faculties (id, name, code, deanName, createdAt) VALUES (?, ?, ?, ?, ?)'
  );
  insertFaculty.run('fac-eng', 'Faculty of Engineering & Applied Sciences', 'FEAS', 'Prof. Eleanor Sterling', now);
  insertFaculty.run('fac-arts', 'Faculty of Arts & Humanities', 'FAH', 'Prof. Julian Thorne', now);
  insertFaculty.run('fac-bus', 'Faculty of Business & Economics', 'FBE', 'Prof. Miriam Solis', now);

  // Departments
  const insertDept = db.prepare(
    'INSERT INTO departments (id, facultyId, name, code, headUserId, createdAt) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insertDept.run('dept-cs', 'fac-eng', 'Computer Science & Engineering', 'CSE', 'usr-head-cs', now);
  insertDept.run('dept-ee', 'fac-eng', 'Electrical & Electronic Engineering', 'EEE', 'usr-head-ee', now);
  insertDept.run('dept-math', 'fac-eng', 'Applied Mathematics', 'MATH', 'usr-head-cs', now);
  insertDept.run('dept-eng', 'fac-arts', 'English Literature', 'ENGL', null, now);
  insertDept.run('dept-fin', 'fac-bus', 'Finance & Governance', 'FIN', null, now);

  // Users (passwordHash/Salt null for sandbox demo profiles; real accounts can register or set password)
  const insertUser = db.prepare(
    `INSERT INTO users (id, name, email, passwordHash, passwordSalt, rolesJson, facultyId, departmentId, designation, avatarUrl, isActive, createdAt)
     VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, 1, ?)`
  );

  insertUser.run(
    'usr-admin',
    'Dr. Elena Vance',
    'elena.vance@university.edu',
    JSON.stringify(['super_admin', 'teacher']),
    'fac-eng',
    'dept-cs',
    'Vice-Provost & System Administrator',
    '/src/assets/images/avatar_super_admin_1795959651479.jpg',
    now
  );
  insertUser.run(
    'usr-head-cs',
    'Prof. Marcus Chen',
    'marcus.chen@university.edu',
    JSON.stringify(['dept_head', 'teacher']),
    'fac-eng',
    'dept-cs',
    'Professor & Department Chair',
    '/src/assets/images/avatar_dept_head_1795959651950.jpg',
    now
  );
  insertUser.run(
    'usr-org-1',
    'Sarah Jenkins',
    'sarah.jenkins@university.edu',
    JSON.stringify(['organizer', 'teacher']),
    'fac-eng',
    'dept-cs',
    'Academic Coordinator & Meeting Officer',
    '/src/assets/images/avatar_organizer_1795959651876.jpg',
    now
  );
  insertUser.run(
    'usr-teacher-1',
    'Dr. Ariful Rahman',
    'ariful.rahman@university.edu',
    JSON.stringify(['teacher']),
    'fac-eng',
    'dept-cs',
    'Associate Professor of Distributed Systems',
    '/src/assets/images/avatar_teacher_1795959651562.jpg',
    now
  );
  insertUser.run(
    'usr-teacher-2',
    'Dr. Nadia Patel',
    'nadia.patel@university.edu',
    JSON.stringify(['teacher']),
    'fac-eng',
    'dept-cs',
    'Assistant Professor of Machine Learning',
    null,
    now
  );
  insertUser.run(
    'usr-head-ee',
    'Prof. Samuel Okafor',
    'samuel.okafor@university.edu',
    JSON.stringify(['dept_head', 'teacher']),
    'fac-eng',
    'dept-ee',
    'Professor & Chair of Electrical Engineering',
    null,
    now
  );
  insertUser.run(
    'usr-teacher-3',
    'Dr. Clara Lindqvist',
    'clara.lindqvist@university.edu',
    JSON.stringify(['teacher']),
    'fac-eng',
    'dept-math',
    'Senior Lecturer in Numerical Analysis',
    null,
    now
  );
  insertUser.run(
    'usr-org-2',
    'Dr. James Holloway',
    'james.holloway@university.edu',
    JSON.stringify(['organizer', 'teacher']),
    'fac-eng',
    'dept-ee',
    'Engineering Faculty Coordinator',
    null,
    now
  );

  // Teacher Availability (Mon-Fri standard blocks + specific conflicts)
  const insertAvail = db.prepare(
    `INSERT INTO teacher_availability (id, userId, dayOfWeek, startTime, endTime, slotType, specificDate, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const facultyIds = [
    'usr-admin',
    'usr-head-cs',
    'usr-org-1',
    'usr-teacher-1',
    'usr-teacher-2',
    'usr-head-ee',
    'usr-teacher-3',
    'usr-org-2',
  ];
  for (const uid of facultyIds) {
    for (const dow of [1, 2, 3, 4, 5]) {
      insertAvail.run(
        `av-${uid}-${dow}-am`,
        uid,
        dow,
        '09:00',
        '12:30',
        'available',
        null,
        'Morning Academic Availability'
      );
      insertAvail.run(
        `av-${uid}-${dow}-pm`,
        uid,
        dow,
        '14:00',
        '17:00',
        'available',
        null,
        'Afternoon Committee Hours'
      );
    }
  }
  // Realistic lecture blocks so Smart Scheduling differentiates candidate slots
  insertAvail.run(
    'av-block-ariful-tue',
    'usr-teacher-1',
    2,
    '10:00',
    '11:30',
    'blocked',
    null,
    'CS-401 Distributed Systems Lecture'
  );
  insertAvail.run(
    'av-block-nadia-wed',
    'usr-teacher-2',
    3,
    '14:00',
    '15:30',
    'blocked',
    null,
    'Graduate ML Seminar'
  );
  insertAvail.run(
    'av-block-marcus-tomorrow',
    'usr-head-cs',
    null,
    '11:00',
    '12:00',
    'blocked',
    dateOffset(1),
    'Dean Budget Briefing'
  );

  // Meetings
  const insertMeeting = db.prepare(
    `INSERT INTO meetings (
      id, title, description, meetingType, meetingRoomId, roomStatus,
      scheduledStartTime, scheduledEndTime, actualStartTime, actualEndTime,
      location, recurrenceRule, recurrenceSeriesId, recurrenceExceptionDate,
      waitingRoomEnabled, minQuorum, allowParticipantScreenShare,
      attendanceMinPercent, attendanceLateMinutes, departmentId, organizerId,
      approvalStatus, createdAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  // 1. Live Hybrid Meeting (ready to join right now!)
  insertMeeting.run(
    'mtg-live-curriculum',
    'Fall Semester Curriculum & Accreditation Review',
    'Review updated syllabus prerequisites for core CS undergraduate tracks, ABET rubric alignment, and capstone lab resource allocation.',
    'hybrid',
    'utmms-cse-curr-' + crypto.randomBytes(3).toString('hex'),
    'open',
    isoOffset(0, new Date().getUTCHours(), 0),
    isoOffset(0, (new Date().getUTCHours() + 2) % 24, 0),
    new Date(Date.now() - 18 * 60 * 1000).toISOString(),
    null,
    'Senate Annex Room 304 + Integrated WebRTC Room',
    'none',
    null,
    null,
    1,
    3,
    1,
    60,
    10,
    'dept-cs',
    'usr-org-1',
    'approved',
    isoOffset(-3, 9, 0)
  );

  // 2. Live Online Meeting
  insertMeeting.run(
    'mtg-live-colloquium',
    'Cross-Department AI Ethics & Assessment Policy Sync',
    'Aligning generative assessment guidelines and academic integrity protocols across Engineering departments.',
    'online',
    'utmms-ai-eth-' + crypto.randomBytes(3).toString('hex'),
    'open',
    isoOffset(0, new Date().getUTCHours(), 0),
    isoOffset(0, (new Date().getUTCHours() + 1) % 24, 30),
    new Date(Date.now() - 7 * 60 * 1000).toISOString(),
    null,
    'Online WebRTC Room',
    'none',
    null,
    null,
    0,
    2,
    1,
    60,
    10,
    'dept-cs',
    'usr-head-cs',
    'approved',
    isoOffset(-2, 14, 0)
  );

  // 3. Scheduled Upcoming Online Meeting (Recurring Weekly)
  insertMeeting.run(
    'mtg-sched-weekly-1',
    'CS Faculty Weekly Research & Grant Coordination',
    'Standing weekly review of active grant proposals, lab equipment procurement, and doctoral candidate milestones.',
    'online',
    'utmms-wk-res-' + crypto.randomBytes(3).toString('hex'),
    'scheduled',
    isoOffset(2, 10, 0),
    isoOffset(2, 11, 0),
    null,
    null,
    'Online WebRTC Room',
    'weekly',
    'series-cs-weekly',
    null,
    1,
    3,
    1,
    65,
    10,
    'dept-cs',
    'usr-org-1',
    'approved',
    isoOffset(-5, 11, 0)
  );

  // 4. Scheduled Upcoming Physical Meeting (Pending Dept Head Approval)
  insertMeeting.run(
    'mtg-sched-exam-board',
    'Mid-Term Examination Moderation Board',
    'Physical paper moderation and grading rubric sign-off for Year 2 and Year 3 core engineering courses.',
    'physical',
    'utmms-phys-mod-' + crypto.randomBytes(3).toString('hex'),
    'scheduled',
    isoOffset(4, 15, 0),
    isoOffset(4, 16, 30),
    null,
    null,
    'Engineering Block B — Boardroom 210',
    'none',
    null,
    null,
    0,
    3,
    0,
    75,
    5,
    'dept-cs',
    'usr-org-1',
    'pending',
    isoOffset(-1, 16, 0)
  );

  // 5. Past Ended Meeting (Complete with sessions, finalized attendance, published minutes, decisions, action items)
  insertMeeting.run(
    'mtg-past-senate',
    'Annual Laboratory Safety & Compute Cluster Upgrade',
    'Finalize GPU cluster allocation policies for graduate research labs and certify annual safety audit compliance.',
    'hybrid',
    'utmms-past-lab-' + crypto.randomBytes(3).toString('hex'),
    'ended',
    isoOffset(-6, 10, 0),
    isoOffset(-6, 11, 30),
    isoOffset(-6, 10, 1),
    isoOffset(-6, 11, 28),
    'Main Conference Hall 102 + WebRTC',
    'none',
    null,
    null,
    1,
    3,
    1,
    60,
    10,
    'dept-cs',
    'usr-org-1',
    'approved',
    isoOffset(-12, 9, 0)
  );

  // 6. Past Archived Meeting
  insertMeeting.run(
    'mtg-past-budget',
    'Q3 Teaching Assistantship & Lab Stipend Allocation',
    'Approve distribution of undergraduate and graduate TA hours across 14 core courses.',
    'online',
    'utmms-past-ta-' + crypto.randomBytes(3).toString('hex'),
    'archived',
    isoOffset(-14, 14, 0),
    isoOffset(-14, 15, 0),
    isoOffset(-14, 14, 0),
    isoOffset(-14, 15, 2),
    'Online WebRTC Room',
    'none',
    null,
    null,
    0,
    2,
    1,
    60,
    10,
    'dept-ee',
    'usr-org-2',
    'approved',
    isoOffset(-20, 10, 0)
  );

  // Participants
  const insertPart = db.prepare(
    `INSERT INTO meeting_participants (id, meetingId, userId, requiredFlag, rsvpStatus, rsvpNote, respondedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  // Live Curriculum Review participants
  insertPart.run('mp-1', 'mtg-live-curriculum', 'usr-head-cs', 1, 'accepted', 'Will chair the accreditation section.', now);
  insertPart.run('mp-2', 'mtg-live-curriculum', 'usr-org-1', 1, 'accepted', 'Coordinating agenda and minutes.', now);
  insertPart.run('mp-3', 'mtg-live-curriculum', 'usr-teacher-1', 1, 'accepted', 'Joining remotely via WebRTC.', now);
  insertPart.run('mp-4', 'mtg-live-curriculum', 'usr-teacher-2', 1, 'pending', '', null);
  insertPart.run('mp-5', 'mtg-live-curriculum', 'usr-admin', 0, 'accepted', 'Observing ABET alignment.', now);

  // Live Colloquium participants
  insertPart.run('mp-6', 'mtg-live-colloquium', 'usr-head-cs', 1, 'accepted', '', now);
  insertPart.run('mp-7', 'mtg-live-colloquium', 'usr-teacher-1', 1, 'pending', '', null);
  insertPart.run('mp-8', 'mtg-live-colloquium', 'usr-teacher-2', 1, 'accepted', '', now);
  insertPart.run('mp-9', 'mtg-live-colloquium', 'usr-head-ee', 0, 'tentative', 'Joining after lab check.', now);

  // Weekly Research participants
  insertPart.run('mp-10', 'mtg-sched-weekly-1', 'usr-head-cs', 1, 'accepted', '', now);
  insertPart.run('mp-11', 'mtg-sched-weekly-1', 'usr-org-1', 1, 'accepted', '', now);
  insertPart.run('mp-12', 'mtg-sched-weekly-1', 'usr-teacher-1', 1, 'pending', '', null);
  insertPart.run('mp-13', 'mtg-sched-weekly-1', 'usr-teacher-2', 1, 'accepted', '', now);
  insertPart.run('mp-14', 'mtg-sched-weekly-1', 'usr-teacher-3', 0, 'pending', '', null);

  // Exam Moderation Board participants
  insertPart.run('mp-15', 'mtg-sched-exam-board', 'usr-head-cs', 1, 'accepted', '', now);
  insertPart.run('mp-16', 'mtg-sched-exam-board', 'usr-org-1', 1, 'accepted', '', now);
  insertPart.run('mp-17', 'mtg-sched-exam-board', 'usr-teacher-1', 1, 'accepted', '', now);
  insertPart.run('mp-18', 'mtg-sched-exam-board', 'usr-teacher-2', 1, 'declined', 'Conflicting IEEE committee panel.', now);

  // Past Senate / Lab Safety participants
  insertPart.run('mp-19', 'mtg-past-senate', 'usr-head-cs', 1, 'accepted', '', isoOffset(-8, 12, 0));
  insertPart.run('mp-20', 'mtg-past-senate', 'usr-org-1', 1, 'accepted', '', isoOffset(-8, 12, 0));
  insertPart.run('mp-21', 'mtg-past-senate', 'usr-teacher-1', 1, 'accepted', '', isoOffset(-8, 12, 0));
  insertPart.run('mp-22', 'mtg-past-senate', 'usr-teacher-2', 1, 'accepted', '', isoOffset(-8, 12, 0));
  insertPart.run('mp-23', 'mtg-past-senate', 'usr-admin', 0, 'accepted', '', isoOffset(-8, 12, 0));

  // Past Budget participants
  insertPart.run('mp-24', 'mtg-past-budget', 'usr-head-ee', 1, 'accepted', '', isoOffset(-16, 12, 0));
  insertPart.run('mp-25', 'mtg-past-budget', 'usr-org-2', 1, 'accepted', '', isoOffset(-16, 12, 0));
  insertPart.run('mp-26', 'mtg-past-budget', 'usr-teacher-3', 1, 'accepted', '', isoOffset(-16, 12, 0));

  // Agendas
  const insertAgenda = db.prepare(
    `INSERT INTO meeting_agendas (id, meetingId, sortOrder, title, description, presenterUserId, durationMinutes, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertAgenda.run('ag-1', 'mtg-live-curriculum', 1, 'Opening Remarks & Accreditation Timeline', 'Review spring submission milestones for ABET committee.', 'usr-head-cs', 15, 'discussed');
  insertAgenda.run('ag-2', 'mtg-live-curriculum', 2, 'CS-401 Distributed Systems Lab Prerequisite Update', 'Proposal to introduce concurrent programming lab in Year 3.', 'usr-teacher-1', 25, 'pending');
  insertAgenda.run('ag-3', 'mtg-live-curriculum', 3, 'Capstone Compute Resource Allocation', 'Establish GPU quota tiers for senior thesis teams.', 'usr-teacher-2', 20, 'pending');
  insertAgenda.run('ag-4', 'mtg-past-senate', 1, 'Annual Electrical & HVAC Lab Inspection Findings', 'Audit status across Server Room B and Robotics Lab.', 'usr-org-1', 20, 'discussed');
  insertAgenda.run('ag-5', 'mtg-past-senate', 2, 'GPU Compute Cluster Priority Scheduling Policy', 'Tiered Slurm queue allocation for faculty & PhD cohorts.', 'usr-teacher-1', 35, 'discussed');
  insertAgenda.run('ag-6', 'mtg-past-senate', 3, 'Emergency Backup Generator Maintenance Window', 'Schedule 4-hour downtime during winter recess.', 'usr-head-cs', 15, 'discussed');

  // Past Meeting Sessions (Webhook-style logs)
  const insertSession = db.prepare(
    `INSERT INTO meeting_sessions (id, meetingId, userId, joinedAt, leftAt, connectionStatus, audioEnabled, videoEnabled, screenSharingStatus, webhookEventId)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertSession.run('sess-1', 'mtg-past-senate', 'usr-head-cs', isoOffset(-6, 10, 1), isoOffset(-6, 11, 28), 'disconnected', 1, 1, 0, 'wh-past-1');
  insertSession.run('sess-2', 'mtg-past-senate', 'usr-teacher-1', isoOffset(-6, 10, 3), isoOffset(-6, 11, 26), 'disconnected', 1, 1, 1, 'wh-past-2');
  insertSession.run('sess-3', 'mtg-past-senate', 'usr-teacher-2', isoOffset(-6, 10, 18), isoOffset(-6, 11, 25), 'disconnected', 1, 0, 0, 'wh-past-3');

  // Attendance records for past meeting
  const insertAtt = db.prepare(
    `INSERT INTO attendance (id, meetingId, userId, mode, connectedSeconds, suggestedStatus, finalStatus, confirmedBy, confirmedAt, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertAtt.run('att-1', 'mtg-past-senate', 'usr-head-cs', 'online', 5220, 'present', 'present', 'usr-org-1', isoOffset(-6, 11, 35), 'Chaired meeting online.');
  insertAtt.run('att-2', 'mtg-past-senate', 'usr-org-1', 'physical', 0, 'present', 'present', 'usr-org-1', isoOffset(-6, 11, 35), 'In-person conference hall.');
  insertAtt.run('att-3', 'mtg-past-senate', 'usr-teacher-1', 'online', 4980, 'present', 'present', 'usr-org-1', isoOffset(-6, 11, 35), 'Presented Slurm policy via screen share.');
  insertAtt.run('att-4', 'mtg-past-senate', 'usr-teacher-2', 'online', 4020, 'late', 'late', 'usr-org-1', isoOffset(-6, 11, 35), 'Joined 17 minutes after start due to class.');
  insertAtt.run('att-5', 'mtg-past-senate', 'usr-admin', 'physical', 0, 'present', 'present', 'usr-org-1', isoOffset(-6, 11, 35), 'Attended in Conference Hall 102.');

  // Attendance for live curriculum meeting (initial records)
  insertAtt.run('att-live-1', 'mtg-live-curriculum', 'usr-org-1', 'physical', 0, 'present', null, null, null, 'Hosting from Senate Annex Room 304');

  // Minutes for past meeting
  db.prepare(
    `INSERT INTO meeting_minutes (id, meetingId, summary, keyDiscussions, status, authorId, approvedBy, publishedAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'min-past-1',
    'mtg-past-senate',
    'The Department of Computer Science & Engineering formally ratified the Q4 compute cluster priority policy and approved the winter recess infrastructure maintenance schedule.',
    '1. Safety Inspection: Server Room B cooling threshold passed inspection; secondary rack cabling needs labeling before Dec 15.\n2. GPU Cluster Allocation: Agreed on 60% research faculty quota, 25% doctoral thesis reservation, and 15% interactive coursework burst capacity.\n3. Maintenance Window: Approved 4-hour planned outage during winter recess with 14-day advance notice to all researchers.',
    'published',
    'usr-org-1',
    'usr-head-cs',
    isoOffset(-5, 16, 0),
    isoOffset(-5, 16, 0)
  );

  // Documents
  const insertDoc = db.prepare(
    `INSERT INTO meeting_documents (id, meetingId, title, fileName, fileType, fileSizeBytes, contentText, uploadedBy, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertDoc.run(
    'doc-1',
    'mtg-live-curriculum',
    'CS-401 Revised Syllabus & Lab Outcomes',
    'cs401_syllabus_2027.txt',
    'text/plain',
    1420,
    'UNIVERSITY COMPUTER SCIENCE DEPARTMENT\nCourse: CS-401 Distributed Systems\nProposed Change: Add 2-hour weekly consensus & Raft lab session.\nRequired Quorum Approval: Department Curriculum Committee.',
    'usr-teacher-1',
    isoOffset(-2, 10, 0)
  );
  insertDoc.run(
    'doc-2',
    'mtg-past-senate',
    'Slurm Cluster Fair-Share Policy v2',
    'cluster_fairshare_policy.txt',
    'text/plain',
    2180,
    'COMPUTE CLUSTER ALLOCATION POLICY\nTier 1 (60%): Active Sponsored Research Grants\nTier 2 (25%): PhD Dissertation Milestones\nTier 3 (15%): Undergraduate & Graduate Coursework Labs.',
    'usr-teacher-1',
    isoOffset(-7, 15, 0)
  );

  // Decisions
  const insertDecision = db.prepare(
    `INSERT INTO meeting_decisions (id, meetingId, title, rationale, ownerUserId, decidedAt)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  insertDecision.run(
    'dec-1',
    'mtg-past-senate',
    'Adopt 60/25/15 Slurm GPU Quota Split Effective Next Term',
    'Prevents coursework deadlines from starving long-running doctoral training runs while guaranteeing predictable lab capacity.',
    'usr-head-cs',
    isoOffset(-6, 11, 15)
  );
  insertDecision.run(
    'dec-2',
    'mtg-past-senate',
    'Mandate Pre-Winter Recess Rack Labeling & UPS Audit',
    'Required for institutional lab safety certification before spring semester intake.',
    'usr-org-1',
    isoOffset(-6, 11, 22)
  );

  // Action Items
  const insertAction = db.prepare(
    `INSERT INTO action_items (id, decisionId, meetingId, title, description, assigneeUserId, dueDate, priority, status, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  insertAction.run(
    'act-1',
    'dec-1',
    'mtg-past-senate',
    'Publish Slurm Queue Configuration & User Guide',
    'Update department handbook with new partition names and submit test benchmarks.',
    'usr-teacher-1',
    dateOffset(5),
    'high',
    'in_progress',
    isoOffset(-2, 14, 0)
  );
  insertAction.run(
    'act-2',
    'dec-1',
    'mtg-past-senate',
    'Collect Spring ML Course GPU Reservations',
    'Survey faculty teaching graduate AI courses for projected node-hour estimates.',
    'usr-teacher-2',
    dateOffset(3),
    'medium',
    'open',
    isoOffset(-5, 9, 0)
  );
  insertAction.run(
    'act-3',
    'dec-2',
    'mtg-past-senate',
    'Complete Server Room B Rack Asset Tagging',
    'Coordinate with campus facilities team to verify circuit breakers and rack labels.',
    'usr-org-1',
    dateOffset(-1),
    'high',
    'completed',
    isoOffset(-2, 11, 0)
  );
  insertAction.run(
    'act-4',
    null,
    'mtg-live-curriculum',
    'Submit Draft ABET Course Outcome Matrix',
    'Align CS-401 and CS-302 rubrics with updated program educational objectives.',
    'usr-teacher-1',
    dateOffset(7),
    'high',
    'open',
    now
  );

  // Notifications
  const insertNotif = db.prepare(
    `INSERT INTO notifications (id, userId, type, title, message, relatedMeetingId, isRead, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  );
  insertNotif.run(
    'notif-1',
    'usr-teacher-1',
    'meeting_live',
    'Meeting Room Open: Curriculum & Accreditation Review',
    'Sarah Jenkins opened the WebRTC meeting room. Click to run your device check and join.',
    'mtg-live-curriculum',
    now
  );
  insertNotif.run(
    'notif-2',
    'usr-teacher-1',
    'invitation',
    'RSVP Requested: AI Ethics & Assessment Policy Sync',
    'Prof. Marcus Chen invited you as a required participant.',
    'mtg-live-colloquium',
    isoOffset(-1, 10, 0)
  );
  insertNotif.run(
    'notif-3',
    'usr-head-cs',
    'approval_needed',
    'Schedule Approval Requested: Mid-Term Examination Moderation Board',
    'Sarah Jenkins submitted a physical boardroom meeting requiring Department Head approval.',
    'mtg-sched-exam-board',
    isoOffset(-1, 16, 5)
  );
  insertNotif.run(
    'notif-4',
    'usr-teacher-2',
    'action_assigned',
    'Action Item Assigned: Collect Spring ML Course GPU Reservations',
    'Due in 3 days. Please update status once faculty responses are compiled.',
    'mtg-past-senate',
    isoOffset(-4, 9, 0)
  );

  // Activity Logs
  const insertLog = db.prepare(
    `INSERT INTO activity_logs (id, actorUserId, action, targetType, targetId, metadataJson, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  insertLog.run('log-1', 'usr-org-1', 'meeting.opened', 'meeting', 'mtg-live-curriculum', JSON.stringify({ title: 'Fall Semester Curriculum & Accreditation Review' }), now);
  insertLog.run('log-2', 'usr-head-cs', 'minutes.published', 'meeting_minutes', 'min-past-1', JSON.stringify({ meetingId: 'mtg-past-senate' }), isoOffset(-5, 16, 0));
  insertLog.run('log-3', 'usr-org-1', 'attendance.finalized', 'meeting', 'mtg-past-senate', JSON.stringify({ presentCount: 4, lateCount: 1 }), isoOffset(-6, 11, 35));
}

export function logActivity(
  actorUserId: string,
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown> = {}
): void {
  db.prepare(
    `INSERT INTO activity_logs (id, actorUserId, action, targetType, targetId, metadataJson, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `log-${crypto.randomUUID()}`,
    actorUserId,
    action,
    targetType,
    targetId,
    JSON.stringify(metadata),
    new Date().toISOString()
  );
}
