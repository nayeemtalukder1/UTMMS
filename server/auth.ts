import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Role, User } from '../src/types.ts';
import { db } from './db.ts';

// In-memory runtime fallback secret when SESSION_SECRET env var is unset
const SIGNING_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

export interface AuthTokenPayload {
  sub: string;
  type: 'session';
  exp: number;
}

export interface RoomTokenPayload {
  sub: string;
  type: 'room';
  meetingId: string;
  roomId: string;
  name: string;
  isHost: boolean;
  waitingRoomEnabled: boolean;
  exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function hashPassword(password: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, storedHash: string, storedSalt: string): boolean {
  const derived = crypto.scryptSync(password, storedSalt, 64);
  const expected = Buffer.from(storedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function signSessionToken(userId: string, ttlSeconds = 60 * 60 * 12): string {
  const payload: AuthTokenPayload = {
    sub: userId,
    type: 'session',
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(crypto.createHmac('sha256', SIGNING_SECRET).update(encoded).digest());
  return `${encoded}.${sig}`;
}

export function signRoomToken(
  params: Omit<RoomTokenPayload, 'type' | 'exp'>,
  ttlSeconds = 60 * 60 * 3
): string {
  const payload: RoomTokenPayload = {
    ...params,
    type: 'room',
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(crypto.createHmac('sha256', SIGNING_SECRET).update(encoded).digest());
  return `${encoded}.${sig}`;
}

export function verifySignedToken<T extends { exp: number; type: string }>(
  token: string,
  expectedType: 'session' | 'room'
): T | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', SIGNING_SECRET).update(encoded).digest()
    );
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }
    const payload = JSON.parse(base64UrlDecode(encoded)) as T;
    if (!payload || payload.type !== expectedType) return null;
    if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

interface RawUserRow {
  id: string;
  name: string;
  email: string;
  passwordHash: string | null;
  rolesJson: string;
  facultyId: string | null;
  facultyName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  designation: string;
  avatarUrl: string | null;
  isActive: number;
  createdAt: string;
}

export function mapUserRow(row: RawUserRow): User {
  let roles: Role[] = ['teacher'];
  try {
    roles = JSON.parse(row.rolesJson) as Role[];
  } catch {
    roles = ['teacher'];
  }
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    roles,
    facultyId: row.facultyId,
    facultyName: row.facultyName,
    departmentId: row.departmentId,
    departmentName: row.departmentName,
    designation: row.designation,
    avatarUrl: row.avatarUrl,
    isActive: row.isActive === 1,
    hasPassword: Boolean(row.passwordHash),
    createdAt: row.createdAt,
  };
}

export function getUserById(userId: string): User | null {
  const row = db
    .prepare(
      `SELECT u.*, f.name as facultyName, d.name as departmentName
       FROM users u
       LEFT JOIN faculties f ON u.facultyId = f.id
       LEFT JOIN departments d ON u.departmentId = d.id
       WHERE u.id = ?`
    )
    .get(userId) as RawUserRow | undefined;
  return row ? mapUserRow(row) : null;
}

export interface AuthenticatedRequest extends Request {
  user?: User;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const payload = verifySignedToken<AuthTokenPayload>(token, 'session');
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }
  const user = getUserById(payload.sub);
  if (!user || !user.isActive) {
    res.status(401).json({ error: 'User account inactive or not found' });
    return;
  }
  req.user = user;
  next();
}

export function hasAnyRole(user: User, allowed: Role[]): boolean {
  return user.roles.some((r) => allowed.includes(r));
}

export function requireRoles(...allowed: Role[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!hasAnyRole(req.user, allowed)) {
      res.status(403).json({ error: 'Insufficient role permissions for this operation' });
      return;
    }
    next();
  };
}
