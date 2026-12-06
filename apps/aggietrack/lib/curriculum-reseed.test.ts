import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { GenEdTag, RequirementSlot, UserRole } from "./generated/prisma/client";
import { prisma } from "./prisma";
import { computeDegreeProgress } from "./degree-progress";
import { courseKey } from "../prisma/seed/courses";
import { replaceCurriculum, type CurriculumSeed } from "../prisma/seed/curriculum";

const YEAR = 1899;

const userIds: string[] = [];
let catalogYearId: string | null = null;

after(async () => {
  if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  if (catalogYearId) await prisma.catalogYear.deleteMany({ where: { id: catalogYearId } });
  await prisma.$disconnect();
});

test("reseeding the handbook keeps slot-placed courses on their slots", async () => {
  const program = await prisma.program.findFirstOrThrow({
    where: { shortName: "INFO" },
    select: { id: true },
  });
  const stale = await prisma.catalogYear.findUnique({
    where: { programId_year: { programId: program.id, year: YEAR } },
    select: { id: true },
  });
  if (stale) {
    await prisma.user.deleteMany({ where: { studentProfile: { catalogYearId: stale.id } } });
    await prisma.catalogYear.delete({ where: { id: stale.id } });
  }

  const wanted = [
    { subject: "CST", number: "112" },
    { subject: "HIST", number: "207" },
    { subject: "CST", number: "250" },
    { subject: "CST", number: "355" },
  ];
  const found = await prisma.course.findMany({
    where: { OR: wanted },
    select: { id: true, subject: true, number: true, credits: true },
  });
  const byCode = new Map(found.map((course) => [`${course.subject} ${course.number}`, course]));
  for (const course of wanted) {
    assert.ok(byCode.has(`${course.subject} ${course.number}`), `${course.subject} ${course.number} is in the catalog`);
  }
  const courseIds = new Map(found.map((course) => [courseKey(course), course.id]));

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
      {
        name: "Technical Electives",
        slot: RequirementSlot.TECHNICAL_ELECTIVE,
        minCredits: 6,
        sortOrder: 3,
        subject: "CST",
      },
    ],
    recommended: [
      {
        sequence: 1,
        courses: [{ subject: "CST", number: "112" }],
        placeholders: [{ group: "Global Awareness" }],
      },
      {
        sequence: 5,
        courses: [],
        placeholders: [{ group: "Technical Electives" }, { group: "Technical Electives" }],
      },
    ],
    attributes: [{ course: { subject: "HIST", number: "207" }, tag: GenEdTag.GLOBAL_AWARENESS }],
  };

  const catalogYear = await prisma.catalogYear.create({
    data: { programId: program.id, year: YEAR },
    select: { id: true },
  });
  catalogYearId = catalogYear.id;

  await replaceCurriculum(prisma, catalogYear.id, courseIds, curriculum);

  const slots = await prisma.recommendedTermCourse.findMany({
    where: { term: { catalogYearId: catalogYear.id }, requirementGroupId: { not: null } },
    select: {
      id: true,
      sortOrder: true,
      term: { select: { sequence: true } },
      requirementGroup: { select: { name: true } },
    },
  });
  const awareness = slots.find((slot) => slot.requirementGroup?.name === "Global Awareness");
  const electives = slots
    .filter((slot) => slot.term.sequence === 5 && slot.requirementGroup?.name === "Technical Electives")
    .sort((a, b) => a.sortOrder - b.sortOrder);
  assert.ok(awareness);
  assert.equal(electives.length, 2);
  const previousSlotIds = new Set(slots.map((slot) => slot.id));

  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      name: "Slot Reseed",
      firstName: "Slot",
      lastName: "Reseed",
      email: `curriculum-reseed-${randomUUID()}@example.test`,
      emailVerified: true,
      role: UserRole.STUDENT,
    },
    select: { id: true },
  });
  userIds.push(user.id);
  const profile = await prisma.studentProfile.create({
    data: { userId: user.id, catalogYearId: catalogYear.id, startConfirmedAt: new Date("2026-01-15T00:00:00.000Z") },
    select: { id: true },
  });
  const classmate = await prisma.user.create({
    data: {
      id: randomUUID(),
      name: "Slot Classmate",
      firstName: "Slot",
      lastName: "Classmate",
      email: `curriculum-reseed-${randomUUID()}@example.test`,
      emailVerified: true,
      role: UserRole.STUDENT,
    },
    select: { id: true },
  });
  userIds.push(classmate.id);
  const classmateProfile = await prisma.studentProfile.create({
    data: { userId: classmate.id, catalogYearId: catalogYear.id, startConfirmedAt: new Date("2026-01-15T00:00:00.000Z") },
    select: { id: true },
  });

  const placed = [
    { course: byCode.get("HIST 207")!, slotId: awareness.id },
    { course: byCode.get("CST 250")!, slotId: electives[0]!.id },
    { course: byCode.get("CST 355")!, slotId: electives[1]!.id },
  ];
  await prisma.transcriptEntry.createMany({
    data: [profile.id, classmateProfile.id].flatMap((studentId) => placed.map((row, index) => ({
      studentId,
      courseId: row.course.id,
      recommendedTermCourseId: row.slotId,
      credits: row.course.credits,
      grade: "A" as const,
      status: "COMPLETED" as const,
      createdAt: new Date(Date.UTC(2024, 0, index + 1)),
    }))),
  });

  const before = await computeDegreeProgress(profile.id);
  const expectedCredits = placed.reduce((sum, row) => sum + row.course.credits, 0);
  assert.equal(before.earnedCredits, expectedCredits);

  await replaceCurriculum(prisma, catalogYear.id, courseIds, curriculum);

  const afterEntries = await prisma.transcriptEntry.findMany({
    where: { studentId: profile.id },
    select: {
      course: { select: { subject: true, number: true } },
      recommendedTermCourseId: true,
      recommendedTermCourse: {
        select: {
          sortOrder: true,
          term: { select: { sequence: true } },
          requirementGroup: { select: { name: true } },
        },
      },
    },
  });
  const byPlacedCode = new Map(afterEntries.map((entry) => [
    `${entry.course?.subject} ${entry.course?.number}`,
    entry,
  ]));

  for (const code of ["HIST 207", "CST 250", "CST 355"]) {
    const entry = byPlacedCode.get(code);
    assert.ok(entry, code);
    assert.ok(entry.recommendedTermCourseId, `${code} stays on a handbook slot`);
    assert.equal(previousSlotIds.has(entry.recommendedTermCourseId), false);
  }

  const history = byPlacedCode.get("HIST 207")!;
  assert.equal(history.recommendedTermCourse?.term.sequence, 1);
  assert.equal(history.recommendedTermCourse?.requirementGroup?.name, "Global Awareness");

  const firstElective = byPlacedCode.get("CST 250")!;
  const secondElective = byPlacedCode.get("CST 355")!;
  assert.equal(firstElective.recommendedTermCourse?.requirementGroup?.name, "Technical Electives");
  assert.equal(secondElective.recommendedTermCourse?.requirementGroup?.name, "Technical Electives");
  assert.equal(firstElective.recommendedTermCourse?.term.sequence, 5);
  assert.equal(secondElective.recommendedTermCourse?.term.sequence, 5);
  assert.ok(
    (firstElective.recommendedTermCourse?.sortOrder ?? 0) < (secondElective.recommendedTermCourse?.sortOrder ?? 0),
  );

  const after = await computeDegreeProgress(profile.id);
  const classmateAfter = await computeDegreeProgress(classmateProfile.id);
  assert.equal(after.earnedCredits, expectedCredits);
  assert.equal(classmateAfter.earnedCredits, expectedCredits);
});
