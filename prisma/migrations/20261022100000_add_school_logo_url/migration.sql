-- Some databases already received this column through `prisma db push`.
ALTER TABLE "School" ADD COLUMN IF NOT EXISTS "logoUrl" TEXT;
