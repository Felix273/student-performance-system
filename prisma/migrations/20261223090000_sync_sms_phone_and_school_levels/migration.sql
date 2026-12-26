-- Brings the migration history back in line with schema.prisma.
-- Every statement is idempotent: some databases already received these
-- changes through `prisma db push`, others were built only from migrations.

ALTER TYPE "SchoolLevel" ADD VALUE IF NOT EXISTS 'PRE_PRIMARY';
ALTER TYPE "SchoolLevel" ADD VALUE IF NOT EXISTS 'PRIMARY_AND_JUNIOR';

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "phone" TEXT;
ALTER TABLE "Student" ADD COLUMN IF NOT EXISTS "parentPhone" TEXT;
ALTER TABLE "ParentNotificationPreference" ADD COLUMN IF NOT EXISTS "smsEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "SchoolNotificationPreference" ADD COLUMN IF NOT EXISTS "smsEnabled" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS "SmsDeliveryLog" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "messageId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "cost" TEXT,
    "category" TEXT NOT NULL DEFAULT 'GENERAL',
    "sentById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SmsDeliveryLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SmsDeliveryLog_schoolId_createdAt_idx" ON "SmsDeliveryLog"("schoolId", "createdAt");
CREATE INDEX IF NOT EXISTS "SmsDeliveryLog_recipient_idx" ON "SmsDeliveryLog"("recipient");

ALTER TABLE "SmsDeliveryLog" DROP CONSTRAINT IF EXISTS "SmsDeliveryLog_schoolId_fkey";
ALTER TABLE "SmsDeliveryLog" ADD CONSTRAINT "SmsDeliveryLog_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SmsDeliveryLog" DROP CONSTRAINT IF EXISTS "SmsDeliveryLog_sentById_fkey";
ALTER TABLE "SmsDeliveryLog" ADD CONSTRAINT "SmsDeliveryLog_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "EvidenceModerationDecision" DROP CONSTRAINT IF EXISTS "EvidenceModerationDecision_reviewerId_fkey";
ALTER TABLE "EvidenceModerationDecision" ADD CONSTRAINT "EvidenceModerationDecision_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EvidenceAuditEvent" DROP CONSTRAINT IF EXISTS "EvidenceAuditEvent_actorId_fkey";
ALTER TABLE "EvidenceAuditEvent" ADD CONSTRAINT "EvidenceAuditEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP INDEX IF EXISTS "CbcPerformanceBandMap_classId_idx";
DROP INDEX IF EXISTS "CbcPerformanceBandMap_schoolId_academicYearId_idx";
DROP INDEX IF EXISTS "CbcPerformanceBandMap_subjectId_idx";

DO $$
BEGIN
  IF to_regclass('"CbcPerformanceBandMap_schoolId_academicYearId_scope_scopeCode_s"') IS NOT NULL
     AND to_regclass('"CbcPerformanceBandMap_schoolId_academicYearId_scope_scopeCo_key"') IS NULL THEN
    ALTER INDEX "CbcPerformanceBandMap_schoolId_academicYearId_scope_scopeCode_s" RENAME TO "CbcPerformanceBandMap_schoolId_academicYearId_scope_scopeCo_key";
  END IF;
  IF to_regclass('"CbcPerformanceBandMap_schoolId_academicYearId_scope_subjectCode"') IS NOT NULL
     AND to_regclass('"CbcPerformanceBandMap_schoolId_academicYearId_scope_subject_idx"') IS NULL THEN
    ALTER INDEX "CbcPerformanceBandMap_schoolId_academicYearId_scope_subjectCode" RENAME TO "CbcPerformanceBandMap_schoolId_academicYearId_scope_subject_idx";
  END IF;
END $$;
