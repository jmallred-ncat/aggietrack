import assert from "node:assert/strict";
import { test } from "node:test";
import { academicTerms } from "../prisma/seed/academic-terms";
import { semesterInSession } from "./academic-term";
import { planningTargets } from "./planned-term";
import { effectiveNow, parseTestClockDate } from "./test-clock";

const real = new Date("2026-12-06T15:00:00.000Z");
const springDay = new Date(Date.UTC(2026, 1, 15, 12, 0, 0));

test("a stored clock is ignored on production and for anyone who is not a test student", () => {
  assert.equal(
    effectiveNow({ vercelEnv: "production", email: "elet.start@example.test", testClockOn: springDay, now: real }).getTime(),
    real.getTime(),
  );
  assert.equal(
    effectiveNow({ vercelEnv: "preview", email: "student@ncat.edu", testClockOn: springDay, now: real }).getTime(),
    real.getTime(),
  );
  assert.equal(
    effectiveNow({ vercelEnv: "preview", email: "elet.start@example.test", testClockOn: null, now: real }).getTime(),
    real.getTime(),
  );
  assert.equal(
    effectiveNow({ vercelEnv: "preview", email: "elet.start@example.test", testClockOn: springDay, now: real }).getTime(),
    springDay.getTime(),
  );
  assert.equal(
    effectiveNow({ vercelEnv: "development", email: "it.mid@example.test", testClockOn: springDay, now: real }).getTime(),
    springDay.getTime(),
  );
});

test("the clock date is a real calendar day", () => {
  const parsed = parseTestClockDate("2026-02-15");
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(parsed.date?.toISOString(), "2026-02-15T12:00:00.000Z");
  const cleared = parseTestClockDate("");
  assert.equal(cleared.ok, true);
  if (cleared.ok) assert.equal(cleared.date, null);
  assert.equal(parseTestClockDate(null).ok, true);
  assert.equal(parseTestClockDate("2026-02-31").ok, false);
  assert.equal(parseTestClockDate("02/15/2026").ok, false);
});

test("2026-02-15 is Spring 2026, and summer and fall 2026 are the open registration terms", () => {
  const semester = semesterInSession(academicTerms, springDay);
  assert.equal(semester?.season, "SPRING");
  assert.equal(semester?.year, 2026);
  assert.deepEqual(planningTargets(academicTerms, springDay), [
    { season: "SUMMER", year: 2026 },
    { season: "SUMMER_I", year: 2026 },
    { season: "SUMMER_II", year: 2026 },
    { season: "FALL", year: 2026 },
  ]);
  const open = new Set(planningTargets(academicTerms, springDay).map((term) => `${term.season}:${term.year}`));
  const upcoming = academicTerms.filter((term) => open.has(`${term.season}:${term.year}`) && term.startsOn > springDay);
  assert.deepEqual(upcoming.map((term) => [term.season, term.year]), [
    ["SUMMER", 2026],
    ["SUMMER_I", 2026],
    ["SUMMER_II", 2026],
    ["FALL", 2026],
  ]);
});
