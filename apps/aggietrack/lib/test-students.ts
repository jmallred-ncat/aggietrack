import { StudentStanding } from "./generated/prisma/client";
import { timingSafeEqual } from "node:crypto";
import { academicTerms } from "../prisma/seed/academic-terms";
import { elet2025 } from "../prisma/seed/elet-2025";
import { info2025 } from "../prisma/seed/info-2025";
import type { PlaceholderSeed } from "../prisma/seed/curriculum";

export type TestStudent = {
  email: string;
  firstName: string;
  lastName: string;
  standing: StudentStanding;
  /** Handbook terms that are already complete. Zero means the student has no prior coursework. */
  through: number;
  /** Catalog program. Information Technology when omitted. */
  program?: "INFO" | "ELET";
};

export type TestAdvisor = {
  email: string;
  firstName: string;
  lastName: string;
  role: "ADVISOR";
};

export type FrozenCourse = {
  subject: string;
  number: string;
  sequence: number;
  slot: string | null;
  requiresLab: boolean;
};

/** One catalog course per open handbook slot. A repeated slot in the same term takes the next course. */
const fillers: Record<string, { subject: string; number: string }[]> = {
  "1|Global Awareness|false": [{ subject: "HIST", number: "207" }],
  "3|Social/Behavioral Sciences|false": [{ subject: "PSYC", number: "101" }],
  "3|Scientific Reasoning|true": [{ subject: "BIOL", number: "100" }],
  "4|Scientific Reasoning|false": [{ subject: "ASME", number: "234" }],
  "4|African American Studies|false": [{ subject: "LIBS", number: "202" }],
  "5|Technical Electives|false": [{ subject: "CST", number: "250" }],
  "6|Technical Electives|false": [{ subject: "CST", number: "355" }],
  "7|Management Electives|false": [{ subject: "MGMT", number: "201" }],
  "7|Free Electives|false": [{ subject: "ENGL", number: "200" }],
  "8|Management Electives|false": [{ subject: "MGMT", number: "221" }],
  "8|Technical Electives|false": [{ subject: "CST", number: "305" }, { subject: "CST", number: "306" }],
  "8|Free Electives|false": [{ subject: "ECON", number: "200" }],
};

export const testStudents: TestStudent[] = [
  // Zero credits (as required)
  { email: "it.start@example.test", firstName: "Avery", lastName: "Cole", standing: StudentStanding.FRESHMAN, through: 0 },
  
  // Standard progress scenarios
  { email: "it.mid@example.test", firstName: "Jordan", lastName: "Hale", standing: StudentStanding.JUNIOR, through: 4 },
  { email: "it.late@example.test", firstName: "Riley", lastName: "Brooks", standing: StudentStanding.SENIOR, through: 6 },
  
  // Realistic retake scenarios (only after F, W, or D below-min)
  { email: "it.retake-f-to-pass@example.test", firstName: "Taylor", lastName: "Morgan", standing: StudentStanding.SOPHOMORE, through: 2 },
  { email: "it.retake-c-to-a@example.test", firstName: "Casey", lastName: "Parker", standing: StudentStanding.SOPHOMORE, through: 2 },
  { email: "it.diverse-grades@example.test", firstName: "Alex", lastName: "Rivera", standing: StudentStanding.JUNIOR, through: 3 },
  { email: "it.over-credits@example.test", firstName: "Morgan", lastName: "Lee", standing: StudentStanding.SENIOR, through: 8 },

  // Electronics Technology, no prior coursework
  { email: "elet.start@example.test", firstName: "Drew", lastName: "Ellis", standing: StudentStanding.FRESHMAN, through: 0, program: "ELET" },
];

export const testAdvisors: TestAdvisor[] = [
  { email: "advisor.1@example.test", firstName: "Sarah", lastName: "Martinez", role: "ADVISOR" },
  { email: "advisor.2@example.test", firstName: "Michael", lastName: "Chen", role: "ADVISOR" },
];

export const sarahMartinezEmail = "advisor.1@example.test";
export const michaelChenEmail = "advisor.2@example.test";

/** Avery, Jordan, and Riley. */
export const studentsAssignedToSarah = [
  "it.start@example.test",
  "it.mid@example.test",
  "it.late@example.test",
] as const;

/** Taylor Morgan. */
export const studentsAssignedToMichael = [
  "it.retake-f-to-pass@example.test",
] as const;

export function assignedAdvisorEmail(studentEmail: string) {
  const normalized = studentEmail.trim().toLowerCase();
  if ((studentsAssignedToSarah as readonly string[]).includes(normalized)) {
    return sarahMartinezEmail;
  }
  if ((studentsAssignedToMichael as readonly string[]).includes(normalized)) {
    return michaelChenEmail;
  }
  return null;
}

export type FixtureCourse = { subject: string; number: string };

/**
 * Jordan Hale's submitted plan for the next fall or spring.
 * His transcript already includes terms 1–4, and term 4 is in progress.
 * CST 325, CST 329, and CST 339 are offered in fall and summer, so a spring plan
 * uses the spring-offered term 5 courses plus spring term 6 major courses.
 * CST 250 is offered in spring and summer, so a fall plan uses CST 305, the next
 * technical elective that does not require a course Jordan has not taken.
 */
