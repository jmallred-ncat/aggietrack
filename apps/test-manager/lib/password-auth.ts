import { scrypt, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { getPrisma } from "./prisma";

const scryptAsync = promisify(scrypt);

export type PasswordLogin = {
  username: string;
  name: string;
  passwordHash: string;
  role: string;
};

const MAX_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

const attemptStore = new Map<string, { count: number; lockedUntil: number | null }>();

function getLockKey(username: string, ip: string) {
  return `${username}:${ip}`;
}

export function isLockedOut(username: string, ip: string): boolean {
  const key = getLockKey(username, ip);
  const record = attemptStore.get(key);
  if (!record || !record.lockedUntil) return false;
  if (Date.now() < record.lockedUntil) return true;
  attemptStore.delete(key);
  return false;
}

export function recordFailedAttempt(username: string, ip: string): void {
  const key = getLockKey(username, ip);
  const record = attemptStore.get(key) || { count: 0, lockedUntil: null };
  record.count += 1;
  if (record.count >= MAX_ATTEMPTS) {
    record.lockedUntil = Date.now() + LOCKOUT_DURATION_MS;
  }
  attemptStore.set(key, record);
}

export function clearFailedAttempts(username: string, ip: string): void {
  const key = getLockKey(username, ip);
  attemptStore.delete(key);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derivedKey = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derivedKey.toString("hex")}`;
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const [salt, key] = hash.split(":");
  if (!salt || !key) return false;
  const keyBuffer = Buffer.from(key, "hex");
  const derivedKey = (await scryptAsync(password, salt, 64)) as Buffer;
  if (keyBuffer.length !== derivedKey.length) return false;
  return timingSafeEqual(keyBuffer, derivedKey);
}

export function getPasswordLogins(): PasswordLogin[] {
  const env = process.env.TM_PASSWORD_LOGINS;
  if (!env || env.trim() === "") return [];
  try {
    const parsed = JSON.parse(env);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is PasswordLogin => {
      return (
        typeof item === "object" &&
        item !== null &&
        typeof item.username === "string" &&
        typeof item.name === "string" &&
        typeof item.passwordHash === "string" &&
        typeof item.role === "string"
      );
    });
  } catch {
    return [];
  }
}

export function getPasswordLoginByUsername(username: string): PasswordLogin | null {
  const logins = getPasswordLogins();
  return logins.find((login) => login.username === username) || null;
}

export async function authenticateWithPassword(
  username: string,
  password: string,
  ip: string
): Promise<{ success: false; error: string } | { success: true; login: PasswordLogin }> {
  if (isLockedOut(username, ip)) {
    return { success: false, error: "Too many failed attempts. Try again in 15 minutes." };
  }

  const login = getPasswordLoginByUsername(username);
  if (!login) {
    recordFailedAttempt(username, ip);
    return { success: false, error: "Invalid username or password." };
  }

  const valid = await verifyPassword(password, login.passwordHash);
  if (!valid) {
    recordFailedAttempt(username, ip);
    return { success: false, error: "Invalid username or password." };
  }

  clearFailedAttempts(username, ip);
  return { success: true, login };
}

export async function ensurePasswordUser(login: PasswordLogin) {
  const db = getPrisma();
  const email = `${login.username}@users.test.aggietrack.space`;
  
  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    if (!existing.emailVerified) {
      await db.user.update({
        where: { email },
        data: { emailVerified: true, name: login.name, role: login.role },
      });
    }
    return existing;
  }

  return db.user.create({
    data: {
      id: randomBytes(16).toString("hex"),
      email,
      name: login.name,
      emailVerified: true,
      role: login.role,
    },
  });
}
