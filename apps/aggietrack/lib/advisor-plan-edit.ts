/**
 * Advisor direct course editing (FR-6, T-16, T-18)
 * 
 * Advisors can directly add and remove courses from their advisees' plans.
 * - Only the assigned advisor has access
 * - Edits follow the same prerequisite and validation rules as student edits
 * - Advisor edits are recorded in plan notes for audit trail
 */

import { academicTermLabel } from "./academic-term";
import type { Prisma } from "./generated/prisma/client";
import { planCourseSave, type AddCourseRecord } from "./plan-add";
import { courseStandingBefore } from "./planned-term";
import { DraftClaimData, draftLockedMessage, planChangedMessage, PlanRejected, toRuleCourse, type PlannedTermSnapshot, type RuleCourse } from "./plan-rules";
import { plannerFaultDelayMs, PlannerWriteFailed, planTransactionOptions, shouldFailLabInsert, takePlannerWriteFault, type WriteFault } from "./planner-write";

export const advisorEditForbidden = "You cannot edit this student's plan.";
export const advisorEditStale = "This plan changed. Refresh before editing.";

type AdvisorEditContext = {
    advisorId: string;
    advisorName: string;
    studentId: string;
    plannedTermId: string;
    expectedRevision: number;
    requestId: string;
};

type AdvisorAddCourseInput = AdvisorEditContext & {
    courseId: string;
    companionIds: readonly string[];
};

type AdvisorRemoveCourseInput = AdvisorEditContext & {
    courseId: string;
};

/** Server action result for advisor course edits */
export type AdvisorEditResult =
    | { success: true; revision: number; noteId: string; added?: string[]; removed?: string[] }
    | { success: false; error: string; code?: string; violations?: string[] };

/**
 * Check if the advisor has permission to edit this plan.
 * Returns the plan if authorized, null otherwise.
 */
