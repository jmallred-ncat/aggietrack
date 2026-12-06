-- Non-production test students can store the date the app treats as today.
ALTER TABLE "StudentProfile" ADD COLUMN "testClockOn" TIMESTAMP(3);
