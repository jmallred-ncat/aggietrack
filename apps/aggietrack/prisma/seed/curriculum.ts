import {
  GenEdTag,
  Grade,
  Prisma,
  RequirementSlot,
  type PrismaClient,
} from "../../lib/generated/prisma/client";
import { type CourseRef, courseKey } from "./courses";

export type RequirementSeed = {
  name: string;
  slot: RequirementSlot;
  minCredits: number;
  minGrade?: Grade;
  sortOrder: number;
  subject?: string;
  minNumber?: number;
  genEdCategory?: GenEdTag;
  requiredGenEdTag?: GenEdTag;
  courses?: CourseRef[];
};

export type PlaceholderSeed = {
  group: string;
  credits?: number;
  label?: string;
  requiresLab?: boolean;
};

export type RecommendedTermSeed = {
  sequence: number;
  courses: CourseRef[];
  /** Requirement group names for slots the guide has not assigned to a course. */
  placeholders?: Array<string | PlaceholderSeed>;
};

export type AttributeSeed = {
  course: CourseRef;
  tag: GenEdTag;
};

export type CurriculumSeed = {
  groups: RequirementSeed[];
  recommended: RecommendedTermSeed[];
  attributes?: AttributeSeed[];
};

const GEN_ED_CATEGORY_NAMES: Partial<Record<GenEdTag, string>> = {
  [GenEdTag.WRITTEN_COMMUNICATION]: "Written Communication",
  [GenEdTag.HUMANITIES_FINE_ARTS]: "Humanities and Fine Arts",
  [GenEdTag.SOCIAL_BEHAVIORAL]: "Social/Behavioral Sciences",
  [GenEdTag.GLOBAL_AWARENESS]: "Global Awareness",
  [GenEdTag.AFRICAN_AMERICAN]: "African American Studies",
  [GenEdTag.SCIENTIFIC_REASONING]: "Scientific Reasoning",
};

function genEdDisplayName(category: GenEdTag) {
  const name = GEN_ED_CATEGORY_NAMES[category];
  if (!name) {
    throw new Error(`${category} is a qualifier tag, not a gen-ed pool category`);
  }
  return name;
}

/** Opt a program into a GEC category. Does not stamp unused university categories. */
export function genEdRequirement(input: {
  category: GenEdTag;
  minCredits: number;
  sortOrder: number;
  requiredTag?: GenEdTag;
  name?: string;
}): RequirementSeed {
  return {
    name: input.name ?? genEdDisplayName(input.category),
    slot: RequirementSlot.GEN_ED_POOL,
    genEdCategory: input.category,
    requiredGenEdTag: input.requiredTag,
    minCredits: input.minCredits,
    sortOrder: input.sortOrder,
  };
}

function validateRequirementGroups(groups: RequirementSeed[]) {
  const slotCounts = new Map<RequirementSlot, number>();
  const genEdCategories = new Set<GenEdTag>();

  for (const group of groups) {
    slotCounts.set(group.slot, (slotCounts.get(group.slot) ?? 0) + 1);

    const hasCourses = Boolean(group.courses?.length);
    if (hasCourses && group.subject) {
      throw new Error(
        `${group.name} lists its courses, so it cannot also store a subject rule`,
      );
    }
    if (
      (group.slot === RequirementSlot.PROGRAM_CORE ||
        group.slot === RequirementSlot.SUPPORTING_REQUIRED) &&
      !hasCourses
    ) {
      throw new Error(`${group.name} must list at least one required course`);
    }

    if (
      group.slot === RequirementSlot.RELATED_POOL &&
      !hasCourses &&
      !group.subject
    ) {
      throw new Error(`${group.name} must define courses or a subject`);
    }

    if (
      group.slot === RequirementSlot.TECHNICAL_ELECTIVE &&
      !group.subject
    ) {
      throw new Error(`${group.name} must define a subject`);
    }

    if (
      (group.slot === RequirementSlot.GEN_ED_POOL ||
        group.slot === RequirementSlot.TECHNICAL_ELECTIVE ||
        group.slot === RequirementSlot.FREE_ELECTIVE) &&
      hasCourses
    ) {
      throw new Error(`${group.name} cannot contain fixed course items`);
    }

    if (group.slot === RequirementSlot.GEN_ED_POOL) {
      if (!group.genEdCategory) {
        throw new Error(`${group.name} must declare a gen-ed category`);
      }
      if (group.genEdCategory === GenEdTag.SCIENTIFIC_REASONING_LAB) {
        throw new Error(
          `${group.name} should use requiredGenEdTag for lab, not a separate group`,
        );
      }
      if (genEdCategories.has(group.genEdCategory)) {
        throw new Error(
          `Category ${group.genEdCategory} is already used in this curriculum`,
        );
      }
      genEdCategories.add(group.genEdCategory);
      if (
        group.requiredGenEdTag &&
        group.requiredGenEdTag === group.genEdCategory
      ) {
        throw new Error(`${group.name} required tag must differ from its category`);
      }
    } else if (group.genEdCategory || group.requiredGenEdTag) {
      throw new Error(`${group.name} cannot carry gen-ed category fields`);
    }
  }

  if ((slotCounts.get(RequirementSlot.PROGRAM_CORE) ?? 0) !== 1) {
    throw new Error("A curriculum must contain exactly one program core");
  }

  for (const slot of [
    RequirementSlot.TECHNICAL_ELECTIVE,
    RequirementSlot.FREE_ELECTIVE,
  ]) {
    if ((slotCounts.get(slot) ?? 0) > 1) {
      throw new Error(`A curriculum cannot contain more than one ${slot}`);
    }
  }
}

