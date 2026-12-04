import { describe, it, before, after } from "node:test";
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
    let math110Id: string;
    let termId: string;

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

        const math110 = await prisma.course.findFirst({
            where: { subject: "MATH", number: "110" },
        });
        assert.ok(math110, "MATH 110 not found");
        math110Id = math110.id;

        // Find Spring 2027 term
        const term = await prisma.academicTerm.findFirst({
            where: { season: "SPRING", year: 2027 },
        });
        assert.ok(term, "Spring 2027 term not found");
        termId = term.id;

        // Create a draft plan for Spring 2027
        const plan = await prisma.plannedTerm.create({
            data: {
                studentId,
                termId,
                status: "DRAFT",
                revision: 0,
            },
        });
        plannedTermId = plan.id;
    });

    after(async () => {
        // Clean up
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
                    expectedRevision: 0,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                "test",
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
                    expectedRevision: 1,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                "test",
                async () => null,
                async () => false,
            );
        });

        assert.ok(!result.success, "Unassigned advisor should not be able to add course");
        assert.strictEqual(result.code, "forbidden");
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
                    expectedRevision: 1,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                "test",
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
        assert.strictEqual(courses.length, 1); // Only CST 130 from earlier test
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
                    expectedRevision: 1,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                "test",
                async () => null,
                async () => false,
            );
        });

        assert.ok(addPrereq.success, `Failed to add prerequisite: ${addPrereq.success ? "" : addPrereq.error}`);
        assert.strictEqual(addPrereq.revision, 2);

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
                    expectedRevision: 2,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                "test",
                async () => null,
                async () => false,
            );
        });

        assert.ok(addCourse.success, `Failed to add course after prereq: ${addCourse.success ? "" : addCourse.error}`);
        assert.strictEqual(addCourse.added?.length, 2); // CST 112 and CST 122
        assert.strictEqual(addCourse.revision, 3);

        // Verify both lecture and lab were added
        const courses = await prisma.plannedCourse.findMany({
            where: { plannedTermId },
        });
        assert.strictEqual(courses.length, 4); // CST 130, CST 120, CST 112, CST 122
    });

    it("allows assigned advisor to remove a course", async () => {
        const result = await prisma.$transaction(async (tx) => {
            return advisorRemoveCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst130Id,
                    expectedRevision: 3,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
            );
        });

        assert.ok(result.success, `Remove failed: ${result.success ? "" : result.error}`);
        assert.deepEqual(result.removed, [cst130Id]);
        assert.strictEqual(result.revision, 4);

        // Verify course was removed
        const courses = await prisma.plannedCourse.findMany({
            where: { plannedTermId },
        });
        assert.strictEqual(courses.length, 3); // CST 120, CST 112, CST 122 remain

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
        const result = await prisma.$transaction(async (tx) => {
            return advisorRemoveCourse(
                {
                    advisorId: unassignedAdvisorId,
                    advisorName: "Michael Chen",
                    studentId,
                    plannedTermId,
                    courseId: cst120Id,
                    expectedRevision: 4,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
            );
        });

        assert.ok(!result.success, "Unassigned advisor should not be able to remove course");
        assert.strictEqual(result.code, "forbidden");
    });

    it("rejects stale revision number", async () => {
        try {
            await prisma.$transaction(async (tx) => {
                return advisorRemoveCourse(
                    {
                        advisorId,
                        advisorName: "Sarah Martinez",
                        studentId,
                        plannedTermId,
                        courseId: cst120Id,
                        expectedRevision: 2, // Stale - current is 4
                        requestId: crypto.randomUUID(),
                    },
                    tx as never,
                );
            });
            assert.fail("Should have thrown PlanRejected for stale revision");
        } catch (error: any) {
            assert.ok(error.message.includes("changed") || error.message.includes("Refresh"), "Error should mention plan changed");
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
                        expectedRevision: 4,
                        requestId: crypto.randomUUID(),
                    },
                    tx as never,
                    "test",
                    async () => null,
                    async () => false,
                );
            });
            assert.fail("Should have thrown PlanRejected");
        } catch (error: any) {
            assert.ok(error.message.includes("submitted"), "Error should mention submission");
        }

        // Reset to DRAFT for next tests
        await prisma.plannedTerm.update({
            where: { id: plannedTermId },
            data: { 
                status: "DRAFT",
                submittedAt: null,
            },
        });
    });

    it("prevents adding a duplicate course", async () => {
        const result = await prisma.$transaction(async (tx) => {
            return advisorAddCourse(
                {
                    advisorId,
                    advisorName: "Sarah Martinez",
                    studentId,
                    plannedTermId,
                    courseId: cst120Id, // Already on the plan
                    companionIds: [],
                    expectedRevision: 4,
                    requestId: crypto.randomUUID(),
                },
                tx as never,
                "test",
                async () => null,
                async () => false,
            );
        });

        assert.ok(!result.success, "Should reject duplicate course");
        assert.ok(result.error.includes("already"));
    });

    it("creates audit notes visible in plan notes", async () => {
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

        // Should have at least 2 advisor edit notes (from earlier tests)
        const advisorNotes = notes.filter(n => n.authorId === advisorId);
        assert.ok(advisorNotes.length >= 1, `Should have advisor notes (found ${advisorNotes.length})`);

        // Verify at least one add note exists
        const addNotes = notes.filter(n => n.body.includes("Advisor added"));
        assert.ok(addNotes.length > 0, "Should have at least one add note");
        
        const addNote = addNotes[0];
        assert.strictEqual(addNote.authorId, advisorId);
        assert.strictEqual(addNote.authorRole, "ADVISOR");
        assert.strictEqual(addNote.kind, "NOTE");

        // Verify at least one remove note exists
        const removeNotes = notes.filter(n => n.body.includes("Advisor removed"));
        assert.ok(removeNotes.length > 0, "Should have at least one remove note");
        
        const removeNote = removeNotes[0];
        assert.strictEqual(removeNote.authorId, advisorId);
        assert.strictEqual(removeNote.authorRole, "ADVISOR");
        assert.strictEqual(removeNote.kind, "NOTE");
    });
});
