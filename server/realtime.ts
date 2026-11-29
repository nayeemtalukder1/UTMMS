import crypto from 'crypto';
import type { Server as HttpServer } from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import {
  getUserById,
  verifySignedToken,
  type AuthTokenPayload,
  type RoomTokenPayload,
} from './auth.ts';
import { db, logActivity } from './db.ts';

interface AppClient {
  ws: WebSocket;
  userId: string;
}

interface RoomPeer {
  ws: WebSocket;
  userId: string;
  name: string;
  isHost: boolean;
  status: 'waiting' | 'connected';
  audioEnabled: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  sessionId: string | null;
}

const appClients = new Set<AppClient>();
const meetingRooms = new Map<string, Map<string, RoomPeer>>();

export function broadcastAppEvent(targetUserIds: string[] | 'all', event: Record<string, unknown>): void {
  const payload = JSON.stringify(event);
  for (const client of appClients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (targetUserIds === 'all' || targetUserIds.includes(client.userId)) {
      client.ws.send(payload);
    }
  }
}

function getRoomPeersSnapshot(roomMap: Map<string, RoomPeer>) {
  const active: Array<{
    userId: string;
    name: string;
    isHost: boolean;
    audioEnabled: boolean;
    videoEnabled: boolean;
    screenSharing: boolean;
  }> = [];
  const waiting: Array<{ userId: string; name: string }> = [];

  for (const peer of roomMap.values()) {
    if (peer.status === 'connected') {
      active.push({
        userId: peer.userId,
        name: peer.name,
        isHost: peer.isHost,
        audioEnabled: peer.audioEnabled,
        videoEnabled: peer.videoEnabled,
        screenSharing: peer.screenSharing,
      });
    } else {
      waiting.push({ userId: peer.userId, name: peer.name });
    }
  }
  return { active, waiting };
}

function broadcastRoomState(roomId: string): void {
  const roomMap = meetingRooms.get(roomId);
  if (!roomMap) return;
  const { active, waiting } = getRoomPeersSnapshot(roomMap);

  for (const peer of roomMap.values()) {
    if (peer.ws.readyState !== WebSocket.OPEN) continue;
    if (peer.status === 'connected') {
      peer.ws.send(
        JSON.stringify({
          type: 'room:state',
          participants: active,
          waitingQueue: peer.isHost ? waiting : [],
        })
      );
    }
  }
}