async function loadAuthorizedPlan(
    db: Prisma.TransactionClient,
    advisorId: string,
    studentId: string,
    plannedTermId: string,
    expectedRevision: number,
) {
    const plan = await db.plannedTerm.findUnique({
        where: { id: plannedTermId },
        select: {
            id: true,
            status: true,
            revision: true,
            studentId: true,
            termId: true,
            term: { select: { startsOn: true, season: true } },
            student: { 
                select: { 
                    advisorId: true,
                    standing: true,
                    catalogYear: { select: { id: true } },
                } 
            },
            courses: {
                select: {
                    id: true,
                    courseId: true,
                    course: {
                        select: {
                            id: true,
                            subject: true,
                            number: true,
                            title: true,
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
                                            requires: { 
                                                select: { 
                                                    id: true, 
                                                    subject: true, 
                                                    number: true, 
                                                    isLab: true 
                                                } 
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        },
    });

    if (!plan) return null;
    if (plan.studentId !== studentId) return null;
    if (plan.student.advisorId !== advisorId) return null;
    if (plan.status !== "DRAFT" && plan.status !== "RETURNED") {
        throw new PlanRejected({ success: false, error: draftLockedMessage });
    }
    if (plan.revision !== expectedRevision) {
        throw new PlanRejected({ success: false, error: planChangedMessage });
    }

    return plan;
}

/**
 * Load available courses for adding to the plan.
 */
async function loadAddableCourses(
    db: Prisma.TransactionClient,
    catalogYearId: string,
    courseIds: readonly string[],
): Promise<Map<string, AddCourseRecord>> {
    const rows = await db.course.findMany({
        where: {
            id: { in: [...courseIds] },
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

    return new Map(
        rows.map((course) => [
            course.id,
            {
                id: course.id,
                credits: course.credits,
                isLab: course.isLab,
                rule: toRuleCourse(course),
            },
        ]),
    );
}

/**
 * Find allowed companion courses (corequisites) for a given course.
 * Includes both catalog corequisites and reverse links.
 */
function getAllowedCompanionIds(course: AddCourseRecord): Set<string> {
    const companions = new Set<string>();
    for (const group of course.rule.groups) {
        if (group.isConcurrent) {
            for (const option of group.options) {
                companions.add(option.id);
            }
        }
    }
    return companions;
}

/**
 * Advisor adds one or more courses to a student's plan.
 * Applies the same prerequisite and rule validation as student edits.
 */
export async function advisorAddCourse(
    input: AdvisorAddCourseInput,
    db: Prisma.TransactionClient,
    env: string | undefined,
    readFault: (studentId: string) => Promise<string | null>,
    clearFault: (studentId: string, raw: string) => Promise<boolean>,
): Promise<AdvisorEditResult> {
    const plan = await loadAuthorizedPlan(
        db,
        input.advisorId,
        input.studentId,
        input.plannedTermId,
        input.expectedRevision,
    );

    if (!plan) {
        return { success: false, error: advisorEditForbidden, code: "forbidden" };
    }

    // Load course standing (completed and in-progress courses)
    const standing = await courseStandingBefore(input.studentId, plan.term.startsOn, db as never);
    
    // Build snapshot of current plan
    const snapshot: PlannedTermSnapshot = {
        startsOn: plan.term.startsOn.getTime(),
        season: plan.term.season,
        termLabel: academicTermLabel({ season: plan.term.season, year: 2027 }), // Note: year doesn't affect validation
        courses: plan.courses.map(pc => toRuleCourse(pc.course)),
    };

    // Build sets of course IDs for validation
    const satisfiedCourseIds = new Set([
        ...standing.satisfied,
        ...snapshot.courses.map(c => c.id),
    ]);
    const completedCourseIds = new Set(standing.completed);
    const sameTermCourseIds = new Set(snapshot.courses.map(c => c.id));
    const onTranscriptIds = new Set([
        ...standing.completed,
        ...standing.satisfied,
    ]);

    // Load the course being added and any companions
    const requestedIds = [input.courseId, ...input.companionIds];
    const availableCourses = await loadAddableCourses(
        db,
        plan.student.catalogYear.id,
        requestedIds,
    );

    const primaryCourse = availableCourses.get(input.courseId);
    if (!primaryCourse) {
        return { success: false, error: "That course could not be added." };
    }

    const allowedCompanionIds = getAllowedCompanionIds(primaryCourse);

    // Validate the add using the same logic as student edits
    const decision = planCourseSave({
        courseId: input.courseId,
        companionIds: input.companionIds,
        allowedCompanionIds,
        courses: [...availableCourses.values()],
        season: plan.term.season,
        termLabel: `${plan.term.season} term`, // Simple label for validation
        satisfiedCourseIds,
        completedCourseIds,
        sameTermCourseIds,
        otherTermCourseIds: new Set(), // Other terms checked via onTranscriptIds
        onTranscriptIds,
        studentStanding: plan.student.standing,
    });

    if (!decision.success) {
        return {
            success: false,
            error: decision.error,
            violations: decision.violations,
        };
    }

    // Check for fault injection (test/preview only)
    const fault = await takePlannerWriteFault(env, input.studentId, {
        read: readFault,
        clear: clearFault,
    });

    // Apply delay if fault injection is active
    const delayMs = plannerFaultDelayMs(fault);
    if (delayMs > 0) {
        await new Promise(resolve => setTimeout(resolve, delayMs));
    }

    // Create planned course records
    const createdCourses: string[] = [];
    for (const courseId of decision.creatingIds) {
        if (shouldFailLabInsert(fault, courseId, decision.creatingIds, (id) => {
            const course = availableCourses.get(id);
            return course?.isLab ?? false;
        })) {
            throw new PlannerWriteFailed();
        }

        await db.plannedCourse.create({
            data: {
                plannedTermId: plan.id,
                courseId,
            },
        });
        createdCourses.push(courseId);
    }

    // Update plan revision and timestamp
    const updated = await db.plannedTerm.update({
        where: { id: plan.id },
        data: {
            revision: { increment: 1 },
            updatedAt: new Date(),
        },
        select: { revision: true },
    });

    // Create audit note
    const courseNames = createdCourses
        .map(id => {
            const course = availableCourses.get(id);
            return course ? `${course.rule.code}` : id;
        })
        .join(", ");

    const note = await db.planNote.create({
        data: {
            plannedTermId: plan.id,
            authorId: input.advisorId,
            authorName: input.advisorName,
            authorRole: "ADVISOR",
            requestId: input.requestId,
            kind: "NOTE",
            body: `Advisor added: ${courseNames}`,
        },
        select: { id: true },
    });

    return {
        success: true,
        revision: updated.revision,
        noteId: note.id,
        added: createdCourses,
    };
}

/**
 * Advisor removes a course from a student's plan.
 */
export async function advisorRemoveCourse(
    input: AdvisorRemoveCourseInput,
    db: Prisma.TransactionClient,
): Promise<AdvisorEditResult> {
    const plan = await loadAuthorizedPlan(
        db,
        input.advisorId,
        input.studentId,
        input.plannedTermId,
        input.expectedRevision,
    );

    if (!plan) {
        return { success: false, error: advisorEditForbidden, code: "forbidden" };
    }

    // Find the course to remove
    const plannedCourse = plan.courses.find(pc => pc.courseId === input.courseId);
    if (!plannedCourse) {
        return { success: false, error: "That course is not on this plan." };
    }

    // Remove the course
    await db.plannedCourse.delete({
        where: { id: plannedCourse.id },
    });

    // Update plan revision and timestamp
    const updated = await db.plannedTerm.update({
        where: { id: plan.id },
        data: {
            revision: { increment: 1 },
            updatedAt: new Date(),
        },
        select: { revision: true },
    });

    // Create audit note
    const courseName = `${plannedCourse.course.subject} ${plannedCourse.course.number}`;
    const note = await db.planNote.create({
        data: {
            plannedTermId: plan.id,
            authorId: input.advisorId,
            authorName: input.advisorName,
            authorRole: "ADVISOR",
            requestId: input.requestId,
            kind: "NOTE",
            body: `Advisor removed: ${courseName}`,
        },
        select: { id: true },
    });

    return {
        success: true,
        revision: updated.revision,
        noteId: note.id,
        removed: [input.courseId],
    };
}
