import { prisma } from "./prisma";
import { testStudentByEmail } from "./test-students";

const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseTestClockDate(value: unknown): { ok: true; date: Date | null } | { ok: false; error: string } {
  if (value == null || value === "") return { ok: true, date: null };
  if (typeof value !== "string") return { ok: false, error: "Use a date like 2026-02-15." };
  const match = datePattern.exec(value);
  if (!match) return { ok: false, error: "Use a date like 2026-02-15." };
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return { ok: false, error: "Use a date like 2026-02-15." };
  }
  return { ok: true, date };
}

export function formatTestClockDate(date: Date) {
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}-${day}`;
}

/**
 * The date the signed-in student should treat as today.
 * A stored clock applies only off production, and only for a test-student account.
 */
export function effectiveNow(input: {
  vercelEnv?: string;
  email?: string | null;
  testClockOn?: Date | null;
  now?: Date;
}) {
  const real = input.now ?? new Date();
  if (input.vercelEnv === "production") return real;
  if (!input.email || !testStudentByEmail(input.email)) return real;
  if (!input.testClockOn) return real;
  return input.testClockOn;
}

export async function studentNow(studentId: string, options?: { vercelEnv?: string; now?: Date }) {
  const row = await prisma.studentProfile.findUnique({
    where: { id: studentId },
    select: { testClockOn: true, user: { select: { email: true } } },
  });
  return effectiveNow({
    vercelEnv: options && "vercelEnv" in options ? options.vercelEnv : process.env.VERCEL_ENV,
    email: row?.user.email,
    testClockOn: row?.testClockOn,
    now: options?.now,
  });
}
