import "dotenv/config";
import { prisma } from "../lib/prisma";
import { academicTerms } from "./seed/academic-terms";
import {
  concurrentPairs as handbookConcurrentPairs,
  courses as handbookCourses,
  courseKey,
} from "./seed/courses";
import { replaceCurriculum } from "./seed/curriculum";
import { degrees } from "./seed/degrees";
import { departments } from "./seed/departments";
import { elet2025 } from "./seed/elet-2025";
import { withGuideOfferings } from "./seed/guide-offerings";
import {
  gecAttributes,
  gecCourses,
  gecCatalogGroups,
  mergeGecConcurrentPairs,
  mergeGecCourses,
} from "./seed/gec";
import { info2025 } from "./seed/info-2025";
import { mergeCstCatalogCourses, mergeCstCatalogConcurrentPairs, cstTechnicalElectiveCandidates, cstCatalogGroups } from "./seed/cst-catalog";
import {
  mergeMgmtConcurrentPairs,
  mergeMgmtCourses,
  mgmtCatalogGroups,
  mgmtElectives,
} from "./seed/mgmt";
import { catalogCorequisiteEdge, catalogCorequisiteEdges } from "./seed/catalog-corequisites";
import type { PrerequisiteGroupSeed } from "./seed/prerequisite-text";

/** CST Undergraduate Handbook (August 2025) is the only published curriculum in the seed. */
const HANDBOOK_YEAR = 2025;

const courses = withGuideOfferings(
  mergeCstCatalogCourses(mergeMgmtCourses(mergeGecCourses(handbookCourses))),
  [info2025, elet2025],
);
const concurrentPairs = mergeMgmtConcurrentPairs(
  mergeCstCatalogConcurrentPairs(
    mergeGecConcurrentPairs(handbookConcurrentPairs),
  ),
);
const catalogPrerequisiteGroups = [
  ...cstCatalogGroups,
  ...gecCatalogGroups,
  ...mgmtCatalogGroups,
];

async function seedDegrees() {
  const seeded = await Promise.all(
    degrees.map((degree) =>
      prisma.degree.upsert({
        where: { abbreviation: degree.abbreviation },
        update: {
          name: degree.name,
          level: degree.level,
          isActive: true,
          sortOrder: degree.sortOrder,
        },
        create: {
          name: degree.name,
          abbreviation: degree.abbreviation,
          level: degree.level,
          sortOrder: degree.sortOrder,
        },
      }),
    ),
  );

  const bachelorOfScience = seeded.find((degree) => degree.abbreviation === "B.S.");
  if (!bachelorOfScience) {
    throw new Error("Bachelor of Science degree was not seeded");
  }

  return bachelorOfScience;
}

async function seedCourses() {
  const courseIds = new Map<string, string>();

  for (const course of courses) {
    const row = await prisma.course.upsert({
      where: {
        subject_number: {
          subject: course.subject,
          number: course.number,
        },
      },
      update: {
        title: course.title,
        credits: course.credits,
        description: course.description ?? null,
        isLab: course.isLab ?? false,
        offeredIn: course.offeredIn ?? [],
      },
      create: {
        subject: course.subject,
        number: course.number,
        title: course.title,
        credits: course.credits,
        description: course.description ?? null,
        isLab: course.isLab ?? false,
        offeredIn: course.offeredIn ?? [],
      },
    });

    courseIds.set(courseKey(course), row.id);
  }

  // An earlier seed inserted JOUR 101. It is a course a student types, so a reseed drops the catalog row when nothing still points at it.
  await prisma.course.deleteMany({
    where: {
      subject: "JOUR",
      number: "101",
      transcriptEntries: { none: {} },
      plannedCourses: { none: {} },
      requirementItems: { none: {} },
      recommendedIn: { none: {} },
    },
  });

  await replacePrerequisiteGroups(courseIds, concurrentPairs, catalogPrerequisiteGroups);

  return courseIds;
}

