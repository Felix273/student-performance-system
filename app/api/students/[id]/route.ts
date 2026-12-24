import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth-config"
import { prisma } from "@/lib/prisma"
import { requireRole } from "@/lib/authorization"
import { changeClass } from "@/lib/students/changeClass"
import { clientIp, recordPlatformEvent } from "@/lib/platform/audit"
import { isUniqueViolation } from "@/lib/prismaErrors"
import { normalizeKenyanPhone } from "@/lib/sms/phoneUtils"

type Context = { params: Promise<{ id: string }> }

export async function PATCH(request: NextRequest, { params }: Context) {
  try {
    const access = requireRole(await auth(), ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response
    const schoolId = access.user.schoolId!
    const { id } = await params
    const student = await prisma.student.findFirst({ where: { id, schoolId }, select: { id: true } })
    if (!student) return NextResponse.json({ error: "Student not found" }, { status: 404 })

    const body = await request.json().catch(() => null)
    const data: { name?: string; admissionNo?: string; parentPhone?: string | null } = {}
    if (body?.name !== undefined) {
      data.name = String(body.name).trim()
      if (data.name.length < 2 || data.name.length > 120) return NextResponse.json({ error: "Name must be between 2 and 120 characters" }, { status: 400 })
    }
    if (body?.admissionNo !== undefined) {
      data.admissionNo = String(body.admissionNo).trim()
      if (!data.admissionNo || data.admissionNo.length > 50) return NextResponse.json({ error: "Enter an admission number of up to 50 characters" }, { status: 400 })
    }
    if (body?.parentPhone !== undefined) {
      data.parentPhone = body.parentPhone ? normalizeKenyanPhone(String(body.parentPhone)) : null
      if (body.parentPhone && !data.parentPhone) return NextResponse.json({ error: "Enter a valid guardian phone number, for example 0712345678" }, { status: 400 })
    }
    let toClassId: string | undefined
    if (body?.classId !== undefined) {
      const target = await prisma.class.findFirst({ where: { id: String(body.classId), schoolId }, select: { id: true } })
      if (!target) return NextResponse.json({ error: "Class does not belong to your school" }, { status: 400 })
      toClassId = target.id
    }
    if (!Object.keys(data).length && !toClassId) return NextResponse.json({ error: "Nothing to update" }, { status: 400 })

    const updated = await prisma.$transaction(async (tx) => {
      if (toClassId) await changeClass(tx, { schoolId, studentIds: [id], toClassId })
      return tx.student.update({ where: { id }, data, select: { id: true, name: true, admissionNo: true, parentPhone: true, class: { select: { id: true, name: true, grade: true } } } })
    })
    return NextResponse.json(updated)
  } catch (error) {
    if (isUniqueViolation(error)) return NextResponse.json({ error: "That admission number is already in use" }, { status: 409 })
    console.error("Student update error:", error)
    return NextResponse.json({ error: "Unable to update student" }, { status: 500 })
  }
}

/** Only for records created by mistake: a learner with any history is never deleted. */
export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const access = requireRole(await auth(), ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response
    const schoolId = access.user.schoolId!
    const { id } = await params
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Student" WHERE "id" = ${id} AND "schoolId" = ${schoolId} FOR UPDATE`
      const student = await tx.student.findFirst({
        where: { id, schoolId },
        select: { _count: { select: { assessments: true, feePayments: true, attendance: true, cbcEvidence: true, performances: true } } },
      })
      if (!student) return { status: 404 as const, error: "Student not found" }
      const { assessments, feePayments, attendance, cbcEvidence, performances } = student._count
      const history = [[assessments, "assessment result(s)"], [feePayments, "fee payment(s)"], [attendance, "attendance record(s)"], [cbcEvidence, "evidence record(s)"], [performances, "insight(s)"]] as const
      const found = history.filter(([count]) => count > 0).map(([count, label]) => `${count} ${label}`)
      if (found.length) return { status: 409 as const, error: `This learner has ${found.join(", ")}, which deleting would destroy. The record was kept.` }
      await tx.student.delete({ where: { id } })
      return null
    })
    if (result) return NextResponse.json({ error: result.error }, { status: result.status })
    await recordPlatformEvent({ actor: access.user, action: "student.deleted", targetType: "Student", targetId: id, schoolId, ip: clientIp(request.headers) })
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error("Student deletion error:", error)
    return NextResponse.json({ error: "Unable to delete student" }, { status: 500 })
  }
}
