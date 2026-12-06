import assert from "node:assert/strict";
import { test } from "node:test";
import { GenEdTag, Grade, RequirementSlot } from "./generated/prisma/client";
import { applicableCredits, earnsDegreeCredit, meetsMinimumGrade } from "./applicable-credits";

test("meetsMinimumGrade: null minGrade allows any grade", () => {
  assert.equal(meetsMinimumGrade(Grade.F, null), true);
  assert.equal(meetsMinimumGrade(Grade.A, null), true);
  assert.equal(meetsMinimumGrade(null, null), true);
});

test("meetsMinimumGrade: null actualGrade (completed but not graded) meets any minimum optimistically", () => {
  assert.equal(meetsMinimumGrade(null, Grade.C), true, "null grade should meet C minimum");
  assert.equal(meetsMinimumGrade(null, Grade.D), true, "null grade should meet D minimum");
});

test("meetsMinimumGrade: grades must meet or exceed minimum", () => {
  // C minimum
  assert.equal(meetsMinimumGrade(Grade.F, Grade.C), false);
  assert.equal(meetsMinimumGrade(Grade.D, Grade.C), false);
  assert.equal(meetsMinimumGrade(Grade.D_PLUS, Grade.C), false);
  assert.equal(meetsMinimumGrade(Grade.C_MINUS, Grade.C), false);
  assert.equal(meetsMinimumGrade(Grade.C, Grade.C), true);
  assert.equal(meetsMinimumGrade(Grade.C_PLUS, Grade.C), true);
  assert.equal(meetsMinimumGrade(Grade.B, Grade.C), true);
  assert.equal(meetsMinimumGrade(Grade.A, Grade.C), true);
  
  // P and TR are treated as C-equivalent
  assert.equal(meetsMinimumGrade(Grade.P, Grade.C), true);
  assert.equal(meetsMinimumGrade(Grade.TR, Grade.C), true);
  
  // D minimum
  assert.equal(meetsMinimumGrade(Grade.F, Grade.D), false);
  assert.equal(meetsMinimumGrade(Grade.D, Grade.D), true);
  assert.equal(meetsMinimumGrade(Grade.C, Grade.D), true);
  
  // Withdrawn and Incomplete fail
  assert.equal(meetsMinimumGrade(Grade.W, Grade.C), false);
  assert.equal(meetsMinimumGrade(Grade.I, Grade.C), false);
});

test("F, W, and I do not earn degree credit even when a group has no minimum", () => {
  assert.equal(earnsDegreeCredit(Grade.F), false);
  assert.equal(earnsDegreeCredit(Grade.W), false);
  assert.equal(earnsDegreeCredit(Grade.I), false);
  assert.equal(earnsDegreeCredit(null), true, "null grade (completed but not graded) earns credit");
  assert.equal(earnsDegreeCredit(Grade.D), true);
  assert.equal(earnsDegreeCredit(Grade.P), true);
  assert.equal(meetsMinimumGrade(Grade.F, null), true);

  const result = applicableCredits({
    totalCredits: 120,
    groups: [{
      id: "gen-ed",
      slot: RequirementSlot.GEN_ED_POOL,
      minCredits: 3,
      minGrade: null,
      subject: null,
      minNumber: null,
      genEdCategory: GenEdTag.GLOBAL_AWARENESS,
      requiredGenEdTag: null,
      courseIds: [],
      sortOrder: 1,
    }],
    courses: [{ id: "hist", subject: "HIST", number: "207", tags: [GenEdTag.GLOBAL_AWARENESS] }],
    attempts: [{
      courseId: "hist",
      subject: "HIST",
      number: "207",
      credits: 3,
      grade: Grade.F,
      status: "COMPLETED",
      groupId: "gen-ed",
      requiresLab: false,
      order: 1,
    }],
  });
  assert.equal(result.earnedCredits, 0);
  assert.equal(result.mappedCourses, 0);
});

test("meetsMinimumGrade: grade ordering is correct", () => {
  assert.equal(meetsMinimumGrade(Grade.A, Grade.A_MINUS), true);
  assert.equal(meetsMinimumGrade(Grade.A_MINUS, Grade.A), false);
  assert.equal(meetsMinimumGrade(Grade.B_PLUS, Grade.B), true);
  assert.equal(meetsMinimumGrade(Grade.B, Grade.B_PLUS), false);
  assert.equal(meetsMinimumGrade(Grade.C_PLUS, Grade.C_MINUS), true);
  assert.equal(meetsMinimumGrade(Grade.C_MINUS, Grade.C_PLUS), false);
});

test("REGRESSION: null grade on COMPLETED course counts toward degree progress", () => {
  // This test verifies the fix for the bug where completed courses without grades
  // were not counted in overall degree progress
  const result = applicableCredits({
    totalCredits: 120,
    groups: [{
      id: "core",
      slot: RequirementSlot.PROGRAM_CORE,
      minCredits: 3,
      minGrade: null,
      subject: null,
      minNumber: null,
      genEdCategory: null,
      requiredGenEdTag: null,
      courseIds: ["cst120"],
      sortOrder: 1,
    }],
    courses: [{ id: "cst120", subject: "CST", number: "120", tags: [] }],
    attempts: [{
      courseId: "cst120",
      subject: "CST",
      number: "120",
      credits: 3,
      grade: null, // Completed but not yet graded
      status: "COMPLETED",
      groupId: null,
      requiresLab: false,
      order: 1,
    }],
  });
  
  assert.equal(result.earnedCredits, 3, "null grade on COMPLETED course should count");
  assert.equal(result.mappedCourses, 1);
  assert.equal(result.percentage, 2.5);
});

