import type { Prisma } from "@prisma/client"

/**
 * The only way a learner's class may change. It records the class they left, which is what
 * keeps a finished year's unpaid fees on the right fee plan. Returns how many learners moved.
 */
export async function changeClass(tx: Prisma.TransactionClient, input: { schoolId: string; studentIds: string[]; toClassId: string; fromClassId?: string }) {
  if (!input.studentIds.length) return 0
  // Locked in a fixed order so two moves of the same learners cannot both record the old class, or deadlock.
  await tx.$queryRaw`SELECT "id" FROM "Student" WHERE "id" = ANY(${input.studentIds}) AND "schoolId" = ${input.schoolId} ORDER BY "id" FOR UPDATE`
  const moving = await tx.student.findMany({
    where: { id: { in: input.studentIds }, schoolId: input.schoolId, classId: input.fromClassId ?? { not: input.toClassId } },
    select: { id: true, classId: true },
  })
  if (!moving.length) return 0
  const year = await tx.academicYear.findFirst({ where: { schoolId: input.schoolId, isCurrent: true }, select: { name: true } })
  await tx.studentClassHistory.createMany({ data: moving.map((student) => ({ studentId: student.id, classId: student.classId, duringYear: year?.name ?? null })) })
  const { count } = await tx.student.updateMany({ where: { id: { in: moving.map((student) => student.id) } }, data: { classId: input.toClassId } })
  return count
}
