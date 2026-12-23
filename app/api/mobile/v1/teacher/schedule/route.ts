import { NextRequest } from "next/server"
import type { TimetableDay } from "@prisma/client"
import { localToday } from "@/lib/dates"
import { prisma } from "@/lib/prisma"
import { authenticateMobile, mobileJson, mobileOptions } from "@/lib/security/mobileAuth"

export const OPTIONS = mobileOptions

const DAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"] as const
const isTimetableDay = (value: string): value is TimetableDay => value !== "SUNDAY" && (DAYS as readonly string[]).includes(value)

export async function GET(request: NextRequest) {
  const authCheck = await authenticateMobile(request, ["TEACHER", "SCHOOL_ADMIN"])
  if (!authCheck.ok) return authCheck.response

  const { userId, schoolId } = authCheck

  const searchParams = request.nextUrl.searchParams
  const requestedDay = searchParams.get("day")?.toUpperCase()
  if (requestedDay && !isTimetableDay(requestedDay)) return mobileJson({ error: "Choose a day from Monday to Saturday" }, 400)

  try {
    const [school, currentYear] = await Promise.all([
      prisma.school.findUnique({ where: { id: schoolId }, select: { timezone: true } }),
      prisma.academicYear.findFirst({ where: { schoolId, isCurrent: true }, select: { id: true } }),
    ])
    const today = DAYS[localToday(school?.timezone).getUTCDay()]
    const day: TimetableDay = requestedDay && isTimetableDay(requestedDay) ? requestedDay : isTimetableDay(today) ? today : "MONDAY"
    const lessons = await prisma.timetableEntry.findMany({
      where: {
        schoolId,
        teacherId: userId,
        ...(currentYear ? { academicYearId: currentYear.id } : {}),
        day,
      },
      include: {
        class: { select: { id: true, name: true, grade: true, _count: { select: { students: true } } } },
        subject: { select: { id: true, name: true, code: true } },
        sessions: {
          select: { id: true, state: true },
          take: 1,
        },
      },
      orderBy: { startTime: "asc" },
    })

    return mobileJson(
      {
        day,
        lessons: lessons.map((l) => ({
          id: l.id,
          day: l.day,
          startTime: l.startTime,
          endTime: l.endTime,
          room: l.room || "Room not set",
          notes: l.notes,
          class: {
            id: l.class.id,
            name: l.class.name,
            grade: l.class.grade,
            studentCount: l.class._count.students,
          },
          subject: {
            id: l.subject.id,
            name: l.subject.name,
            code: l.subject.code,
          },
          sessionState: l.sessions[0]?.state || "OPEN",
        })),
      }
    )
  } catch (error) {
    console.error("Mobile teacher schedule error:", error)
    return mobileJson({ error: "Unable to load schedule" }, 500)
  }
}