async function replacePrerequisiteGroups(
  courseIds: Map<string, string>,
  pairs: [{ subject: string; number: string }, { subject: string; number: string }][],
  groups: PrerequisiteGroupSeed[],
) {
  await prisma.prerequisiteGroup.deleteMany();

  const sortByCourse = new Map<string, number>();
  const seen = new Set<string>();
  const catalogEdges = catalogCorequisiteEdges(groups);

  async function createGroup(
    courseId: string,
    isConcurrent: boolean,
    optionIds: string[],
    note: string | null,
    fromCatalog: boolean,
    minStanding: PrerequisiteGroupSeed["minStanding"] = null,
  ) {
    const key = `${courseId}|${isConcurrent}|${fromCatalog}|${[...optionIds].sort().join(",")}|${note ?? ""}|${minStanding ?? ""}`;
    if (seen.has(key) || (optionIds.length === 0 && !note && !minStanding)) {
      return;
    }
    seen.add(key);

    const sortOrder = sortByCourse.get(courseId) ?? 0;
    sortByCourse.set(courseId, sortOrder + 1);

    await prisma.prerequisiteGroup.create({
      data: {
        courseId,
        isConcurrent,
        fromCatalog,
        sortOrder,
        note,
        minStanding,
        options: {
          create: optionIds.map((requiresId) => ({ requiresId })),
        },
      },
    });
  }

  for (const [lecture, lab] of pairs) {
    const lectureId = courseIds.get(courseKey(lecture));
    const labId = courseIds.get(courseKey(lab));
    if (!lectureId || !labId) {
      throw new Error(`Missing concurrent pair ${courseKey(lecture)} / ${courseKey(lab)}`);
    }

    await createGroup(lectureId, true, [labId], null, catalogEdges.has(catalogCorequisiteEdge(lecture, lab)));
    await createGroup(labId, true, [lectureId], null, catalogEdges.has(catalogCorequisiteEdge(lab, lecture)));
  }

  for (const group of groups) {
    if (group.isConcurrent && group.options.length === 1) {
      continue;
    }

    const courseId = courseIds.get(courseKey(group.course));
    if (!courseId) {
      continue;
    }

    const optionIds = group.options.flatMap((option) => {
      const requiresId = courseIds.get(courseKey(option));
      return requiresId ? [requiresId] : [];
    });
    if (optionIds.length === 0 && !group.note) {
      continue;
    }

    await createGroup(courseId, group.isConcurrent, optionIds, group.note, group.isConcurrent, group.minStanding);
  }
}

async function seedDepartments() {
  const seeded = await Promise.all(
    departments.map((department) =>
      prisma.department.upsert({
        where: { abbreviation: department.abbreviation },
        update: {
          name: department.name,
          isActive: true,
          sortOrder: department.sortOrder,
        },
        create: {
          name: department.name,
          abbreviation: department.abbreviation,
          sortOrder: department.sortOrder,
        },
      }),
    ),
  );

  const computerSystemsTechnology = seeded.find((department) => department.abbreviation === "CST");
  if (!computerSystemsTechnology) {
    throw new Error("Computer Systems Technology department was not seeded");
  }

  return computerSystemsTechnology;
}

async function seedProgram(input: {
  code: string;
  shortName: string;
  name: string;
  totalCredits: number;
  degreeId: string;
  departmentId: string;
}) {
  return prisma.program.upsert({
    where: { code: input.code },
    update: {
      shortName: input.shortName,
      name: input.name,
      totalCredits: input.totalCredits,
      degreeId: input.degreeId,
      departmentId: input.departmentId,
    },
    create: input,
  });
}