function resolveGroupId(groupIds: Map<string, string>, name: string) {
  const id = groupIds.get(name);
  if (!id) {
    throw new Error(`Recommended term names an unknown requirement group: ${name}`);
  }
  return id;
}

export function resolveCourseId(
  courseIds: Map<string, string>,
  course: CourseRef,
) {
  const id = courseIds.get(courseKey(course));
  if (!id) {
    throw new Error(`Course ${course.subject} ${course.number} was not seeded`);
  }
  return id;
}

export async function replaceCurriculum(
  prisma: PrismaClient,
  catalogYearId: string,
  courseIds: Map<string, string>,
  curriculum: CurriculumSeed,
) {
  validateRequirementGroups(curriculum.groups);

  await prisma.$transaction(async (tx) => {
    // Preview builds share one database and can seed at the same time. Hold this
    // until the replacement commits so a second seed waits, then deletes and
    // recreates, instead of inserting a gen-ed category the first seed just wrote.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('aggietrack.curriculum'), hashtext(${catalogYearId}))`;

    // Deleting these rows sets transcript slot links to null. Remember each
    // placement so the recreated handbook slot can be attached again.
    const placements = await slotPlacements(tx, catalogYearId);

    await tx.requirementGroup.deleteMany({ where: { catalogYearId } });
    await tx.recommendedTerm.deleteMany({ where: { catalogYearId } });
    await tx.courseAttribute.deleteMany({ where: { catalogYearId } });

    const groupIds = new Map<string, string>();

    for (const group of curriculum.groups) {
      const created = await tx.requirementGroup.create({
        data: {
          catalogYearId,
          name: group.name,
          slot: group.slot,
          minCredits: group.minCredits,
          minGrade: group.minGrade,
          sortOrder: group.sortOrder,
          subject: group.subject,
          minNumber: group.minNumber,
          genEdCategory: group.genEdCategory,
          requiredGenEdTag: group.requiredGenEdTag,
          items: group.courses
            ? {
                create: group.courses.map((course) => ({
                  courseId: resolveCourseId(courseIds, course),
                })),
              }
            : undefined,
        },
      });
      groupIds.set(group.name, created.id);
    }

    for (const term of curriculum.recommended) {
      const placeholders = (term.placeholders ?? []).map((placeholder) =>
        typeof placeholder === "string" ? { group: placeholder } : placeholder,
      );
      await tx.recommendedTerm.create({
        data: {
          catalogYearId,
          sequence: term.sequence,
          courses: {
            create: [
              ...term.courses.map((course, index) => ({
                sortOrder: index,
                courseId: resolveCourseId(courseIds, course),
              })),
              ...placeholders.map((placeholder, index) => ({
                sortOrder: term.courses.length + index,
                requirementGroupId: resolveGroupId(groupIds, placeholder.group),
                credits: placeholder.credits,
                label: placeholder.label,
                requiresLab: placeholder.requiresLab ?? false,
              })),
            ],
          },
        },
      });
    }

    const attributes = curriculum.attributes ?? [];
    if (attributes.length > 0) {
      await tx.courseAttribute.createMany({
        data: attributes.map((attribute) => ({
          catalogYearId,
          courseId: resolveCourseId(courseIds, attribute.course),
          tag: attribute.tag,
        })),
      });
    }

    await restoreSlotPlacements(tx, catalogYearId, placements);
  }, { timeout: 60_000 });
}

type SlotPlacement = {
  entryId: string;
  sequence: number;
  sortOrder: number;
  groupName: string;
  requiresLab: boolean;
};

async function slotPlacements(tx: Prisma.TransactionClient, catalogYearId: string) {
  const entries = await tx.transcriptEntry.findMany({
    where: { recommendedTermCourse: { term: { catalogYearId } } },
    select: {
      id: true,
      recommendedTermCourse: {
        select: {
          sortOrder: true,
          requiresLab: true,
          requirementGroup: { select: { name: true } },
          term: { select: { sequence: true } },
        },
      },
    },
  });
  const placements: SlotPlacement[] = [];
  for (const entry of entries) {
    const slot = entry.recommendedTermCourse;
    if (!slot?.requirementGroup) continue;
    placements.push({
      entryId: entry.id,
      sequence: slot.term.sequence,
      sortOrder: slot.sortOrder,
      groupName: slot.requirementGroup.name,
      requiresLab: slot.requiresLab,
    });
  }
  return placements;
}

async function restoreSlotPlacements(
  tx: Prisma.TransactionClient,
  catalogYearId: string,
  placements: readonly SlotPlacement[],
) {
  if (placements.length === 0) return;
  const slots = await tx.recommendedTermCourse.findMany({
    where: { term: { catalogYearId }, requirementGroupId: { not: null } },
    select: {
      id: true,
      sortOrder: true,
      requiresLab: true,
      requirementGroup: { select: { name: true } },
      term: { select: { sequence: true } },
    },
  });
  for (const placement of placements) {
    const sameSlot = (slot: (typeof slots)[number]) =>
      slot.term.sequence === placement.sequence
      && slot.requiresLab === placement.requiresLab
      && slot.requirementGroup?.name === placement.groupName;
    const exact = slots.find((slot) => sameSlot(slot) && slot.sortOrder === placement.sortOrder);
    const loose = slots.filter(sameSlot);
    const chosen = exact ?? (loose.length === 1 ? loose[0] : undefined);
    if (!chosen) continue;
    await tx.transcriptEntry.update({
      where: { id: placement.entryId },
      data: { recommendedTermCourseId: chosen.id },
    });
  }
}