test("REGRESSION: null grade on IN_PROGRESS course does NOT count", () => {
  // Verify that in-progress courses (even with null grade) don't count
  const result = applicableCredits({
    totalCredits: 120,
    groups: [{
      id: "core",
      slot: RequirementSlot.PROGRAM_CORE,
      minCredits: 3,
      minGrade: null,
      subject: null,
      minNumber: null,
      genEdCategory: null,
      requiredGenEdTag: null,
      courseIds: ["cst120"],
      sortOrder: 1,
    }],
    courses: [{ id: "cst120", subject: "CST", number: "120", tags: [] }],
    attempts: [{
      courseId: "cst120",
      subject: "CST",
      number: "120",
      credits: 3,
      grade: null,
      status: "IN_PROGRESS", // Not completed yet
      groupId: null,
      requiresLab: false,
      order: 1,
    }],
  });
  
  assert.equal(result.earnedCredits, 0, "IN_PROGRESS courses should never count");
  assert.equal(result.mappedCourses, 0);
  assert.equal(result.percentage, 0);
});

test("REGRESSION: null grade meets minimum grade requirements", () => {
  // Verify null grades meet minimum grade requirements (e.g., C minimum)
  const result = applicableCredits({
    totalCredits: 120,
    groups: [{
      id: "core",
      slot: RequirementSlot.PROGRAM_CORE,
      minCredits: 3,
      minGrade: Grade.C, // Requires C minimum
      subject: null,
      minNumber: null,
      genEdCategory: null,
      requiredGenEdTag: null,
      courseIds: ["cst120"],
      sortOrder: 1,
    }],
    courses: [{ id: "cst120", subject: "CST", number: "120", tags: [] }],
    attempts: [{
      courseId: "cst120",
      subject: "CST",
      number: "120",
      credits: 3,
      grade: null, // Null grade should optimistically meet C minimum
      status: "COMPLETED",
      groupId: null,
      requiresLab: false,
      order: 1,
    }],
  });
  
  assert.equal(result.earnedCredits, 3, "null grade should meet C minimum requirement");
  assert.equal(result.mappedCourses, 1);
});

test("REGRESSION: best attempt selection with null grades", () => {
  // Verify that when comparing multiple attempts, null grades are treated as C-equivalent
  const result = applicableCredits({
    totalCredits: 120,
    groups: [{
      id: "core",
      slot: RequirementSlot.PROGRAM_CORE,
      minCredits: 3,
      minGrade: null,
      subject: null,
      minNumber: null,
      genEdCategory: null,
      requiredGenEdTag: null,
      courseIds: ["cst120"],
      sortOrder: 1,
    }],
    courses: [{ id: "cst120", subject: "CST", number: "120", tags: [] }],
    attempts: [
      {
        courseId: "cst120",
        subject: "CST",
        number: "120",
        credits: 3,
        grade: null, // First attempt: null (treated as C)
        status: "COMPLETED",
        groupId: null,
        requiresLab: false,
        order: 1,
      },
      {
        courseId: "cst120",
        subject: "CST",
        number: "120",
        credits: 3,
        grade: Grade.D, // Second attempt: D (lower than C)
        status: "COMPLETED",
        groupId: null,
        requiresLab: false,
        order: 2,
      }
    ],
  });
  
  // Should pick the null grade attempt (treated as C) over the D
  assert.equal(result.earnedCredits, 3);
  assert.equal(result.mappedCourses, 1);
});

// Integration tests would require database setup, so we document the test scenarios here:
// 
// computeDegreeProgress integration test scenarios (to be run against a test database):
// 
// 1. Zero credits: Fresh student with no transcript entries
//    Expected: { percentage: 0, earnedCredits: 0, totalCredits: 120, mappedCourses: 0 }
//
// 2. Simple mapping: Student with 3 completed courses (12 credits each) mapped to requirements, all grades C or better
//    Expected: { percentage: 30.0, earnedCredits: 36, totalCredits: 120, mappedCourses: 3 }
//
// 3. Failing minimum grade: Student with 2 courses, one with grade D where requirement needs C
//    Course 1: 3 credits, grade C, maps to requirement with minGrade C → counts
//    Course 2: 3 credits, grade D, maps to requirement with minGrade C → doesn't count
//    Expected: { percentage: 2.5, earnedCredits: 3, totalCredits: 120, mappedCourses: 1 }
//
// 4. Duplicate courses: Student retakes a course (two transcript entries for same courseId)
//    First attempt: grade D, 3 credits
//    Second attempt: grade B, 3 credits
//    Expected: Only the first entry is processed (by updatedAt asc), and if it fails minGrade,
//    the second entry is skipped due to double-counting prevention
//    Note: This reveals a limitation - we should take the BEST attempt, not the first
//
// 5. Over 120 credits: Student with 125 completed, mapped credits
//    Expected: { percentage: 100.0, earnedCredits: 125, totalCredits: 120, mappedCourses: X }
//    (percentage clamped to 100)
//
// 6. Unmapped courses: Student has completed courses that don't map to any requirement
//    3 courses mapped (9 credits each) + 2 unmapped courses (6 credits each)
//    Expected: { percentage: 22.5, earnedCredits: 27, totalCredits: 120, mappedCourses: 3 }
//    (unmapped courses don't count)
//
// 7. Multiple requirements satisfied by same course: Course maps to 2 different requirement groups
//    Should only count once toward the first matching requirement
//
// 8. No minGrade requirement: Requirement group with minGrade = null accepts any passing grade
//    Course with grade D should count if the requirement has no minGrade