async function seedCatalogYears(programId: string, years: readonly number[]) {
  const seeded = await Promise.all(
    years.map((year) =>
      prisma.catalogYear.upsert({
        where: {
          programId_year: {
            programId,
            year,
          },
        },
        update: {},
        create: {
          programId,
          year,
        },
      }),
    ),
  );

  const keep = new Set<number>(years);
  const existing = await prisma.catalogYear.findMany({
    where: { programId },
    select: { id: true, year: true },
  });
  const stale = existing.filter((row) => !keep.has(row.year));
  if (stale.length === 0) {
    return { seeded, removed: 0, reassigned: 0 };
  }

  const destination = seeded.find((row) => row.year === Math.max(...years));
  if (!destination) {
    throw new Error("Catalog year seed did not produce a year to keep");
  }

  const reassigned = await prisma.studentProfile.updateMany({
    where: { catalogYearId: { in: stale.map((row) => row.id) } },
    data: { catalogYearId: destination.id },
  });

  await prisma.catalogYear.deleteMany({
    where: { id: { in: stale.map((row) => row.id) } },
  });

  return { seeded, removed: stale.length, reassigned: reassigned.count };
}

async function seedAcademicTerms() {
  const seeded = await Promise.all(
    academicTerms.map((term) =>
      prisma.academicTerm.upsert({
        where: {
          season_year: {
            season: term.season,
            year: term.year,
          },
        },
        update: {
          startsOn: term.startsOn,
          endsOn: term.endsOn,
        },
        create: {
          season: term.season,
          year: term.year,
          startsOn: term.startsOn,
          endsOn: term.endsOn,
        },
      }),
    ),
  );

  const keepKeys = new Set(
    academicTerms.map((term) => `${term.season}:${term.year}`),
  );
  const existing = await prisma.academicTerm.findMany({
    select: { id: true, season: true, year: true },
  });
  const staleIds = existing
    .filter((term) => !keepKeys.has(`${term.season}:${term.year}`))
    .map((term) => term.id);

  if (staleIds.length > 0) {
    await prisma.academicTerm.deleteMany({
      where: { id: { in: staleIds } },
    });
  }

  return { seeded, removed: staleIds.length };
}

async function main() {
  const bachelorOfScience = await seedDegrees();
  const computerSystemsTechnology = await seedDepartments();
  const { seeded: terms, removed: termsRemoved } = await seedAcademicTerms();
  const courseIds = await seedCourses();

  const informationTechnology = await seedProgram({
    code: "0432",
    shortName: "INFO",
    name: "Information Technology",
    totalCredits: 120,
    degreeId: bachelorOfScience.id,
    departmentId: computerSystemsTechnology.id,
  });

  const electronicsTechnology = await seedProgram({
    code: "0340",
    shortName: "ELET",
    name: "Electronics Technology",
    totalCredits: 120,
    degreeId: bachelorOfScience.id,
    departmentId: computerSystemsTechnology.id,
  });

  const infoYears = await seedCatalogYears(informationTechnology.id, [HANDBOOK_YEAR]);
  const eletYears = await seedCatalogYears(electronicsTechnology.id, [HANDBOOK_YEAR]);

  const info2025Year = infoYears.seeded.find((year) => year.year === HANDBOOK_YEAR);
  const elet2025Year = eletYears.seeded.find((year) => year.year === HANDBOOK_YEAR);
  if (!info2025Year || !elet2025Year) {
    throw new Error("2025 catalog years were not seeded");
  }

  await replaceCurriculum(prisma, info2025Year.id, courseIds, info2025);
  await replaceCurriculum(prisma, elet2025Year.id, courseIds, elet2025);

  console.log(
    `Seeded ${degrees.length} degrees, ${departments.length} departments, ${terms.length} academic terms (NCAT Fall/Spring/Summer/I/II; removed ${termsRemoved} out-of-scope), ${courses.length} courses (${gecCourses.length} GEC catalog courses / ${gecAttributes.length} GEC attributes, ${mgmtElectives.length} MGMT electives, ${cstTechnicalElectiveCandidates.length} CST ≥200 catalog courses), programs ${informationTechnology.code} and ${electronicsTechnology.code}, and the ${HANDBOOK_YEAR} CST handbook catalog (removed ${infoYears.removed + eletYears.removed} placeholder years; reassigned ${infoYears.reassigned + eletYears.reassigned} students).`,
  );
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
