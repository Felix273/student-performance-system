import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth-config"
import { prisma } from "@/lib/prisma"
import { requireRole } from "@/lib/authorization"
import { changeClass } from "@/lib/students/changeClass"
import { clientIp, recordPlatformEvent } from "@/lib/platform/audit"

/** Moves some or all learners of one class into another, e.g. at year-end promotion. */
export async function POST(request: NextRequest) {
  try {
    const access = requireRole(await auth(), ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response
    const schoolId = access.user.schoolId!
    const body = await request.json().catch(() => null)
    const fromClassId = typeof body?.fromClassId === "string" ? body.fromClassId : ""
    const toClassId = typeof body?.toClassId === "string" ? body.toClassId : ""
    if (!fromClassId || !toClassId || fromClassId === toClassId) return NextResponse.json({ error: "Choose two different classes" }, { status: 400 })
    if (!Array.isArray(body.studentIds) || !body.studentIds.length || body.studentIds.length > 1000) {
      return NextResponse.json({ error: "Select between 1 and 1,000 learners to move" }, { status: 400 })
    }
    const classes = await prisma.class.count({ where: { id: { in: [fromClassId, toClassId] }, schoolId } })
    if (classes !== 2) return NextResponse.json({ error: "Class not found in your school" }, { status: 404 })

    const studentIds: string[] = body.studentIds.map(String)
    const count = await prisma.$transaction((tx) => changeClass(tx, { schoolId, studentIds, fromClassId, toClassId }))
    await recordPlatformEvent({ actor: access.user, action: "students.moved", targetType: "Class", targetId: toClassId, schoolId, metadata: { fromClassId, count }, ip: clientIp(request.headers) })
    return NextResponse.json({ moved: count })
  } catch (error) {
    console.error("Student move error:", error)
    return NextResponse.json({ error: "Unable to move learners" }, { status: 500 })
  }
}
