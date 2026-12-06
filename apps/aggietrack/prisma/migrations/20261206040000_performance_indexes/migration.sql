-- Performance indexes for load test
-- CreateIndex
CREATE INDEX IF NOT EXISTS "TranscriptEntry_studentId_courseId_idx" ON "TranscriptEntry"("studentId", "courseId");

-- CreateIndex  
CREATE INDEX IF NOT EXISTS "PlannedCourse_plannedTermId_idx" ON "PlannedCourse"("plannedTermId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CourseAttribute_catalogYearId_courseId_idx" ON "CourseAttribute"("catalogYearId", "courseId");
