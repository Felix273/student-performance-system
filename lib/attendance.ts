import type { AttendanceStatus } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { runAfterResponse } from "@/lib/background"
import { localDateString } from "@/lib/dates"
import { automaticSmsEnabled, guardianContactSelect, guardianPhones } from "@/lib/sms/recipients"
import { sendSms } from "@/lib/sms/smsService"

export const ATTENDANCE_STATUSES = ["PRESENT", "ABSENT", "LATE", "EXCUSED"] as const
export function isAttendanceStatus(value: unknown): value is AttendanceStatus {
  return typeof value === "string" && (ATTENDANCE_STATUSES as readonly string[]).includes(value)
}

export type AttendanceMark = { studentId: string; date: Date; status: AttendanceStatus; remarks: string | null }

/**
 * Saves marks already validated against the class, atomically, and texts guardians of
 * learners newly marked absent today. Re-saving a register or correcting an old one
 * never sends a second or misdated alert.
 */
export async function saveAttendance(input: { schoolId: string; actorId: string; marks: AttendanceMark[] }) {
  // Last mark wins when a payload repeats a learner and date.
  const marks = [...new Map(input.marks.map((mark) => [`${mark.studentId}|${mark.date.toISOString()}`, mark])).values()]
  if (!marks.length) return { created: 0, updated: 0 }

  const existing = await prisma.attendance.findMany({
    where: { studentId: { in: [...new Set(marks.map((mark) => mark.studentId))] }, date: { in: [...new Map(marks.map((mark) => [mark.date.getTime(), mark.date])).values()] } },
    select: { studentId: true, date: true, status: true },
  })
  const previous = new Map(existing.map((item) => [`${item.studentId}|${item.date.toISOString()}`, item.status]))
  const before = (mark: AttendanceMark) => previous.get(`${mark.studentId}|${mark.date.toISOString()}`)

  await prisma.$transaction(marks.map((mark) => prisma.attendance.upsert({
    where: { studentId_date: { studentId: mark.studentId, date: mark.date } },
    update: { status: mark.status, remarks: mark.remarks, createdBy: input.actorId },
    create: { ...mark, createdBy: input.actorId },
  })))

  queueAbsenceAlerts(input.schoolId, input.actorId, marks.filter((mark) => mark.status === "ABSENT" && before(mark) !== "ABSENT"))

  const updated = marks.filter((mark) => before(mark)).length
  return { created: marks.length - updated, updated }
}

/** Texts guardians once the response is sent. Pass only learners who were not already marked absent. */
export function queueAbsenceAlerts(schoolId: string, actorId: string, newlyAbsent: AttendanceMark[]) {
  if (newlyAbsent.length) runAfterResponse("Absence alerts", () => sendAbsenceAlerts(schoolId, actorId, newlyAbsent))
}

async function sendAbsenceAlerts(schoolId: string, actorId: string, marks: AttendanceMark[]) {
  if (!(await automaticSmsEnabled(schoolId))) return
  const school = await prisma.school.findUnique({ where: { id: schoolId }, select: { name: true, contactPhone: true, timezone: true } })
  if (!school) return
  const today = localDateString(school.timezone)
  const ids = marks.filter((mark) => mark.date.toISOString().slice(0, 10) === today).map((mark) => mark.studentId)
  if (!ids.length) return
  const students = await prisma.student.findMany({ where: { id: { in: ids }, schoolId }, select: { name: true, ...guardianContactSelect } })
  const contact = school.contactPhone ? ` Contact: ${school.contactPhone}.` : ""
  for (const student of students) {
    const phone = guardianPhones(student)[0]
    if (!phone) continue
    await sendSms({
      to: phone,
      message: `${school.name}: Dear Parent, ${student.name} was marked ABSENT today (${today}).${contact} Thank you.`,
      schoolId,
      category: "ATTENDANCE_ALERT",
      actorId,
    })
  }
}
