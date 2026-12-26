-- Records which class a learner left and when, so unpaid fees from a finished year
-- stay on the class the learner was in at the time.
CREATE TABLE "StudentClassHistory" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "duringYear" TEXT,
    "leftAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentClassHistory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StudentClassHistory_studentId_leftAt_idx" ON "StudentClassHistory"("studentId", "leftAt");
CREATE INDEX "StudentClassHistory_classId_idx" ON "StudentClassHistory"("classId");
ALTER TABLE "StudentClassHistory" ADD CONSTRAINT "StudentClassHistory_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentClassHistory" ADD CONSTRAINT "StudentClassHistory_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;
