import assert from "node:assert/strict";
import { test } from "node:test";

/**
 * Reproduction test for T-53: Riley's credits dropped from 92 to 70 after
 * adding a course to a plan and registering.
 * 
 * Skips when DATABASE_URL is unset.
 */
test(
  "Riley: adding in-progress course should not reduce earned credits",
  { skip: process.env.DATABASE_URL ? false : "DATABASE_URL is not set" },
  async () => {
    process.env.VERCEL_ENV = "preview";
    process.env.TEST_STUDENT_PASSWORD = "test-password-12345678";
    process.env.TEST_STUDENT_RESET_SECRET = "test-secret-for-testing";

    const { prisma } = await import("./prisma");
    const { resetTestStudent } = await import("./test-student-accounts");
    const { computeDegreeProgress } = await import("./degree-progress");

    const secret = process.env.TEST_STUDENT_RESET_SECRET;
    const request = new Request("http://localhost:3000/api/test-students/reset", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email: "it.late@example.test" }),
    });

    try {
      // Reset Riley to baseline (92 credits, 76.7%)
      await resetTestStudent(request, "it.late@example.test");

      const riley = await prisma.user.findUniqueOrThrow({
        where: { email: "it.late@example.test" },
        include: { studentProfile: true },
      });
      const studentId = riley.studentProfile!.id;

      // Verify baseline
      const baseline = await computeDegreeProgress(studentId);
      assert.equal(baseline.earnedCredits, 92, "Riley should start with 92 credits");

      // Find a course to add (CST 460)
      const cst460 = await prisma.course.findFirstOrThrow({
        where: { subject: "CST", number: "460" },
      });

      // Find a future term
      const futureTerm = await prisma.academicTerm.findFirstOrThrow({
        where: { season: { in: ["FALL", "SPRING"] } },
        orderBy: { startsOn: "desc" },
      });

      // Create a plan
      const plan = await prisma.plannedTerm.create({
        data: {
          studentId,
          termId: futureTerm.id,
          status: "DRAFT",
          courses: {
            create: { courseId: cst460.id },
          },
        },
      });

      // Submit the plan
      await prisma.plannedTerm.update({
        where: { id: plan.id },
        data: { status: "SUBMITTED" },
      });

      // Approve the plan (this calls recordCoursesInProgress)
      const { recordCoursesInProgress } = await import("./transcript-write");
      await prisma.$transaction(async (tx) => {
        await recordCoursesInProgress(tx, {
          studentId,
          termId: futureTerm.id,
          courses: [{ courseId: cst460.id, credits: 3 }],
        });
      });

      // Check progress after adding in-progress course
      const afterProgress = await computeDegreeProgress(studentId);

      // The earned credits should still be 92, NOT drop to 70
      assert.equal(
        afterProgress.earnedCredits,
        92,
        `Riley's credits should remain 92, but got ${afterProgress.earnedCredits}`
      );

      // Clean up
      await prisma.transcriptEntry.deleteMany({ where: { studentId } });
      await prisma.plannedTerm.deleteMany({ where: { studentId } });
    } finally {
      await prisma.$disconnect();
    }
  },
);