export const jordanSubmittedCourses: Record<"FALL" | "SPRING", FixtureCourse[]> = {
  SPRING: [
    { subject: "MATH", number: "224" },
    { subject: "CST", number: "250" },
    { subject: "CST", number: "315" },
    { subject: "CST", number: "317" },
  ],
  FALL: [
    { subject: "CST", number: "325" },
    { subject: "CST", number: "329" },
    { subject: "CST", number: "339" },
    { subject: "MATH", number: "224" },
    { subject: "CST", number: "305" },
  ],
};

/** The next fall or spring that has not started. That is the term a student can submit for approval. */
export function nextRegistrationTerm(now = new Date()) {
  const upcoming = academicTerms
    .filter((term) => (term.season === "FALL" || term.season === "SPRING") && term.startsOn.getTime() > now.getTime())
    .sort((a, b) => a.startsOn.getTime() - b.startsOn.getTime());
  const next = upcoming[0];
  if (!next || (next.season !== "FALL" && next.season !== "SPRING")) {
    throw new Error("No upcoming fall or spring term is loaded.");
  }
  return { season: next.season, year: next.year };
}

export function jordanSubmittedPlan(now = new Date()) {
  const term = nextRegistrationTerm(now);
  return { term, courses: jordanSubmittedCourses[term.season] };
}

export function plannedCoursesAfterReset(student: TestStudent, now = new Date()): FixtureCourse[] {
  if (student.email !== "it.mid@example.test") return [];
  return jordanSubmittedPlan(now).courses;
}

export const testAccounts = [...testStudents, ...testAdvisors] as const;

export function testStudentByEmail(email: string) {
  const normalized = email.trim().toLowerCase();
  return testStudents.find(student => student.email === normalized) ?? null;
}

export function testAdvisorByEmail(email: string) {
  const normalized = email.trim().toLowerCase();
  return testAdvisors.find(advisor => advisor.email === normalized) ?? null;
}

export function testAccountByEmail(email: string) {
  const normalized = email.trim().toLowerCase();
  return testAccounts.find(account => account.email === normalized) ?? null;
}

function slotKey(sequence: number, group: string, requiresLab: boolean) {
  return `${sequence}|${group}|${requiresLab}`;
}

function placeholderOf(value: string | PlaceholderSeed): PlaceholderSeed {
  return typeof value === "string" ? { group: value } : value;
}

/** Named handbook courses, plus one eligible course for each open slot, through the frozen term. */
export function frozenCourses(student: TestStudent): FrozenCourse[] {
  const handbook = student.program === "ELET" ? elet2025 : info2025;
  const rows: FrozenCourse[] = [];
  for (const term of handbook.recommended) {
    if (term.sequence > student.through) continue;
    for (const course of term.courses) {
      rows.push({ subject: course.subject, number: course.number, sequence: term.sequence, slot: null, requiresLab: false });
    }
    const taken = new Map<string, number>();
    for (const value of term.placeholders ?? []) {
      const placeholder = placeholderOf(value);
      const requiresLab = placeholder.requiresLab ?? false;
      const key = slotKey(term.sequence, placeholder.group, requiresLab);
      const options = fillers[key];
      const index = taken.get(key) ?? 0;
      const filler = options?.[index];
      if (!filler) throw new Error(`No frozen course for ${placeholder.group} on term ${term.sequence}.`);
      taken.set(key, index + 1);
      rows.push({ ...filler, sequence: term.sequence, slot: placeholder.group, requiresLab });
    }
  }
  return rows;
}

/** Reset restores the frozen transcript. Jordan also gets his submitted next-term plan back. */
export function stateAfterReset(student: TestStudent, now = new Date()) {
  return { transcript: frozenCourses(student), planned: plannedCoursesAfterReset(student, now) };
}

export type TestStudentAccess =
  | { ok: true }
  | { ok: false; status: number; error: string };

export function authorizeTestStudents(input: {
  vercelEnv?: string;
  password?: string;
  expectedSecret?: string;
  providedSecret?: string;
  email?: string;
  requireEmail?: boolean;
}): TestStudentAccess {
  if (input.vercelEnv === "production") {
    return { ok: false, status: 403, error: "Test students are not available on the live site." };
  }
  if (!input.password) {
    return { ok: false, status: 403, error: "Set TEST_STUDENT_PASSWORD before using test students." };
  }
  if (input.password.length < 8) {
    return { ok: false, status: 403, error: "TEST_STUDENT_PASSWORD must be at least 8 characters." };
  }
  if (!input.expectedSecret) {
    return { ok: false, status: 403, error: "Set TEST_STUDENT_RESET_SECRET before using test students." };
  }
  const provided = input.providedSecret ?? "";
  const expected = Buffer.from(input.expectedSecret);
  const actual = Buffer.from(provided);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return { ok: false, status: 401, error: "The reset secret does not match." };
  }
  if (input.requireEmail && !testAccountByEmail(input.email ?? "")) {
    return { ok: false, status: 400, error: "That is not a test account." };
  }
  return { ok: true };
}

export function bearerSecret(header: string | null) {
  const match = header?.match(/^Bearer\s+(\S+)\s*$/i);
  return match?.[1] ?? "";
}
