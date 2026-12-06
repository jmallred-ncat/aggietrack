import assert from "node:assert/strict";
import { after, test } from "node:test";
import { GenEdTag, RequirementSlot } from "./generated/prisma/client";
import { prisma } from "./prisma";
import { courseKey } from "../prisma/seed/courses";
import { replaceCurriculum, type CurriculumSeed } from "../prisma/seed/curriculum";

const YEAR = 1898;
let catalogYearId: string | null = null;

after(async () => {
  if (catalogYearId) await prisma.catalogYear.deleteMany({ where: { id: catalogYearId } });
  await prisma.$disconnect();
});

test("two handbook replacements of one catalog year both finish", async () => {
  const program = await prisma.program.findFirstOrThrow({
    where: { shortName: "INFO" },
    select: { id: true },
  });
  const stale = await prisma.catalogYear.findUnique({
    where: { programId_year: { programId: program.id, year: YEAR } },
    select: { id: true },
  });
  if (stale) await prisma.catalogYear.delete({ where: { id: stale.id } });

  const found = await prisma.course.findMany({
    where: { OR: [{ subject: "CST", number: "112" }, { subject: "HIST", number: "207" }] },
    select: { id: true, subject: true, number: true },
  });
  const courseIds = new Map(found.map((course) => [courseKey(course), course.id]));
  assert.equal(courseIds.size, 2);

  const curriculum: CurriculumSeed = {
    groups: [
      {
        name: "Program Core",
        slot: RequirementSlot.PROGRAM_CORE,
        minCredits: 3,
        sortOrder: 1,
        courses: [{ subject: "CST", number: "112" }],
      },
      {
        name: "Global Awareness",
        slot: RequirementSlot.GEN_ED_POOL,
        minCredits: 3,
        sortOrder: 2,
        genEdCategory: GenEdTag.GLOBAL_AWARENESS,
      },
    ],
    recommended: [
      {
        sequence: 1,
        courses: [{ subject: "CST", number: "112" }],
        placeholders: ["Global Awareness"],
      },
    ],
    attributes: [{ course: { subject: "HIST", number: "207" }, tag: GenEdTag.GLOBAL_AWARENESS }],
  };

  const catalogYear = await prisma.catalogYear.create({
    data: { programId: program.id, year: YEAR },
    select: { id: true },
  });
  catalogYearId = catalogYear.id;

  const results = await Promise.allSettled([
    replaceCurriculum(prisma, catalogYear.id, courseIds, curriculum),
    replaceCurriculum(prisma, catalogYear.id, courseIds, curriculum),
  ]);
  const failures = results.filter((result) => result.status === "rejected");
  assert.equal(failures.length, 0, failures.map((result) => result.reason).join("\n"));

  const categories = await prisma.requirementGroup.groupBy({
    by: ["genEdCategory"],
    where: { catalogYearId: catalogYear.id, genEdCategory: { not: null } },
    _count: true,
  });
  assert.deepEqual(categories.map((row) => [row.genEdCategory, row._count]), [[GenEdTag.GLOBAL_AWARENESS, 1]]);
});
