import { getCurriculumCourseSections, requirementLabelsByCourse } from "@/lib/catalog";
import { NOTE_PAGE_SIZE, pagePlanNotes, presentPlanNote } from "@/lib/plan-notes";
import { requiresCourseOverride, toRuleCourse } from "@/lib/plan-rules";
import { academicTermLabel, courseStandingBefore, getPlannerWindow, getPlannableCourses, getStudentPlannedTerm } from "@/lib/planned-term";
import { getHandbookReference } from "@/lib/planner";
import { prisma } from "@/lib/prisma";
import { requireStudentProfile } from "@/lib/student";
import CurrentSemesterPrompt, { PlanCurrentSemesterButton } from "./CurrentSemesterPrompt";
import PlanEditor from "./PlanEditor";

export default async function PlannerPage({
    searchParams,
}: {
    searchParams: Promise<{ term?: string }>;
}) {
    const params = await searchParams;
    const profile = await requireStudentProfile();
    const planner = await getPlannerWindow();
    if (planner.ask) {
        return (
            <CurrentSemesterPrompt
                termId={planner.ask.termId}
                termLabel={planner.ask.termLabel}
                nextLabel={planner.ask.nextLabel}
            />
        );
    }
    const advisor = profile.advisorId
        ? await prisma.user.findUnique({
            where: { id: profile.advisorId },
            select: { firstName: true, lastName: true },
        })
        : null;
    const terms = planner.terms;
    const selected = terms.find((term) => term.id === params.term) ?? terms[0] ?? null;
    const [plan, courses, sections, standing, reference] = selected
        ? await Promise.all([
            getStudentPlannedTerm(selected.id),
            getPlannableCourses(selected),
            getCurriculumCourseSections(),
            courseStandingBefore(profile.id, selected.startsOn),
            getHandbookReference(
                { id: profile.id, catalogYearId: profile.catalogYearId, standing: profile.standing },
                selected,
            ),
        ])
        : [null, [], [], null, null];
    const requirementLabels = requirementLabelsByCourse(sections);
    const sameTermCourseIds = new Set(plan?.courses.map((row) => row.course.id) ?? []);
    const noteRows = plan
        ? await prisma.planNote.findMany({
            where: { plannedTermId: plan.id },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: NOTE_PAGE_SIZE + 1,
        })
        : [];
    const thread = pagePlanNotes(noteRows);
    const latestReturn = noteRows.find((note) => note.kind === "RETURN");

    return (
        <div>
            {planner.declined ? (
                <p className="mb-4 max-w-prose text-sm text-balance text-muted-foreground">
                    You are planning the next term.{" "}
                    <PlanCurrentSemesterButton termId={planner.declined.termId} termLabel={planner.declined.termLabel} />
                    {" "}if you are taking courses this semester.
                </p>
            ) : null}
            {terms.length > 0 && selected ? (
                <PlanEditor
                    key={selected.id}
                    termId={selected.id}
                    termLabel={academicTermLabel(selected)}
                    advisorName={advisor ? `${advisor.firstName} ${advisor.lastName}` : null}
                    courses={courses.map((course) => ({
                        id: course.id,
                        subject: course.subject,
                        number: course.number,
                        title: course.title,
                        credits: course.credits,
                        requirements: requirementLabels(course),
                        standingMessage: course.standingMessage,
                    }))}
                    reference={reference}
                    notes={thread.notes.map(presentPlanNote)}
                    earlierCursor={thread.earlierCursor}
                    plan={plan ? {
                        id: plan.id,
                        status: plan.status,
                        revision: plan.revision,
                        returnComment: plan.status === "RETURNED" ? latestReturn?.body ?? null : null,
                        registrationPin: plan.registrationPin,
                        registered: plan.registeredAt !== null,
                        courses: plan.courses.map((row) => ({
                            plannedCourseId: row.id,
                            id: row.course.id,
                            subject: row.course.subject,
                            number: row.course.number,
                            title: row.course.title,
                            credits: row.course.credits,
                            requirements: requirementLabels(row.course),
                            requiresCourseOverride: standing
                                ? requiresCourseOverride(toRuleCourse(row.course), sameTermCourseIds, standing.completedSources)
                                : false,
                        })),
                    } : null}
                />
            ) : (
                <p className="text-sm text-muted-foreground">No terms are open for planning this semester.</p>
            )}
        </div>
    );
}