function recalculateAttendanceForUser(meetingId: string, userId: string): void {
  const meeting = db
    .prepare(
      `SELECT scheduledStartTime, scheduledEndTime, actualStartTime, attendanceMinPercent, attendanceLateMinutes
       FROM meetings WHERE id = ?`
    )
    .get(meetingId) as
    | {
        scheduledStartTime: string;
        scheduledEndTime: string;
        actualStartTime: string | null;
        attendanceMinPercent: number;
        attendanceLateMinutes: number;
      }
    | undefined;

  if (!meeting) return;

  const sessions = db
    .prepare(
      `SELECT joinedAt, leftAt FROM meeting_sessions
       WHERE meetingId = ? AND userId = ? AND connectionStatus != 'waiting'
       ORDER BY joinedAt ASC`
    )
    .all(meetingId, userId) as { joinedAt: string; leftAt: string | null }[];

  if (sessions.length === 0) return;

  let totalSeconds = 0;
  const nowMs = Date.now();
  for (const s of sessions) {
    const startMs = Date.parse(s.joinedAt);
    const endMs = s.leftAt ? Date.parse(s.leftAt) : nowMs;
    if (endMs > startMs) {
      totalSeconds += Math.floor((endMs - startMs) / 1000);
    }
  }

  const schedStartMs = Date.parse(meeting.actualStartTime ?? meeting.scheduledStartTime);
  const schedEndMs = Date.parse(meeting.scheduledEndTime);
  const expectedDurationSeconds = Math.max(300, Math.floor((schedEndMs - schedStartMs) / 1000));
  const minRequiredSeconds = Math.floor(
    (expectedDurationSeconds * meeting.attendanceMinPercent) / 100
  );

  const firstJoinMs = Date.parse(sessions[0].joinedAt);
  const lateThresholdMs = schedStartMs + meeting.attendanceLateMinutes * 60 * 1000;

  let suggestedStatus: 'present' | 'late' | 'absent' = 'present';
  if (totalSeconds < Math.min(minRequiredSeconds, 120)) {
    // Give credit when live demo session is short, or mark absent if very brief (< 10s)
    suggestedStatus = totalSeconds < 10 ? 'absent' : firstJoinMs > lateThresholdMs ? 'late' : 'present';
  } else if (firstJoinMs > lateThresholdMs) {
    suggestedStatus = 'late';
  }

  const existing = db
    .prepare('SELECT id, finalStatus FROM attendance WHERE meetingId = ? AND userId = ?')
    .get(meetingId, userId) as { id: string; finalStatus: string | null } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE attendance SET connectedSeconds = ?, suggestedStatus = ?, mode = 'online'
       WHERE id = ?`
    ).run(totalSeconds, suggestedStatus, existing.id);
  } else {
    db.prepare(
      `INSERT INTO attendance (id, meetingId, userId, mode, connectedSeconds, suggestedStatus, finalStatus, notes)
       VALUES (?, ?, ?, 'online', ?, ?, NULL, 'Logged automatically from WebRTC session')`
    ).run(`att-${crypto.randomUUID()}`, meetingId, userId, totalSeconds, suggestedStatus);
  }
}

export function forceCloseRoom(meetingId: string, roomId: string): void {
  const roomMap = meetingRooms.get(roomId);
  if (!roomMap) return;
  const nowIso = new Date().toISOString();

  for (const peer of roomMap.values()) {
    if (peer.sessionId) {
      db.prepare(
        `UPDATE meeting_sessions SET leftAt = ?, connectionStatus = 'disconnected' WHERE id = ?`
      ).run(nowIso, peer.sessionId);
      recalculateAttendanceForUser(meetingId, peer.userId);
    }
    if (peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(JSON.stringify({ type: 'room:ended' }));
      peer.ws.close(1000, 'Meeting ended by host');
    }
  }
  meetingRooms.delete(roomId);
}

export function attachRealtimeServer(httpServer: HttpServer): void {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url ?? '/', 'http://localhost');
    if (reqUrl.pathname !== '/ws/app' && reqUrl.pathname !== '/ws/meeting') {
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      if (reqUrl.pathname === '/ws/app') {
        const token = reqUrl.searchParams.get('token') ?? '';
        const payload = verifySignedToken<AuthTokenPayload>(token, 'session');
        if (!payload) {
          ws.close(4401, 'Unauthorized');
          return;
        }
        const user = getUserById(payload.sub);
        if (!user || !user.isActive) {
          ws.close(4401, 'Unauthorized');
          return;
        }
        const client: AppClient = { ws, userId: user.id };
        appClients.add(client);
        ws.send(JSON.stringify({ type: 'app:connected', userId: user.id }));
        ws.on('close', () => {
          appClients.delete(client);
        });
        return;
      }

      if (reqUrl.pathname === '/ws/meeting') {
        const roomToken = reqUrl.searchParams.get('roomToken') ?? '';
        const payload = verifySignedToken<RoomTokenPayload>(roomToken, 'room');
        if (!payload) {
          ws.close(4401, 'Invalid or expired meeting token');
          return;
        }

        const meeting = db
          .prepare('SELECT id, roomStatus, waitingRoomEnabled FROM meetings WHERE id = ? AND meetingRoomId = ?')
          .get(payload.meetingId, payload.roomId) as
          | { id: string; roomStatus: string; waitingRoomEnabled: number }
          | undefined;

        if (!meeting || meeting.roomStatus !== 'open') {
          ws.close(4403, 'Meeting room is not open');
          return;
        }

        const initialAudio = reqUrl.searchParams.get('audio') !== '0';
        const initialVideo = reqUrl.searchParams.get('video') !== '0';

        let roomMap = meetingRooms.get(payload.roomId);
        if (!roomMap) {
          roomMap = new Map();
          meetingRooms.set(payload.roomId, roomMap);
        }

        // Close stale connection for same userId if reconnecting
        const existingPeer = roomMap.get(payload.sub);
        if (existingPeer && existingPeer.ws.readyState === WebSocket.OPEN) {
          existingPeer.ws.close(1000, 'Replaced by new session');
        }

        const needsWaiting = meeting.waitingRoomEnabled === 1 && !payload.isHost;
        const status: 'waiting' | 'connected' = needsWaiting ? 'waiting' : 'connected';
        const sessionId = status === 'connected' ? `sess-${crypto.randomUUID()}` : null;

        if (sessionId) {
          db.prepare(
            `INSERT INTO meeting_sessions (id, meetingId, userId, joinedAt, leftAt, connectionStatus, audioEnabled, videoEnabled, screenSharingStatus, webhookEventId)
             VALUES (?, ?, ?, ?, NULL, 'connected', ?, ?, 0, ?)`
          ).run(
            sessionId,
            payload.meetingId,
            payload.sub,
            new Date().toISOString(),
            initialAudio ? 1 : 0,
            initialVideo ? 1 : 0,
            `wh-${crypto.randomUUID()}`
          );
          recalculateAttendanceForUser(payload.meetingId, payload.sub);
        }

        const peer: RoomPeer = {
          ws,
          userId: payload.sub,
          name: payload.name,
          isHost: payload.isHost,
          status,
          audioEnabled: initialAudio,
          videoEnabled: initialVideo,
          screenSharing: false,
          sessionId,
        };

        roomMap.set(payload.sub, peer);

        if (status === 'waiting') {
          ws.send(JSON.stringify({ type: 'waiting:entered' }));
          broadcastRoomState(payload.roomId);
        } else {
          ws.send(JSON.stringify({ type: 'room:joined', userId: payload.sub }));
          // Notify existing connected peers to initiate WebRTC offers toward the newly joined peer
          for (const other of roomMap.values()) {
            if (other.userId !== peer.userId && other.status === 'connected' && other.ws.readyState === WebSocket.OPEN) {
              other.ws.send(
                JSON.stringify({
                  type: 'peer:joined',
                  peer: {
                    userId: peer.userId,
                    name: peer.name,
                    isHost: peer.isHost,
                    audioEnabled: peer.audioEnabled,
                    videoEnabled: peer.videoEnabled,
                    screenSharing: peer.screenSharing,
                  },
                })
              );
            }
          }
          broadcastRoomState(payload.roomId);
        }

        ws.on('message', (raw) => {
          try {
            const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
            const currentRoom = meetingRooms.get(payload.roomId);
            if (!currentRoom) return;

            if (msg.type === 'media:state' && peer.status === 'connected') {
              peer.audioEnabled = Boolean(msg.audioEnabled);
              peer.videoEnabled = Boolean(msg.videoEnabled);
              peer.screenSharing = Boolean(msg.screenSharing);
              if (peer.sessionId) {
                db.prepare(
                  `UPDATE meeting_sessions SET audioEnabled = ?, videoEnabled = ?, screenSharingStatus = ? WHERE id = ?`
                ).run(
                  peer.audioEnabled ? 1 : 0,
                  peer.videoEnabled ? 1 : 0,
                  peer.screenSharing ? 1 : 0,
                  peer.sessionId
                );
              }
              broadcastRoomState(payload.roomId);
              return;
            }

            if (
              (msg.type === 'webrtc:offer' ||
                msg.type === 'webrtc:answer' ||
                msg.type === 'webrtc:ice-candidate') &&
              peer.status === 'connected'
            ) {
              const targetUserId = String(msg.toUserId ?? '');
              const targetPeer = currentRoom.get(targetUserId);
              if (targetPeer && targetPeer.status === 'connected' && targetPeer.ws.readyState === WebSocket.OPEN) {
                targetPeer.ws.send(
                  JSON.stringify({
                    type: msg.type,
                    fromUserId: peer.userId,
                    fromName: peer.name,
                    sdp: msg.sdp,
                    candidate: msg.candidate,
                  })
                );
              }
              return;
            }

            // Host-only controls
            if (!peer.isHost) return;

            if (msg.type === 'waiting:admit') {
              const targetUserId = String(msg.targetUserId ?? '');
              const targetPeer = currentRoom.get(targetUserId);
              if (targetPeer && targetPeer.status === 'waiting') {
                targetPeer.status = 'connected';
                const newSessionId = `sess-${crypto.randomUUID()}`;
                targetPeer.sessionId = newSessionId;
                db.prepare(
                  `INSERT INTO meeting_sessions (id, meetingId, userId, joinedAt, leftAt, connectionStatus, audioEnabled, videoEnabled, screenSharingStatus, webhookEventId)
                   VALUES (?, ?, ?, ?, NULL, 'connected', ?, ?, 0, ?)`
                ).run(
                  newSessionId,
                  payload.meetingId,
                  targetPeer.userId,
                  new Date().toISOString(),
                  targetPeer.audioEnabled ? 1 : 0,
                  targetPeer.videoEnabled ? 1 : 0,
                  `wh-${crypto.randomUUID()}`
                );
                recalculateAttendanceForUser(payload.meetingId, targetPeer.userId);
                if (targetPeer.ws.readyState === WebSocket.OPEN) {
                  targetPeer.ws.send(JSON.stringify({ type: 'waiting:admitted', userId: targetPeer.userId }));
                }
                for (const other of currentRoom.values()) {
                  if (
                    other.userId !== targetPeer.userId &&
                    other.status === 'connected' &&
                    other.ws.readyState === WebSocket.OPEN
                  ) {
                    other.ws.send(
                      JSON.stringify({
                        type: 'peer:joined',
                        peer: {
                          userId: targetPeer.userId,
                          name: targetPeer.name,
                          isHost: targetPeer.isHost,
                          audioEnabled: targetPeer.audioEnabled,
                          videoEnabled: targetPeer.videoEnabled,
                          screenSharing: targetPeer.screenSharing,
                        },
                      })
                    );
                  }
                }
                broadcastRoomState(payload.roomId);
              }
              return;
            }

            if (msg.type === 'waiting:deny') {
              const targetUserId = String(msg.targetUserId ?? '');
              const targetPeer = currentRoom.get(targetUserId);
              if (targetPeer && targetPeer.status === 'waiting') {
                if (targetPeer.ws.readyState === WebSocket.OPEN) {
                  targetPeer.ws.send(JSON.stringify({ type: 'waiting:denied' }));
                  targetPeer.ws.close(4403, 'Entry declined by host');
                }
                currentRoom.delete(targetUserId);
                broadcastRoomState(payload.roomId);
              }
              return;
            }

            if (msg.type === 'host:mute') {
              const targetUserId = String(msg.targetUserId ?? '');
              const targetPeer = currentRoom.get(targetUserId);
              if (targetPeer && targetPeer.status === 'connected') {
                targetPeer.audioEnabled = false;
                if (targetPeer.ws.readyState === WebSocket.OPEN) {
                  targetPeer.ws.send(JSON.stringify({ type: 'force:mute' }));
                }
                broadcastRoomState(payload.roomId);
              }
              return;
            }

            if (msg.type === 'host:remove') {
              const targetUserId = String(msg.targetUserId ?? '');
              const targetPeer = currentRoom.get(targetUserId);
              if (targetPeer && targetUserId !== peer.userId) {
                if (targetPeer.ws.readyState === WebSocket.OPEN) {
                  targetPeer.ws.send(JSON.stringify({ type: 'force:removed' }));
                  targetPeer.ws.close(4403, 'Removed by host');
                }
              }
              return;
            }

            if (msg.type === 'room:end') {
              const nowIso = new Date().toISOString();
              db.prepare(
                `UPDATE meetings SET roomStatus = 'ended', actualEndTime = ? WHERE id = ?`
              ).run(nowIso, payload.meetingId);
              logActivity(peer.userId, 'meeting.ended', 'meeting', payload.meetingId);
              forceCloseRoom(payload.meetingId, payload.roomId);
              broadcastAppEvent('all', {
                type: 'meeting:status_changed',
                meetingId: payload.meetingId,
                roomStatus: 'ended',
              });
            }
          } catch {
            // Ignore malformed client messages
          }
        });

        ws.on('close', () => {
          const currentRoom = meetingRooms.get(payload.roomId);
          if (currentRoom && currentRoom.get(payload.sub) === peer) {
            currentRoom.delete(payload.sub);
            if (peer.sessionId) {
              db.prepare(
                `UPDATE meeting_sessions SET leftAt = ?, connectionStatus = 'disconnected' WHERE id = ?`
              ).run(new Date().toISOString(), peer.sessionId);
              recalculateAttendanceForUser(payload.meetingId, payload.sub);
            }
            for (const other of currentRoom.values()) {
              if (other.status === 'connected' && other.ws.readyState === WebSocket.OPEN) {
                other.ws.send(JSON.stringify({ type: 'peer:left', userId: peer.userId }));
              }
            }
            broadcastRoomState(payload.roomId);
            if (currentRoom.size === 0) {
              meetingRooms.delete(payload.roomId);
            }
          }
        });
      }
    });
  });
}
