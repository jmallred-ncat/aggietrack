import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { UserRole, PlannedTermStatus } from "./lib/generated/prisma/client";
import { prisma } from "./lib/prisma";

const STUDENT_COUNT = 500;

function getPassword(): string {
  const password = process.env.LOAD_TEST_PASSWORD;
  if (!password) {
    console.error("Error: LOAD_TEST_PASSWORD environment variable is required");
    process.exit(1);
  }
  return password;
}

const LOAD_TEST_PASSWORD = getPassword();

/**
 * Safety guard: Only allow seeding a local database.
 * Prevents accidentally seeding a hosted database (Vercel, Neon, etc.)
 */
function validateLocalDatabase() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error("Error: DATABASE_URL environment variable is required");
    process.exit(1);
  }

  const isLocal = dbUrl.includes("localhost") || 
                  dbUrl.includes("127.0.0.1") || 
                  dbUrl.includes("@postgres:") || // Docker service name
                  dbUrl.includes("host.docker.internal");

  if (!isLocal) {
    console.error("Error: Load test seed can only run against a local database.");
    console.error("DATABASE_URL must contain 'localhost', '127.0.0.1', '@postgres:', or 'host.docker.internal'");
    console.error(`Current DATABASE_URL host: ${dbUrl.split("@")[1]?.split("/")[0] || "unknown"}`);
    process.exit(1);
  }

  console.log("✓ Database URL validated as local");
}

/**
 * Generate 500 fictional student accounts for load testing.
 * Each student has a plan for the next term.
 */
async function seedLoadTestStudents() {
  validateLocalDatabase();
  console.log(`Starting load test seed: ${STUDENT_COUNT} students`);

  // Get catalog year for INFO 2025
  const catalogYear = await prisma.catalogYear.findFirst({
    where: { year: 2025, program: { shortName: "INFO" } },
  });
  if (!catalogYear) {
    throw new Error("Information Technology 2025 catalog year not found. Run main seed first.");
  }

  // Get a registration term (Spring 2027)
  const term = await prisma.academicTerm.findFirst({
    where: { season: "SPRING", year: 2027 },
  });
  if (!term) {
    throw new Error("Spring 2027 term not found. Run main seed first.");
  }

  // Get some courses to include in plans (INFO and CST courses)
  const courses = await prisma.course.findMany({
    where: {
      OR: [
        { subject: "INFO" },
        { subject: "CST" },
        { subject: "MATH" },
      ],
    },
    take: 20,
  });
  if (courses.length === 0) {
    throw new Error("No courses found. Run main seed first.");
  }

  const passwordHash = await hashPassword(LOAD_TEST_PASSWORD);

  // Generate students in batches
  const batchSize = 50;
  const batches = Math.ceil(STUDENT_COUNT / batchSize);

  for (let batch = 0; batch < batches; batch++) {
    const start = batch * batchSize + 1;
    const end = Math.min((batch + 1) * batchSize, STUDENT_COUNT);
    
    console.log(`Processing batch ${batch + 1}/${batches} (students ${start}-${end})`);

    const operations = [];
    
    for (let i = start; i <= end; i++) {
      const studentNum = i.toString().padStart(3, "0");
      const userId = randomUUID();
      const accountId = randomUUID();
      const email = `loadtest-student-${studentNum}@example.test`;
      const firstName = `LoadTest${studentNum}`;
      const lastName = `Student`;

      operations.push(
        prisma.$transaction(async (tx) => {
          // Create user
          await tx.user.upsert({
            where: { email },
            update: {
              name: `${firstName} ${lastName}`,
              emailVerified: true,
              firstName,
              lastName,
              role: UserRole.STUDENT,
            },
            create: {
              id: userId,
              name: `${firstName} ${lastName}`,
              email,
              emailVerified: true,
              firstName,
              lastName,
              role: UserRole.STUDENT,
              accounts: {
                create: {
                  id: accountId,
                  accountId: userId,
                  providerId: "credential",
                  password: passwordHash,
                },
              },
            },
          });

          const user = await tx.user.findUnique({ where: { email } });
          if (!user) throw new Error(`Failed to create user ${email}`);

          // Create student profile (catalogYearId + startConfirmedAt for access)
          await tx.studentProfile.upsert({
            where: { userId: user.id },
            update: {
              catalogYearId: catalogYear.id,
              startConfirmedAt: new Date(),
            },
            create: {
              userId: user.id,
              catalogYearId: catalogYear.id,
              startConfirmedAt: new Date(),
            },
          });

          const profile = await tx.studentProfile.findUnique({
            where: { userId: user.id },
          });
          if (!profile) throw new Error(`Failed to create profile for ${email}`);

          // Create a plan with 4-6 courses
          const courseCount = 4 + (i % 3); // 4, 5, or 6 courses
          const selectedCourses = courses
            .slice(0, courseCount)
            .map((_, idx) => courses[(i + idx) % courses.length]);

          await tx.plannedTerm.upsert({
            where: {
              studentId_termId: {
                studentId: profile.id,
                termId: term.id,
              },
            },
            update: {},
            create: {
              studentId: profile.id,
              termId: term.id,
              status: PlannedTermStatus.DRAFT,
            },
          });

          const plannedTerm = await tx.plannedTerm.findUnique({
            where: {
              studentId_termId: {
                studentId: profile.id,
                termId: term.id,
              },
            },
          });
          if (!plannedTerm) throw new Error(`Failed to create plan for ${email}`);

          // Add courses to plan
          for (const course of selectedCourses) {
            await tx.plannedCourse.upsert({
              where: {
                plannedTermId_courseId: {
                  plannedTermId: plannedTerm.id,
                  courseId: course.id,
                },
              },
              update: {},
              create: {
                plannedTermId: plannedTerm.id,
                courseId: course.id,
              },
            });
          }

          // Add 2-4 completed transcript courses (like test students)
          const transcriptCount = 2 + (i % 3); // 2, 3, or 4 courses
          const completedCourses = courses.slice(courseCount, courseCount + transcriptCount);
          const baseDate = new Date("2024-08-15");
          
          for (let j = 0; j < transcriptCount; j++) {
            await tx.transcriptEntry.create({
              data: {
                studentId: profile.id,
                courseId: completedCourses[j].id,
                credits: completedCourses[j].credits,
                grade: "B", // Passing grade
                status: "COMPLETED",
                source: "NCAT",
                createdAt: new Date(baseDate.getTime() + j * 86400000), // 1 day apart
              },
            });
          }
        })
      );
    }

    // Execute batch
    await Promise.all(operations);
    console.log(`  Completed batch ${batch + 1}/${batches}`);
  }

  console.log(`Successfully seeded ${STUDENT_COUNT} load test students`);
}

async function main() {
  try {
    await seedLoadTestStudents();
  } catch (error) {
    console.error("Error seeding load test data:", error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
