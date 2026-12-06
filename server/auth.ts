import crypto from 'crypto';
import type Database from 'better-sqlite3';

export interface AuthSession {
  token: string;
  userId: number;
  username: string;
  fullName: string;
  jobTitle: string;
  roleName: 'admin' | 'employee';
  permissions: Record<string, boolean>;
  createdAt: number;
}

const activeSessions = new Map<string, AuthSession>();

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, storedHash: string, storedSalt: string): boolean {
  const { hash } = hashPassword(password, storedSalt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createSession(user: {
  id: number;
  username: string;
  full_name: string;
  job_title: string;
  role_name: 'admin' | 'employee';
  permissions_json: string;
}): AuthSession {
  const token = crypto.randomBytes(32).toString('hex');
  let permissions: Record<string, boolean> = {};
  try {
    permissions = JSON.parse(user.permissions_json);
  } catch {
    permissions = {};
  }
  const session: AuthSession = {
    token,
    userId: user.id,
    username: user.username,
    fullName: user.full_name,
    jobTitle: user.job_title,
    roleName: user.role_name,
    permissions,
    createdAt: Date.now(),
  };
  activeSessions.set(token, session);
  return session;
}

export function getSession(token: string | undefined): AuthSession | null {
  if (!token) return null;
  return activeSessions.get(token) || null;
}

export function revokeSession(token: string | undefined) {
  if (token) {
    activeSessions.delete(token);
  }
}

export function revokeUserSessions(userId: number) {
  for (const [token, session] of activeSessions.entries()) {
    if (session.userId === userId) {
      activeSessions.delete(token);
    }
  }
}

export function clearAllSessions() {
  activeSessions.clear();
}

export function refreshSessionFromDb(db: Database.Database, token: string): AuthSession | null {
  const current = activeSessions.get(token);
  if (!current) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.job_title, u.permissions_json, u.is_active, r.name as role_name
       FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = ?`
    )
    .get(current.userId) as
    | {
        id: number;
        username: string;
        full_name: string;
        job_title: string;
        permissions_json: string;
        is_active: number;
        role_name: 'admin' | 'employee';
      }
    | undefined;

  if (!row || row.is_active !== 1) {
    activeSessions.delete(token);
    return null;
  }

  let permissions: Record<string, boolean> = {};
  try {
    permissions = JSON.parse(row.permissions_json);
  } catch {
    permissions = {};
  }

  current.username = row.username;
  current.fullName = row.full_name;
  current.jobTitle = row.job_title;
  current.roleName = row.role_name;
  current.permissions = permissions;
  return current;
}
