import { NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import { canAccessClass } from "@/lib/authorization"
import { type AttendanceMark, isAttendanceStatus, saveAttendance } from "@/lib/attendance"
import { dateOnly, localDateString } from "@/lib/dates"
import { authenticateMobile, mobileDenied, mobileJson, mobileOptions } from "@/lib/security/mobileAuth"

export const OPTIONS = mobileOptions

const ROLES = ["TEACHER", "SCHOOL_ADMIN"] as const

async function resolveDate(raw: unknown, schoolId: string) {
  // The app sends either a plain date or a full ISO timestamp.
  if (raw) return dateOnly(String(raw).split("T")[0])
  const school = await prisma.school.findUnique({ where: { id: schoolId }, select: { timezone: true } })
  return dateOnly(localDateString(school?.timezone))
}

export async function GET(request: NextRequest) {
  try {
    const authCheck = await authenticateMobile(request, ROLES)
    if (!authCheck.ok) return authCheck.response

    const classId = request.nextUrl.searchParams.get("classId")
    if (!classId) return mobileJson({ error: "Class ID required" }, 400)
    const access = await canAccessClass(authCheck.session, classId)
    if (!access.ok) return mobileDenied(access.response)
    const date = await resolveDate(request.nextUrl.searchParams.get("date"), authCheck.schoolId)
    if (!date) return mobileJson({ error: "Invalid date format" }, 400)

    const students = await prisma.student.findMany({
      where: { classId, schoolId: authCheck.schoolId },
      select: { id: true, name: true, admissionNo: true, attendance: { where: { date }, select: { status: true, remarks: true }, take: 1 } },
      orderBy: { name: "asc" },
    })
    return mobileJson({
      date: date.toISOString().slice(0, 10),
      students: students.map((student) => ({
        id: student.id,
        name: student.name,
        admissionNo: student.admissionNo,
        status: student.attendance[0]?.status || "UNMARKED",
        remarks: student.attendance[0]?.remarks || null,
      })),
    })
  } catch (error) {
    console.error("Mobile attendance fetch error:", error)
    return mobileJson({ error: "Unable to load class roll" }, 500)
  }
}

export async function POST(request: NextRequest) {
  try {
    const authCheck = await authenticateMobile(request, ROLES)
    if (!authCheck.ok) return authCheck.response

    const body = await request.json().catch(() => null)
    if (typeof body?.classId !== "string" || !Array.isArray(body.records) || body.records.length > 1000) {
      return mobileJson({ error: "Class ID and up to 1,000 records are required" }, 400)
    }
    const access = await canAccessClass(authCheck.session, body.classId)
    if (!access.ok) return mobileDenied(access.response)
    const date = await resolveDate(body.date, authCheck.schoolId)
    if (!date) return mobileJson({ error: "Invalid date format (use YYYY-MM-DD)" }, 400)

    const roster = await prisma.student.findMany({ where: { classId: body.classId, schoolId: authCheck.schoolId }, select: { id: true } })
    const enrolled = new Set(roster.map((student) => student.id))
    const marks: AttendanceMark[] = []
    let rejected = 0
    for (const record of body.records) {
      if (record?.status === "UNMARKED") continue
      if (!enrolled.has(record?.studentId) || !isAttendanceStatus(record?.status)) { rejected++; continue }
      marks.push({ studentId: record.studentId, date, status: record.status, remarks: record.remarks ? String(record.remarks).slice(0, 500) : null })
    }
    const saved = await saveAttendance({ schoolId: authCheck.schoolId, actorId: authCheck.userId, marks })
    const savedCount = saved.created + saved.updated
    return mobileJson({ ok: rejected === 0, savedCount, rejectedCount: rejected, message: `Attendance saved for ${savedCount} learner(s).` }, rejected ? 207 : 200)
  } catch (error) {
    console.error("Mobile attendance save error:", error)
    return mobileJson({ error: "Unable to save attendance" }, 500)
  }
}
