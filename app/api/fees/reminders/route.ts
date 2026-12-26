import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth-config"
import { prisma } from "@/lib/prisma"
import { requireRole } from "@/lib/authorization"
import { loadFeeStatements } from "@/lib/fees/ledger"
import { guardianContactSelect, guardianPhones } from "@/lib/sms/recipients"
import { sendSms } from "@/lib/sms/smsService"

export const maxDuration = 60
const MAX_LEARNERS = 100
const CONCURRENCY = 5

/** Texts each selected learner's guardian their own balance. Amounts are recomputed here, never taken from the page. */
export async function POST(request: NextRequest) {
  try {
    const access = requireRole(await auth(), ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response
    const schoolId = access.user.schoolId!
    const body = await request.json().catch(() => null)
    const ids: string[] = Array.isArray(body?.studentIds) ? [...new Set<string>(body.studentIds.map(String))] : []
    if (!ids.length || ids.length > MAX_LEARNERS) return NextResponse.json({ error: `Select between 1 and ${MAX_LEARNERS} learners` }, { status: 400 })

    const [school, students, statements] = await Promise.all([
      prisma.school.findUniqueOrThrow({ where: { id: schoolId }, select: { name: true, contactPhone: true } }),
      prisma.student.findMany({ where: { id: { in: ids }, schoolId }, select: { id: true, name: true, admissionNo: true, ...guardianContactSelect } }),
      loadFeeStatements(schoolId, { id: { in: ids } }),
    ])

    const summary = { sent: 0, simulated: 0, failed: 0, noBalance: 0, noPhone: [] as string[] }
    const queue = students.flatMap((student) => {
      const statement = statements.get(student.id)
      if (!statement || statement.balance <= 0) { summary.noBalance++; return [] }
      const phone = guardianPhones(student)[0]
      if (!phone) { summary.noPhone.push(student.name); return [] }
      const due = statement.nextDueDate?.toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
      const timing = statement.overdue > 0 ? `KES ${statement.overdue.toLocaleString("en-KE")} is past due.` : due ? `Due by ${due}.` : ""
      const contact = school.contactPhone ? ` Queries: ${school.contactPhone}.` : ""
      return [{ phone, message: `${school.name}: Fee balance for ${student.name} (${student.admissionNo}) is KES ${statement.balance.toLocaleString("en-KE")}. ${timing}${contact} Please ignore if already paid.` }]
    })
    for (let start = 0; start < queue.length; start += CONCURRENCY) {
      const results = await Promise.all(queue.slice(start, start + CONCURRENCY).map((item) => sendSms({ to: item.phone, message: item.message, schoolId, category: "FEE_REMINDER", actorId: access.user.id })))
      for (const result of results) {
        if (result.simulated) summary.simulated++
        else if (result.success) summary.sent++
        else summary.failed++
      }
    }
    return NextResponse.json(summary)
  } catch (error) {
    console.error("Fee reminder error:", error)
    return NextResponse.json({ error: "Unable to send fee reminders" }, { status: 500 })
  }
}
