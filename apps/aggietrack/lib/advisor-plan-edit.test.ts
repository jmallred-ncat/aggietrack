import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./prisma";
import { advisorAddCourse, advisorRemoveCourse } from "./advisor-plan-edit";
import { sarahMartinezEmail, michaelChenEmail, studentsAssignedToSarah } from "./test-students";

describe("Advisor plan editing", () => {
    let studentId: string;
    let advisorId: string;
    let unassignedAdvisorId: string;
    let plannedTermId: string;
    let cst130Id: string;
    let cst120Id: string;
    let cst112Id: string;
    let cst122Id: string;
    let termId: string;
    let currentRevision: number;

    before(async () => {
        // Set up test data using seeded accounts (use first student assigned to Sarah)
        const studentEmail = studentsAssignedToSarah[0];
        const student = await prisma.user.findUnique({
            where: { email: studentEmail },
            include: { studentProfile: true },
        });
        assert.ok(student?.studentProfile, `Test student ${studentEmail} not found`);
        studentId = student.studentProfile.id;

        // Find advisors
        const advisor = await prisma.user.findUnique({
            where: { email: sarahMartinezEmail },
        });
        assert.ok(advisor, "Sarah Martinez advisor not found");
        advisorId = advisor.id;

        const unassignedAdvisor = await prisma.user.findUnique({
            where: { email: michaelChenEmail },
        });
        assert.ok(unassignedAdvisor, "Michael Chen advisor not found");
        unassignedAdvisorId = unassignedAdvisor.id;

        // Assign Sarah Martinez as the advisor
        await prisma.studentProfile.update({
            where: { id: studentId },
            data: { advisorId },
        });

        // Find courses
        const cst130 = await prisma.course.findFirst({
            where: { subject: "CST", number: "130" },
        });
        assert.ok(cst130, "CST 130 not found");
        cst130Id = cst130.id;

        const cst120 = await prisma.course.findFirst({
            where: { subject: "CST", number: "120" },
        });
        assert.ok(cst120, "CST 120 not found");
        cst120Id = cst120.id;

        const cst112 = await prisma.course.findFirst({
            where: { subject: "CST", number: "112" },
        });
        assert.ok(cst112, "CST 112 not found");
        cst112Id = cst112.id;

        const cst122 = await prisma.course.findFirst({
            where: { subject: "CST", number: "122" },
        });
        assert.ok(cst122, "CST 122 not found");
        cst122Id = cst122.id;

        // Find Spring 2027 term
        const term = await prisma.academicTerm.findFirst({
            where: { season: "SPRING", year: 2027 },
        });
        assert.ok(term, "Spring 2027 term not found");
        termId = term.id;
    });

    beforeEach(async () => {
        // Clean slate before each test
        if (plannedTermId) {
            await prisma.plannedCourse.deleteMany({
                where: { plannedTermId },
            });
            await prisma.planNote.deleteMany({
                where: { plannedTermId },
            });
            await prisma.plannedTerm.delete({
                where: { id: plannedTermId },
            });
        }

        // Create a fresh draft plan for each test
        const plan = await prisma.plannedTerm.create({
            data: {
                studentId,
                termId,
                status: "DRAFT",
                revision: 0,
            },
        });
        plannedTermId = plan.id;
        currentRevision = 0;
    });

    after(async () => {
        // Final cleanup
        if (plannedTermId) {
            await prisma.plannedCourse.deleteMany({
                where: { plannedTermId },
            }).catch(() => {});
            await prisma.planNote.deleteMany({
                where: { plannedTermId },
            }).catch(() => {});
            await prisma.plannedTerm.delete({
                where: { id: plannedTermId },
            }).catch(() => {});
        }
    });

    it("allows assigned advisor to add a valid course", async () => {
        const result = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst130Id,
                    companionIds: [],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });

        assert.ok(result.success, `Add failed: ${result.success ? "" : result.error}`);
        assert.deepEqual(result.added, [cst130Id]);
        assert.strictEqual(result.revision, 1);

        // Verify course was added
        const courses = await prisma.plannedCourse.findMany({
            where: { plannedTermId },
        });
        assert.strictEqual(courses.length, 1);
        assert.strictEqual(courses[0].courseId, cst130Id);

        // Verify audit note was created
        const notes = await prisma.planNote.findMany({
            where: { plannedTermId },
        });
        assert.strictEqual(notes.length, 1);
        assert.ok(notes[0].body.includes("Advisor added"));
        assert.ok(notes[0].body.includes("CST 130"));
    });

    it("prevents unassigned advisor from adding a course", async () => {
        const result = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId: unassignedAdvisorId,
                    advisorName: "Michael Chen",
                    studentId,
                    plannedTermId,
                    courseId: cst120Id,
                    companionIds: [],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });

        assert.ok(!result.success, "Unassigned advisor should not be able to add course");
        assert.ok(result.error.includes("cannot edit") || result.error.includes("forbidden"));
    });

    it("rejects adding a course with unmet prerequisites", async () => {
        // Try to add CST 112 without CST 120 or MATH 110
        const result = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst112Id,
                    companionIds: [cst122Id],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });

        assert.ok(!result.success, "Should reject course with unmet prerequisites");
        assert.ok(result.violations && result.violations.length > 0);
        
        // Verify no courses were added
        const courses = await prisma.plannedCourse.findMany({
            where: { plannedTermId },
        });
        assert.strictEqual(courses.length, 0);
    });

    it("allows adding a course after prerequisites are met", async () => {
        // First add CST 120 (prerequisite for CST 112)
        const addPrereq = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst120Id,
                    companionIds: [],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });

        assert.ok(addPrereq.success, `Failed to add prerequisite: ${addPrereq.success ? "" : addPrereq.error}`);
        currentRevision = addPrereq.revision;

        // Now try to add CST 112 with its lab CST 122
        const addCourse = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst112Id,
                    companionIds: [cst122Id],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });

        assert.ok(addCourse.success, `Failed to add course after prereq: ${addCourse.success ? "" : addCourse.error}`);
        assert.strictEqual(addCourse.added?.length, 2); // CST 112 and CST 122

        // Verify all courses were added
        const courses = await prisma.plannedCourse.findMany({
            where: { plannedTermId },
        });
        assert.strictEqual(courses.length, 3); // CST 120, CST 112, CST 122
    });

    it("allows assigned advisor to remove a course", async () => {
        // First add a course
        const added = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst130Id,
                    companionIds: [],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });
        assert.ok(added.success);
        currentRevision = added.revision;

        // Now remove it
        const result = await prisma.$transaction(async (tx) => {
            return advisorRemoveCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst130Id,
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
            );
        });

        assert.ok(result.success, `Remove failed: ${result.success ? "" : result.error}`);
        assert.deepEqual(result.removed, [cst130Id]);

        // Verify course was removed
        const courses = await prisma.plannedCourse.findMany({
            where: { plannedTermId },
        });
        assert.strictEqual(courses.length, 0);

        // Verify audit note was created
        const notes = await prisma.planNote.findMany({
            where: { 
                plannedTermId,
                body: { contains: "Advisor removed" },
            },
        });
        assert.strictEqual(notes.length, 1);
        assert.ok(notes[0].body.includes("CST 130"));
    });

    it("prevents unassigned advisor from removing a course", async () => {
        // First add a course
        const added = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst120Id,
                    companionIds: [],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });
        assert.ok(added.success);
        currentRevision = added.revision;

        const result = await prisma.$transaction(async (tx) => {
            return advisorRemoveCourse(
                {
                    advisorId: unassignedAdvisorId,
                    advisorName: "Michael Chen",
                    studentId,
                    plannedTermId,
                    courseId: cst120Id,
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
            );
        });

        assert.ok(!result.success, "Unassigned advisor should not be able to remove course");
        assert.ok(result.error.includes("cannot edit") || result.error.includes("forbidden"));
    });

    it("rejects stale revision number", async () => {
        // Add a course to increment revision
        const added = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst120Id,
                    companionIds: [],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });
        assert.ok(added.success);
        currentRevision = added.revision;

        // Try to remove with stale revision
        try {
            await prisma.$transaction(async (tx) => {
                return advisorRemoveCourse(
                    {
                        advisorId,
                        advisorName: "Sarah Martinez",
                        studentId,
                        plannedTermId,
                        courseId: cst120Id,
                        expectedRevision: 0, // Stale - current is 1
                        requestId: crypto.randomUUID(),
                    },
                    tx as never,
                );
            });
            assert.fail("Should have thrown PlanRejected for stale revision");
        } catch (error: any) {
            assert.ok(error.message.includes("changed") || error.message.includes("Refresh"), 
                "Error should mention plan changed");
        }
    });

    it("prevents editing a submitted plan", async () => {
        // Submit the plan
        await prisma.plannedTerm.update({
            where: { id: plannedTermId },
            data: { 
                status: "SUBMITTED",
                submittedAt: new Date(),
            },
        });

        try {
            await prisma.$transaction(async (tx) => {
                return advisorAddCourse(
                    {
                        advisorId,
                        advisorName: "Sarah Martinez",
                        studentId,
                        plannedTermId,
                        courseId: cst130Id,
                        companionIds: [],
                        expectedRevision: currentRevision,
                        requestId: crypto.randomUUID(),
                    },
                    tx as never,
                    undefined,
                    async () => null,
                    async () => false,
                );
            });
            assert.fail("Should have thrown PlanRejected");
        } catch (error: any) {
            assert.ok(error.message.includes("submitted"), "Error should mention submission");
        }
    });

    it("prevents adding a duplicate course", async () => {
        // First add a course
        const added = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst120Id,
                    companionIds: [],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });
        assert.ok(added.success);
        currentRevision = added.revision;

        // Try to add same course again
        const result = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst120Id,
                    companionIds: [],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });

        assert.ok(!result.success, "Should reject duplicate course");
        assert.ok(result.error.includes("already") || result.error.includes("duplicate"));
    });

    it("creates audit notes visible in plan notes", async () => {
        // Add a course
        const added = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst130Id,
                    companionIds: [],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });
        assert.ok(added.success);
        currentRevision = added.revision;

        // Remove the course
        const removed = await prisma.$transaction(async (tx) => {
            return advisorRemoveCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst130Id,
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
            );
        });
        assert.ok(removed.success);

        // Get all notes for this plan
        const notes = await prisma.planNote.findMany({
            where: { plannedTermId },
            orderBy: { createdAt: "asc" },
            include: {
                author: {
                    select: {
                        firstName: true,
                        lastName: true,
                        role: true,
                    },
                },
            },
        });

        // Should have 2 notes (add + remove)
        assert.strictEqual(notes.length, 2, `Expected 2 notes, found ${notes.length}`);

        // Verify all notes are from the advisor
        for (const note of notes) {
            assert.strictEqual(note.authorId, advisorId);
            assert.strictEqual(note.authorRole, "ADVISOR");
            assert.strictEqual(note.kind, "NOTE");
        }

        // Verify note content
        const addNote = notes.find(n => n.body.includes("Advisor added"));
        assert.ok(addNote, "Should have add note");

        const removeNote = notes.find(n => n.body.includes("Advisor removed"));
        assert.ok(removeNote, "Should have remove note");
    });

    it("allows adding courses not already on the plan (T-16)", async () => {
        // Test adding CST 300, which is not on the plan
        const cst300 = await prisma.course.findFirst({
            where: { subject: "CST", number: "300" },
        });
        assert.ok(cst300, "CST 300 not found in catalog");

        const result = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst300.id,
                    companionIds: [],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });

        assert.ok(result.success, `Should allow adding off-plan course: ${result.success ? "" : result.error}`);
        assert.ok(result.added?.includes(cst300.id), "CST 300 should be in added list");

        // Verify it appears on the plan
        const courses = await prisma.plannedCourse.findMany({
            where: { plannedTermId },
        });
        assert.strictEqual(courses.length, 1);
        assert.strictEqual(courses[0].courseId, cst300.id);

        // Verify audit note was created
        const notes = await prisma.planNote.findMany({
            where: { plannedTermId },
        });
        assert.ok(notes.some(n => n.body.includes("Advisor added") && n.body.includes("CST 300")));
    });

    it("validates prerequisites for added courses (T-18)", async () => {
        // CST 112 requires CST 120 or MATH 110 (which the student doesn't have)
        // This verifies the advisor gets the actual prerequisite violation message
        const result = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst112Id,
                    companionIds: [cst122Id],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });

        assert.ok(!result.success, "Should reject course with unmet prerequisites");
        assert.ok(result.violations && result.violations.length > 0, "Should return prerequisite violation message");
        
        // Verify the violation message mentions the prerequisite requirement
        const violationText = result.violations[0].toLowerCase();
        assert.ok(
            violationText.includes("prerequisite") || violationText.includes("requires") || violationText.includes("cst 120") || violationText.includes("math 110"),
            `Violation should mention prerequisite requirement. Got: "${result.violations[0]}"`
        );

        // Verify no courses were added (T-18 requirement)
        const courses = await prisma.plannedCourse.findMany({
            where: { plannedTermId },
        });
        assert.strictEqual(courses.length, 0, "No courses should be added when validation fails");
    });

    it("rejects invalid course codes", async () => {
        // Try to add a course with an invalid ID (simulate what happens when UI searches for non-existent course)
        const fakeId = "00000000-0000-0000-0000-000000000000";
        
        const result = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: fakeId,
                    companionIds: [],
                    expectedRevision: currentRevision,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                undefined,
                async () => null,
                async () => false,
            );
        });

        assert.ok(!result.success, "Should reject invalid course ID");
        assert.ok(result.error.includes("could not be added"), "Should return appropriate error message");
    });
});
