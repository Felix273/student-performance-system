import { prisma } from "@/lib/prisma"
import { assessSupportNeeds, SUPPORT_RULES } from "@/lib/insights/earlyWarning"

/** Learners with at least one support signal, most urgent first. Teachers only see their own classes. */
export async function loadSupportWatchlist(schoolId: string, options: { teacherId?: string; now?: Date } = {}) {
  const now = options.now ?? new Date()
  const year = await prisma.academicYear.findFirst({ where: { schoolId, isCurrent: true }, select: { startsOn: true } })
  const attendanceSince = new Date(now.getTime() - SUPPORT_RULES.attendanceWindowDays * 24 * 60 * 60 * 1000)
  const students = await prisma.student.findMany({
    where: { schoolId, ...(options.teacherId ? { class: { teachers: { some: { teacherId: options.teacherId } } } } : {}) },
    select: {
      id: true,
      name: true,
      admissionNo: true,
      class: { select: { id: true, name: true } },
      attendance: { where: { date: { gte: attendanceSince } }, select: { date: true, status: true } },
      assessments: {
        where: { assessment: { maxScore: { gt: 0 }, ...(year ? { date: { gte: year.startsOn } } : {}) } },
        select: { score: true, assessment: { select: { maxScore: true, date: true } } },
        orderBy: { assessment: { date: "asc" } },
      },
    },
  })
  const flagged = students
    .map(({ attendance, assessments, ...student }) => ({
      ...student,
      ...assessSupportNeeds({
        attendance,
        scores: assessments.map((result) => ({ percentage: (result.score / result.assessment.maxScore) * 100, date: result.assessment.date })),
      }),
    }))
    .filter((student) => student.signals.length > 0)
    .sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name))
  return { flagged, total: students.length }
}
