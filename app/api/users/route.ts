import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth-config"
import { prisma } from "@/lib/prisma"
import { hashPassword, passwordProblem } from "@/lib/security/password"
import { requireRole } from "@/lib/authorization"
import { normalizeKenyanPhone } from "@/lib/sms/phoneUtils"
import { checkSchoolCapacity } from "@/lib/platform/subscriptions"

const safeUserSelect = {
  id: true,
  email: true,
  name: true,
  phone: true,
  isActive: true,
  role: true,
  schoolId: true,
  createdAt: true,
  school: { select: { id: true, name: true, domain: true } },
  teacherClasses: {
    select: { id: true, class: { select: { id: true, name: true } }, subject: { select: { id: true, name: true } } },
  },
  children: {
    select: { id: true, student: { select: { id: true, name: true, admissionNo: true, class: { select: { id: true, name: true } } } } },
  },
  studentProfile: { select: { id: true, name: true, admissionNo: true, class: { select: { id: true, name: true } } } },
} as const

export async function POST(request: NextRequest) {
  try {
    const session = await auth()
    const access = requireRole(session, ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response

    const body = await request.json()
    const { email, password, name, phone, role, schoolId: requestSchoolId, classIds = [], studentIds = [] } = body
    if (!email || !password || !name || !["TEACHER", "PARENT", "STUDENT"].includes(role)) {
      return NextResponse.json({ error: "Email, name, password, and a valid role are required" }, { status: 400 })
    }

    const normalizedEmail = String(email).trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) return NextResponse.json({ error: "Enter a valid email address" }, { status: 400 })
    const weakPassword = passwordProblem(password, { email: normalizedEmail })
    if (weakPassword) return NextResponse.json({ error: `Temporary password: ${weakPassword}` }, { status: 400 })
    const normalizedPhone = phone ? normalizeKenyanPhone(String(phone)) : null
    if (phone && !normalizedPhone) return NextResponse.json({ error: "Enter a valid phone number, for example 0712345678" }, { status: 400 })

    const schoolId = access.role === "SCHOOL_ADMIN" ? access.user.schoolId : requestSchoolId
    if (!schoolId) return NextResponse.json({ error: "School ID is required" }, { status: 400 })
    if (!Array.isArray(classIds) || !Array.isArray(studentIds)) {
      return NextResponse.json({ error: "Relationship IDs must be arrays" }, { status: 400 })
    }
    if (role === "TEACHER") {
      const capacity = await checkSchoolCapacity(schoolId, "staff")
      if (!capacity.ok) return NextResponse.json({ error: capacity.error }, { status: 402 })
    }

    const [classes, students, existingUser] = await Promise.all([
      role === "TEACHER" ? prisma.class.findMany({ where: { id: { in: classIds }, schoolId }, select: { id: true } }) : [],
      role === "PARENT" || role === "STUDENT"
        ? prisma.student.findMany({
            where: {
              id: { in: studentIds },
              schoolId,
              ...(role === "STUDENT" ? { userId: null } : {}),
            },
            select: { id: true },
          })
        : [],
      prisma.user.findUnique({ where: { email: normalizedEmail }, select: { id: true } }),
    ])
    if (existingUser) return NextResponse.json({ error: "Email already exists" }, { status: 409 })
    if (role === "TEACHER" && classes.length !== classIds.length) return NextResponse.json({ error: "One or more classes are outside the selected school" }, { status: 400 })
    if (role === "PARENT" && students.length !== studentIds.length) return NextResponse.json({ error: "One or more students are outside the selected school" }, { status: 400 })
    if (role === "STUDENT" && (studentIds.length !== 1 || students.length !== 1)) {
      return NextResponse.json({ error: "Select exactly one unlinked student from this school" }, { status: 400 })
    }

    const passwordHash = await hashPassword(password)
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({ data: { email: normalizedEmail, phone: normalizedPhone, password: passwordHash, name: String(name).trim(), role, schoolId, mustChangePassword: true }, select: { id: true, email: true, name: true, role: true } })
      if (role === "TEACHER" && classIds.length) await tx.teacherClass.createMany({ data: classIds.map((classId: string) => ({ teacherId: created.id, classId })) })
      if (role === "PARENT" && studentIds.length) await tx.parentStudent.createMany({ data: studentIds.map((studentId: string) => ({ parentId: created.id, studentId })) })
      if (role === "STUDENT") {
        const linked = await tx.student.updateMany({
          where: { id: studentIds[0], schoolId, userId: null },
          data: { userId: created.id },
        })
        if (linked.count !== 1) throw new Error("STUDENT_ALREADY_LINKED")
      }
      return created
    })
    return NextResponse.json({ message: "User created successfully", user }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === "STUDENT_ALREADY_LINKED") {
      return NextResponse.json({ error: "This student already has a linked account" }, { status: 409 })
    }
    console.error("User creation error:", error)
    return NextResponse.json({ error: "Unable to create user" }, { status: 500 })
  }
}

export async function GET(request: NextRequest) {
  try {
    const session = await auth()
    const access = requireRole(session, ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response

    const { searchParams } = new URL(request.url)
    const requestedRole = searchParams.get("role")
    const requestedSchoolId = searchParams.get("schoolId")
    const schoolId = access.role === "SCHOOL_ADMIN" ? access.user.schoolId : requestedSchoolId || undefined
    const users = await prisma.user.findMany({
      where: { role: requestedRole && ["TEACHER", "PARENT", "STUDENT"].includes(requestedRole) ? requestedRole as "TEACHER" | "PARENT" | "STUDENT" : { in: ["TEACHER", "PARENT", "STUDENT"] }, schoolId },
      select: safeUserSelect,
      orderBy: { createdAt: "desc" },
    })
    return NextResponse.json(users)
  } catch (error) {
    console.error("User fetch error:", error)
    return NextResponse.json({ error: "Unable to load users" }, { status: 500 })
  }
}
