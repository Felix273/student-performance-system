import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth-config"
import { prisma } from "@/lib/prisma"
import { requireRole } from "@/lib/authorization"
import { isForeignKeyViolation, isUniqueViolation } from "@/lib/prismaErrors"

type Context = { params: Promise<{ id: string }> }

export async function PATCH(request: NextRequest, { params }: Context) {
  try {
    const access = requireRole(await auth(), ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response
    const { id } = await params
    const body = await request.json().catch(() => null)
    const name = String(body?.name ?? "").trim()
    const grade = String(body?.grade ?? "").trim()
    if (!name || !grade || name.length > 80 || grade.length > 40) return NextResponse.json({ error: "Class name and grade are required" }, { status: 400 })
    const { count } = await prisma.class.updateMany({ where: { id, schoolId: access.user.schoolId! }, data: { name, grade } })
    if (!count) return NextResponse.json({ error: "Class not found" }, { status: 404 })
    return NextResponse.json({ id, name, grade })
  } catch (error) {
    if (isUniqueViolation(error)) return NextResponse.json({ error: "A class with that name already exists" }, { status: 409 })
    console.error("Class update error:", error)
    return NextResponse.json({ error: "Unable to update class" }, { status: 500 })
  }
}

export async function DELETE(_request: NextRequest, { params }: Context) {
  try {
    const access = requireRole(await auth(), ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response
    const { id } = await params
    const target = await prisma.class.findFirst({
      where: { id, schoolId: access.user.schoolId! },
      select: { _count: { select: { students: true, assessments: true, feeStructures: true, timetableEntries: true, classCurriculumAssignments: true } } },
    })
    if (!target) return NextResponse.json({ error: "Class not found" }, { status: 404 })
    const { students, assessments, feeStructures, timetableEntries, classCurriculumAssignments } = target._count
    const linked = [[students, "learner(s)"], [assessments, "assessment(s)"], [feeStructures, "fee plan(s)"], [timetableEntries, "timetable entries"], [classCurriculumAssignments, "curriculum assignment(s)"]] as const
    const found = linked.filter(([count]) => count > 0).map(([count, label]) => `${count} ${label}`)
    if (found.length) return NextResponse.json({ error: `This class still has ${found.join(", ")} and was not deleted.` }, { status: 409 })
    await prisma.class.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (error) {
    if (isForeignKeyViolation(error)) return NextResponse.json({ error: "This class is still in use and was not deleted." }, { status: 409 })
    console.error("Class deletion error:", error)
    return NextResponse.json({ error: "Unable to delete class" }, { status: 500 })
  }
}
