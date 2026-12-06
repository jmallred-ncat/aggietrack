import type { StudentStanding } from "./generated/prisma/client";

/**
 * Class standing parsed from catalog prerequisite text at seed time.
 *
 * The stored `PrerequisiteGroup.minStanding` is what plans check. Runtime
 * code does not read the note again, so a consent or instructor sentence
 * cannot waive the rule.
 *
 * The profile's saved standing is the rule that applies. This app does not
 * derive Freshman, Sophomore, Junior, or Senior from earned credits. When
 * standing is unset, the course is not blocked.
 */

const STANDING_RANK: Record<StudentStanding, number> = {
    FRESHMAN: 0,
    SOPHOMORE: 1,
    JUNIOR: 2,
    SENIOR: 3,
};

const STANDING_NAME: Record<StudentStanding, string> = {
    FRESHMAN: "Freshman",
    SOPHOMORE: "Sophomore",
    JUNIOR: "Junior",
    SENIOR: "Senior",
};

const WORD_TO_STANDING: Record<string, StudentStanding> = {
    freshman: "FRESHMAN",
    sophomore: "SOPHOMORE",
    junior: "JUNIOR",
    senior: "SENIOR",
};

/**
 * Minimum standing named in a catalog prerequisite sentence.
 * "Junior or senior" is Junior: either standing qualifies.
 * A sentence that only names one standing uses that standing.
 * Text without a status or standing word is not a standing rule.
 */
export function parseMinStanding(text: string | null | undefined): StudentStanding | null {
    const normalized = text?.trim().toLowerCase().replace(/\s+/g, " ") ?? "";
    if (!normalized || !/\b(status|standing)\b/.test(normalized)) {
        return null;
    }

    const found = [...normalized.matchAll(/\b(freshman|sophomore|junior|senior)\b/g)]
        .map((match) => WORD_TO_STANDING[match[1]!])
        .filter((standing): standing is StudentStanding => standing != null);
    if (found.length === 0) {
        return null;
    }

    const ranks = found.map((standing) => STANDING_RANK[standing]);
    const rank = /\bor\b/.test(normalized) ? Math.min(...ranks) : Math.max(...ranks);
    const standing = (Object.keys(STANDING_RANK) as StudentStanding[])
        .find((item) => STANDING_RANK[item] === rank);
    return standing ?? null;
}

export function standingRank(standing: StudentStanding) {
    return STANDING_RANK[standing];
}

/** Sentence returned when a plan add or submit fails the standing rule. */
export function standingRequirementMessage(courseCode: string, minimum: StudentStanding) {
    return `${courseCode} requires ${STANDING_NAME[minimum]} standing.`;
}

export function strictestMinStanding(
    groups: readonly { minStanding?: StudentStanding | null }[],
): StudentStanding | null {
    let required: StudentStanding | null = null;
    for (const group of groups) {
        if (!group.minStanding) continue;
        if (!required || STANDING_RANK[group.minStanding] > STANDING_RANK[required]) {
            required = group.minStanding;
        }
    }
    return required;
}

/**
 * Null when the course has no standing rule, the student's standing meets it,
 * or standing was never saved. An unset standing does not block.
 */
export function standingViolation(
    course: { code: string; groups: readonly { minStanding?: StudentStanding | null }[] },
    studentStanding: StudentStanding | null | undefined,
): string | null {
    const required = strictestMinStanding(course.groups);
    if (!required || studentStanding == null) {
        return null;
    }
    if (STANDING_RANK[studentStanding] >= STANDING_RANK[required]) {
        return null;
    }
    return standingRequirementMessage(course.code, required);
}
