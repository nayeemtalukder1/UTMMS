import type { SlotRecommendation } from '../src/types.ts';
import { db } from './db.ts';

interface ScheduleInput {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  durationMinutes: number;
  requiredUserIds: string[];
  optionalUserIds: string[];
  minQuorum: number;
  workingHoursStart?: string; // HH:mm
  workingHoursEnd?: string; // HH:mm
}

interface AvailRow {
  userId: string;
  dayOfWeek: number | null;
  startTime: string;
  endTime: string;
  slotType: 'available' | 'blocked';
  specificDate: string | null;
  note: string;
}

interface OverlapMeetingRow {
  userId: string;
  title: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function computeRecommendedSlots(input: ScheduleInput): SlotRecommendation[] {
  const workStartMin = toMinutes(input.workingHoursStart ?? '09:00');
  const workEndMin = toMinutes(input.workingHoursEnd ?? '17:00');
  const duration = Math.max(15, Math.min(240, input.durationMinutes));

  const allUserIds = Array.from(new Set([...input.requiredUserIds, ...input.optionalUserIds]));
  if (allUserIds.length === 0) return [];

  const placeholders = allUserIds.map(() => '?').join(',');
  const users = db
    .prepare(`SELECT id, name FROM users WHERE id IN (${placeholders})`)
    .all(...allUserIds) as { id: string; name: string }[];
  const userNameMap = new Map(users.map((u) => [u.id, u.name]));

  const availRows = db
    .prepare(`SELECT * FROM teacher_availability WHERE userId IN (${placeholders})`)
    .all(...allUserIds) as AvailRow[];

  const rangeStartIso = `${input.startDate}T00:00:00.000Z`;
  const rangeEndIso = `${input.endDate}T23:59:59.999Z`;

  const existingMeetings = db
    .prepare(
      `SELECT DISTINCT mp.userId, m.title, m.scheduledStartTime, m.scheduledEndTime
       FROM meetings m
       JOIN meeting_participants mp ON mp.meetingId = m.id
       WHERE mp.userId IN (${placeholders})
         AND mp.rsvpStatus != 'declined'
         AND m.roomStatus IN ('scheduled', 'open')
         AND m.scheduledStartTime <= ?
         AND m.scheduledEndTime >= ?
       UNION
       SELECT m.organizerId as userId, m.title, m.scheduledStartTime, m.scheduledEndTime
       FROM meetings m
       WHERE m.organizerId IN (${placeholders})
         AND m.roomStatus IN ('scheduled', 'open')
         AND m.scheduledStartTime <= ?
         AND m.scheduledEndTime >= ?`
    )
    .all(
      ...allUserIds,
      rangeEndIso,
      rangeStartIso,
      ...allUserIds,
      rangeEndIso,
      rangeStartIso
    ) as OverlapMeetingRow[];

  const results: SlotRecommendation[] = [];

  const startD = new Date(`${input.startDate}T00:00:00.000Z`);
  const endD = new Date(`${input.endDate}T00:00:00.000Z`);
  const maxDays = 10;

  for (
    let dayIdx = 0, cur = new Date(startD);
    cur <= endD && dayIdx < maxDays;
    dayIdx++, cur.setUTCDate(cur.getUTCDate() + 1)
  ) {
    const dow = cur.getUTCDay();
    if (dow === 0 || dow === 6) continue; // Skip weekends by default

    const dateStr = cur.toISOString().slice(0, 10);

    for (let mStart = workStartMin; mStart + duration <= workEndMin; mStart += 60) {
      const mEnd = mStart + duration;
      const startHhMm = `${pad2(Math.floor(mStart / 60))}:${pad2(mStart % 60)}`;
      const endHhMm = `${pad2(Math.floor(mEnd / 60))}:${pad2(mEnd % 60)}`;

      const slotStartIso = `${dateStr}T${startHhMm}:00.000Z`;
      const slotEndIso = `${dateStr}T${endHhMm}:00.000Z`;
      const slotStartMs = Date.parse(slotStartIso);
      const slotEndMs = Date.parse(slotEndIso);

      let requiredAvailableCount = 0;
      let optionalAvailableCount = 0;
      const missingParticipants: SlotRecommendation['missingParticipants'] = [];
      const flags: string[] = [];

      const evaluateUser = (userId: string, isRequired: boolean) => {
        // 1. Check overlapping scheduled meetings
        const conflict = existingMeetings.find((em) => {
          if (em.userId !== userId) return false;
          const es = Date.parse(em.scheduledStartTime);
          const ee = Date.parse(em.scheduledEndTime);
          return slotStartMs < ee && slotEndMs > es;
        });

        if (conflict) {
          missingParticipants.push({
            userId,
            name: userNameMap.get(userId) ?? 'Faculty Member',
            required: isRequired,
            reason: `Overlaps with "${conflict.title}"`,
          });
          return false;
        }

        // 2. Check explicit blocked availability (date-specific or recurring day)
        const userAvail = availRows.filter((a) => a.userId === userId);
        const blocked = userAvail.find((a) => {
          if (a.slotType !== 'blocked') return false;
          const matchesDate =
            a.specificDate === dateStr || (a.specificDate === null && a.dayOfWeek === dow);
          if (!matchesDate) return false;
          const bStart = toMinutes(a.startTime);
          const bEnd = toMinutes(a.endTime);
          return mStart < bEnd && mEnd > bStart;
        });

        if (blocked) {
          missingParticipants.push({
            userId,
            name: userNameMap.get(userId) ?? 'Faculty Member',
            required: isRequired,
            reason: blocked.note ? `Blocked: ${blocked.note}` : 'Marked unavailable',
          });
          return false;
        }

        // 3. Check if within declared available windows (if user has declared windows)
        const declaredAvailable = userAvail.filter((a) => a.slotType === 'available');
        if (declaredAvailable.length > 0) {
          const covers = declaredAvailable.some((a) => {
            const matchesDate =
              a.specificDate === dateStr || (a.specificDate === null && a.dayOfWeek === dow);
            if (!matchesDate) return false;
            return mStart >= toMinutes(a.startTime) && mEnd <= toMinutes(a.endTime);
          });
          if (!covers) {
            missingParticipants.push({
              userId,
              name: userNameMap.get(userId) ?? 'Faculty Member',
              required: isRequired,
              reason: 'Outside declared availability hours',
            });
            return false;
          }
        }

        return true;
      };

      for (const uid of input.requiredUserIds) {
        if (evaluateUser(uid, true)) requiredAvailableCount++;
      }
      for (const uid of input.optionalUserIds) {
        if (input.requiredUserIds.includes(uid)) continue;
        if (evaluateUser(uid, false)) optionalAvailableCount++;
      }

      const requiredTotal = input.requiredUserIds.length;
      const optionalTotal = input.optionalUserIds.filter(
        (id) => !input.requiredUserIds.includes(id)
      ).length;

      const totalWeight = requiredTotal * 3 + optionalTotal * 1;
      const earnedWeight = requiredAvailableCount * 3 + optionalAvailableCount * 1;
      const score = totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 100) : 100;

      const totalAvailable = requiredAvailableCount + optionalAvailableCount;
      const meetsQuorum = totalAvailable >= input.minQuorum;

      if (!meetsQuorum) {
        flags.push(`Below minimum quorum (${totalAvailable}/${input.minQuorum})`);
      }
      if (requiredAvailableCount < requiredTotal) {
        flags.push(`${requiredTotal - requiredAvailableCount} required participant(s) unavailable`);
      }

      let recommendationStatus: SlotRecommendation['recommendationStatus'] = 'recommended';
      if (!meetsQuorum || (requiredTotal > 0 && requiredAvailableCount === 0)) {
        recommendationStatus = 'not_recommended';
      } else if (requiredAvailableCount < requiredTotal || optionalAvailableCount < optionalTotal) {
        recommendationStatus = 'partial';
      }

      results.push({
        startTime: slotStartIso,
        endTime: slotEndIso,
        score,
        requiredAvailableCount,
        requiredTotal,
        optionalAvailableCount,
        optionalTotal,
        meetsQuorum,
        recommendationStatus,
        missingParticipants,
        flags,
      });
    }
  }

  return results
    .sort((a, b) => {
      if (a.meetsQuorum !== b.meetsQuorum) return a.meetsQuorum ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      return a.startTime.localeCompare(b.startTime);
    })
    .slice(0, 12);
}
