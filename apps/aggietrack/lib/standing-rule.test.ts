import assert from "node:assert/strict";
import { test } from "node:test";
import { cstCatalogGroups } from "../prisma/seed/cst-catalog";
import { gecCatalogGroups } from "../prisma/seed/gec";
import { mgmtCatalogGroups } from "../prisma/seed/mgmt";
import { TermSeason, type StudentStanding } from "./generated/prisma/client";
import { planCourseSave } from "./plan-add";
import { planRuleViolations, type RuleCourse } from "./plan-rules";
import { parseMinStanding, standingRequirementMessage, standingViolation } from "./standing-rule";

const expectedStanding: Record<string, StudentStanding> = {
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

function storedStanding() {
    const found = new Map<string, StudentStanding>();
    for (const group of [...cstCatalogGroups, ...gecCatalogGroups, ...mgmtCatalogGroups]) {
        if (!group.minStanding) continue;
        const code = `${group.course.subject} ${group.course.number}`;
        const current = found.get(code);
        if (!current || ["FRESHMAN", "SOPHOMORE", "JUNIOR", "SENIOR"].indexOf(group.minStanding) > ["FRESHMAN", "SOPHOMORE", "JUNIOR", "SENIOR"].indexOf(current)) {
            found.set(code, group.minStanding);
        }
    }
    return Object.fromEntries([...found.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

test("catalog standing phrases parse to a minimum standing", () => {
    const phrases: Array<[string, StudentStanding | null]> = [
        ["Sophomore status.", "SOPHOMORE"],
        ["Junior or senior status.", "JUNIOR"],
        ["Junior status. Repeatable.", "JUNIOR"],
        ["Senior status.", "SENIOR"],
        ["Sophomore standing.", "SOPHOMORE"],
        ["Sophomore standing and Accounting major.", "SOPHOMORE"],
        ["junior status.", "JUNIOR"],
        ["senior standing.", "SENIOR"],
        ["Senior Standing.", "SENIOR"],
        ["Senior Standing and Management Major.", "SENIOR"],
        ["Advanced junior or senior standing.", "JUNIOR"],
        ["MGMT 315 and junior status.", "JUNIOR"],
        ["MGMT 201, MKTG 230; FIN 343 ACCT 221 and ACCT 222; senior status.", "SENIOR"],
        ["CST 140", null],
        ["CST 346 or consent of instructor.", null],
        ["consent of the instructor", null],
    ];
    for (const [text, standing] of phrases) {
        assert.equal(parseMinStanding(text), standing, text);
    }
});

test("every seeded catalog course with a standing rule stores that minimum", () => {
    assert.deepEqual(storedStanding(), expectedStanding);
});

function standingCourse(code: string, minimum: StudentStanding, note: string | null = null): RuleCourse {
    return {
        id: code,
        code,
        isLab: false,
        offeredIn: [TermSeason.FALL, TermSeason.SPRING],
        groups: [{
            isConcurrent: false,
            fromCatalog: false,
            options: [],
            note,
            minStanding: minimum,
        }],
    };
}

function violationsFor(course: RuleCourse, studentStanding: StudentStanding | null) {
    return planRuleViolations({
        courses: [course],
        season: TermSeason.FALL,
        termLabel: "Fall 2026",
        satisfiedCourseIds: new Set(),
        completedCourseIds: new Set(),
        studentStanding,
    });
}

test("freshman is blocked from sophomore and junior courses, and a note does not waive it", () => {
    const cst231 = standingCourse("CST 231", "SOPHOMORE");
    const cst317 = standingCourse("CST 317", "JUNIOR", "Junior or senior status. Consent of instructor.");
    assert.deepEqual(violationsFor(cst231, "FRESHMAN"), ["CST 231 requires Sophomore standing."]);
    assert.deepEqual(violationsFor(cst317, "FRESHMAN"), ["CST 317 requires Junior standing."]);
    assert.equal(standingViolation(cst317, "FRESHMAN"), "CST 317 requires Junior standing.");
});

test("sophomore may take CST 231 and may not take CST 317", () => {
    assert.deepEqual(violationsFor(standingCourse("CST 231", "SOPHOMORE"), "SOPHOMORE"), []);
    assert.deepEqual(violationsFor(standingCourse("CST 317", "JUNIOR"), "SOPHOMORE"), [
        "CST 317 requires Junior standing.",
    ]);
});

test("junior and senior meet CST 231 and CST 317", () => {
    for (const standing of ["JUNIOR", "SENIOR"] as const) {
        assert.deepEqual(violationsFor(standingCourse("CST 231", "SOPHOMORE"), standing), []);
        assert.deepEqual(violationsFor(standingCourse("CST 317", "JUNIOR"), standing), []);
    }
    assert.deepEqual(violationsFor(standingCourse("CST 460", "SENIOR"), "JUNIOR"), [
        "CST 460 requires Senior standing.",
    ]);
    assert.deepEqual(violationsFor(standingCourse("CST 460", "SENIOR"), "SENIOR"), []);
});

test("unset standing does not block, because standing is not derived from credits", () => {
    const course = standingCourse("CST 317", "JUNIOR");
    assert.deepEqual(violationsFor(course, null), []);
    assert.equal(standingViolation(course, null), null);
    assert.equal(standingRequirementMessage("CST 317", "JUNIOR"), "CST 317 requires Junior standing.");
});

test("adding a course uses the same standing sentence as submit", () => {
    const course = standingCourse("CST 317", "JUNIOR");
    const decision = planCourseSave({
        courseId: course.id,
        companionIds: [],
        allowedCompanionIds: new Set(),
        courses: [{ id: course.id, credits: 3, isLab: false, rule: course }],
        season: TermSeason.FALL,
        termLabel: "Fall 2026",
        satisfiedCourseIds: new Set(),
        completedCourseIds: new Set(),
        sameTermCourseIds: new Set(),
        otherTermCourseIds: new Set(),
        onTranscriptIds: new Set(),
        studentStanding: "FRESHMAN",
    });
    assert.equal(decision.success, false);
    if (!decision.success) {
        assert.deepEqual(decision.violations, ["CST 317 requires Junior standing."]);
    }
});
