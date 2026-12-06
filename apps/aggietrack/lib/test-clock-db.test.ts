import assert from "node:assert/strict";
import { after, test } from "node:test";
import { prisma } from "./prisma";
import { setTestStudentClock } from "./test-student-accounts";
import { studentNow } from "./test-clock";

const email = "elet.start@example.test";
const secret = "test-secret-for-testing";
const springDay = new Date(Date.UTC(2026, 1, 15, 12, 0, 0));
const real = new Date("2026-12-06T15:00:00.000Z");

function request(clock: string | null) {
  return new Request("http://localhost:3000/api/test-students/clock", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, clock }),
  });
}

after(async () => {
  await prisma.user.deleteMany({ where: { email } });
  await prisma.$disconnect();
});

test("reset puts Drew Ellis on Electronics Technology 2025, and the clock is preview-only", { skip: process.env.DATABASE_URL ? false : "DATABASE_URL is not set" }, async () => {
  process.env.VERCEL_ENV = "preview";
  process.env.TEST_STUDENT_PASSWORD = "test-password-12345678";
  process.env.TEST_STUDENT_RESET_SECRET = secret;

  const { resetTestStudent } = await import("./test-student-accounts");
  const resetRequest = new Request("http://localhost:3000/api/test-students/reset", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email }),
  });
  await resetTestStudent(resetRequest, email);

  const user = await prisma.user.findUniqueOrThrow({
    where: { email },
    include: {
      studentProfile: {
        include: { catalogYear: { include: { program: { select: { shortName: true, name: true, code: true } } } } },
      },
      accounts: { select: { providerId: true, password: true } },
    },
  });
  assert.equal(user.firstName, "Drew");
  assert.equal(user.lastName, "Ellis");
  assert.ok(user.studentProfile);
  assert.equal(user.studentProfile.catalogYear.year, 2025);
  assert.equal(user.studentProfile.catalogYear.program.shortName, "ELET");
  assert.equal(user.studentProfile.catalogYear.program.name, "Electronics Technology");
  assert.equal(user.studentProfile.catalogYear.program.code, "0340");
  assert.equal(user.studentProfile.testClockOn, null);
  assert.equal(user.studentProfile.advisorId, null);
  const transcript = await prisma.transcriptEntry.count({ where: { studentId: user.studentProfile.id } });
  assert.equal(transcript, 0);
  const credential = user.accounts.find((account) => account.providerId === "credential");
  assert.ok(credential?.password);
  assert.equal(credential.password.includes("test-password"), false);

  const saved = await setTestStudentClock(request("2026-02-15"), email, "2026-02-15");
  assert.deepEqual(saved, { email, clock: "2026-02-15" });
  assert.equal((await studentNow(user.studentProfile.id, { vercelEnv: "preview", now: real })).getTime(), springDay.getTime());
  assert.equal((await studentNow(user.studentProfile.id, { vercelEnv: "production", now: real })).getTime(), real.getTime());

  const cleared = await setTestStudentClock(request(null), email, null);
  assert.deepEqual(cleared, { email, clock: null });
  assert.equal((await studentNow(user.studentProfile.id, { vercelEnv: "preview", now: real })).getTime(), real.getTime());

  process.env.VERCEL_ENV = "production";
  await assert.rejects(
    () => setTestStudentClock(request("2026-02-15"), email, "2026-02-15"),
    /not available on the live site/,
  );
});
