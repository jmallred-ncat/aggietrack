import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { StudentStanding } from "./generated/prisma/client";

/**
 * Standing rules saved on catalog prerequisite groups.
 * Uses the same add decision and submit check the planner calls.
 * Skips when DATABASE_URL is unset.
 */
test(
    "saved standing blocks CST 231 and CST 317 on add and submit",
    { skip: process.env.DATABASE_URL ? false : "DATABASE_URL is not set" },
    async () => {
        const { prisma } = await import("./prisma");
        const { planCourseSave } = await import("./plan-add");
        const { violationsForTerm } = await import("./plan-rule-check");
        const { toRuleCourse } = await import("./plan-rules");

        const expected: Record<string, StudentStanding> = {
            "ACCT 201": "SOPHOMORE",
            "CST 231": "SOPHOMORE",
            "CST 317": "JUNIOR",
            "CST 390": "JUNIOR",
            "CST 460": "SENIOR",
            "CST 496": "SENIOR",
            "CST 497": "JUNIOR",
            "FIN 279": "SOPHOMORE",
            "MGMT 201": "SOPHOMORE",
            "MGMT 315": "JUNIOR",
            "MGMT 330": "JUNIOR",
            "MGMT 355": "SENIOR",
            "MGMT 429": "SENIOR",
            "MGMT 430": "SENIOR",
            "MGMT 485": "SENIOR",
            "MGMT 490": "JUNIOR",
            "MGMT 492": "SENIOR",
            "MGMT 495": "SENIOR",
        };

        const userId = randomUUID();
        try {
            const stored = await prisma.prerequisiteGroup.findMany({
                where: { minStanding: { not: null } },
                select: {
                    minStanding: true,
                    course: { select: { subject: true, number: true } },
                },
            });
            const found = new Map<string, StudentStanding>();
            for (const row of stored) {
                if (!row.minStanding) continue;
                const code = `${row.course.subject} ${row.course.number}`;
                const current = found.get(code);
                const rank = ["FRESHMAN", "SOPHOMORE", "JUNIOR", "SENIOR"];
                if (!current || rank.indexOf(row.minStanding) > rank.indexOf(current)) {
                    found.set(code, row.minStanding);
                }
            }
            assert.deepEqual(
                Object.fromEntries([...found.entries()].sort(([a], [b]) => a.localeCompare(b))),
                expected,
            );

            const courses = await prisma.course.findMany({
                where: {
                    OR: [
                        { subject: "CST", number: "231" },
                        { subject: "CST", number: "317" },
                    ],
                },
                select: {
                    id: true,
                    subject: true,
                    number: true,
                    credits: true,
                    isLab: true,
                    offeredIn: true,
                    prerequisiteGroups: {
                        orderBy: { sortOrder: "asc" },
                        select: {
                            isConcurrent: true,
                            fromCatalog: true,
                            note: true,
                            minStanding: true,
                            options: {
                                select: {
                                    requires: { select: { id: true, subject: true, number: true, isLab: true } },
                                },
                            },
                        },
                    },
                },
            });
            const cst231 = courses.find((course) => course.number === "231");
            const cst317 = courses.find((course) => course.number === "317");
            assert.ok(cst231 && cst317);

            function addDecision(course: NonNullable<typeof cst231>, standing: StudentStanding | null) {
                const season = course.offeredIn[0];
                assert.ok(season, `${course.subject} ${course.number} has no offered term`);
                return planCourseSave({
                    courseId: course.id,
                    companionIds: [],
                    allowedCompanionIds: new Set(),
                    courses: [{
                        id: course.id,
                        credits: course.credits,
                        isLab: course.isLab,
                        rule: toRuleCourse(course),
                    }],
                    season,
                    termLabel: "Fall 2026",
                    satisfiedCourseIds: new Set(),
                    completedCourseIds: new Set(),
                    sameTermCourseIds: new Set(),
                    otherTermCourseIds: new Set(),
                    onTranscriptIds: new Set(),
                    studentStanding: standing,
                });
            }

            function messages(course: NonNullable<typeof cst231>, standing: StudentStanding | null) {
                const decision = addDecision(course, standing);
                return decision.success ? [] : decision.violations ?? [];
            }

            assert.deepEqual(messages(cst231, "FRESHMAN"), ["CST 231 requires Sophomore standing."]);
            assert.deepEqual(messages(cst317, "FRESHMAN"), ["CST 317 requires Junior standing."]);
            assert.deepEqual(messages(cst231, "SOPHOMORE"), []);
            assert.deepEqual(messages(cst317, "SOPHOMORE"), ["CST 317 requires Junior standing."]);
            for (const standing of ["JUNIOR", "SENIOR"] as const) {
                assert.deepEqual(messages(cst231, standing), []);
                assert.deepEqual(messages(cst317, standing), []);
            }
            assert.deepEqual(messages(cst231, null), []);
            assert.deepEqual(messages(cst317, null), []);

            const catalogYear = await prisma.catalogYear.findFirstOrThrow({ select: { id: true } });
            const term = await prisma.academicTerm.findFirstOrThrow({
                where: { season: { in: cst317.offeredIn } },
                orderBy: { startsOn: "desc" },
            });
            const user = await prisma.user.create({
                data: {
                    id: userId,
                    name: "Standing Check",
                    email: `standing-check-${userId}@example.test`,
                    firstName: "Standing",
                    lastName: "Check",
                    role: "STUDENT",
                    studentProfile: {
                        create: { catalogYearId: catalogYear.id, standing: "FRESHMAN" },
                    },
                },
                include: { studentProfile: true },
            });
            const studentId = user.studentProfile!.id;
            const plan = await prisma.plannedTerm.create({
                data: {
                    studentId,
                    termId: term.id,
                    courses: { create: { courseId: cst317.id } },
                },
            });

            const freshmanSubmit = await prisma.$transaction((tx) => violationsForTerm(tx, studentId, plan.id));
            assert.deepEqual(freshmanSubmit, ["CST 317 requires Junior standing."]);

            await prisma.studentProfile.update({
                where: { id: studentId },
                data: { standing: "SOPHOMORE" },
            });
            const sophomoreSubmit = await prisma.$transaction((tx) => violationsForTerm(tx, studentId, plan.id));
            assert.deepEqual(sophomoreSubmit, ["CST 317 requires Junior standing."]);

            await prisma.studentProfile.update({
                where: { id: studentId },
                data: { standing: "JUNIOR" },
            });
            const juniorSubmit = await prisma.$transaction((tx) => violationsForTerm(tx, studentId, plan.id));
            assert.deepEqual(juniorSubmit, []);

            await prisma.studentProfile.update({
                where: { id: studentId },
                data: { standing: null },
            });
            const unsetSubmit = await prisma.$transaction((tx) => violationsForTerm(tx, studentId, plan.id));
            assert.deepEqual(unsetSubmit, []);
        } finally {
            await prisma.user.deleteMany({ where: { id: userId } });
            await prisma.$disconnect();
        }
    },
);
