import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth-config"
import { prisma } from "@/lib/prisma"
import { hashPassword, passwordProblem } from "@/lib/security/password"
import { normalizeKenyanPhone } from "@/lib/sms/phoneUtils"
import { requireRole } from "@/lib/authorization"

const MANAGED_ROLES = ["TEACHER", "PARENT", "STUDENT"] as const

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth()
    const access = requireRole(session, ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response

    const { id } = await params
    const schoolId = access.user.schoolId
    if (!schoolId) return NextResponse.json({ error: "School not assigned" }, { status: 400 })

    const targetUser = await prisma.user.findFirst({
      // Fellow administrators are managed by the platform, not by each other.
      where: { id, schoolId, role: { in: [...MANAGED_ROLES] } },
      select: { id: true, email: true, role: true, studentProfile: { select: { id: true } }, _count: { select: { teacherClasses: true, timetableEntries: true, children: true } } },
    })

    if (!targetUser) {
      return NextResponse.json({ error: "User not found in your school" }, { status: 404 })
    }

    const body = await request.json()
    const { name, email, phone, role, isActive, password, classIds } = body

    const updateData: {
      name?: string
      email?: string
      role?: "TEACHER" | "PARENT" | "STUDENT"
      isActive?: boolean
      password?: string
      mustChangePassword?: boolean
      phone?: string | null
      sessionVersion?: { increment: number }
      failedLoginCount?: number
      lockedUntil?: null
    } = {}

    if (name && typeof name === "string") {
      const trimmed = name.trim()
      if (trimmed.length < 2) return NextResponse.json({ error: "Name is too short" }, { status: 400 })
      updateData.name = trimmed
    }

    if (email && typeof email === "string") {
      const trimmedEmail = email.trim().toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        return NextResponse.json({ error: "Invalid email format" }, { status: 400 })
      }
      if (trimmedEmail !== targetUser.email) {
        const existing = await prisma.user.findUnique({ where: { email: trimmedEmail } })
        if (existing) {
          return NextResponse.json({ error: "This email address is already in use" }, { status: 409 })
        }
        updateData.email = trimmedEmail
      }
    }

    if (role && role !== targetUser.role && MANAGED_ROLES.includes(role)) {
      if (targetUser.studentProfile || targetUser._count.teacherClasses || targetUser._count.timetableEntries || targetUser._count.children) {
        return NextResponse.json({ error: "Remove this account's class, timetable and learner links before changing its role" }, { status: 409 })
      }
      updateData.role = role
    }

    if (phone !== undefined) {
      const normalized = phone ? normalizeKenyanPhone(String(phone)) : null
      if (phone && !normalized) return NextResponse.json({ error: "Enter a valid phone number, for example 0712345678" }, { status: 400 })
      updateData.phone = normalized
    }

    if (typeof isActive === "boolean") {
      if (id === access.user.id && !isActive) {
        return NextResponse.json({ error: "You cannot deactivate your own account" }, { status: 400 })
      }
      updateData.isActive = isActive
    }

    if (password) {
      const problem = passwordProblem(password, { email: updateData.email ?? targetUser.email })
      if (problem) return NextResponse.json({ error: `Temporary password: ${problem}` }, { status: 400 })
      updateData.password = await hashPassword(password)
      updateData.mustChangePassword = true
      // Whoever knew the old password is signed out, and a locked-out user can get back in.
      updateData.sessionVersion = { increment: 1 }
      updateData.failedLoginCount = 0
      updateData.lockedUntil = null
    }

    // `classIds` is only the class-teacher list; subject assignments are managed separately.
    const homeroomIds = Array.isArray(classIds) && targetUser.role === "TEACHER" ? [...new Set(classIds.map(String))] : null
    if (homeroomIds?.length && (await prisma.class.count({ where: { id: { in: homeroomIds }, schoolId } })) !== homeroomIds.length) {
      return NextResponse.json({ error: "One or more classes are outside your school" }, { status: 400 })
    }

    const updated = await prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id },
        data: updateData,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          isActive: true,
          createdAt: true,
        },
      })

      if (homeroomIds) {
        await tx.teacherClass.deleteMany({
          where: { teacherId: id, subjectId: null },
        })

        if (homeroomIds.length > 0) {
          await tx.teacherClass.createMany({
            data: homeroomIds.map((cId) => ({
              teacherId: id,
              classId: cId,
              subjectId: null,
            })),
            skipDuplicates: true,
          })
        }
      }

      return user
    })

    return NextResponse.json({ user: updated, message: "User updated successfully" })
  } catch (error) {
    console.error("User update error:", error)
    return NextResponse.json({ error: "Unable to update user" }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth()
    const access = requireRole(session, ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response

    const { id } = await params
    const schoolId = access.user.schoolId
    if (!schoolId) return NextResponse.json({ error: "School not assigned" }, { status: 400 })

    if (id === access.user.id) {
      return NextResponse.json({ error: "You cannot delete your own account" }, { status: 400 })
    }

    const targetUser = await prisma.user.findFirst({
      where: { id, schoolId, role: { in: [...MANAGED_ROLES] } },
      select: { id: true },
    })

    if (!targetUser) {
      return NextResponse.json({ error: "User not found in your school" }, { status: 404 })
    }

    await prisma.$transaction(async (tx) => {
      await tx.teacherClass.deleteMany({ where: { teacherId: id } })
      await tx.parentStudent.deleteMany({ where: { parentId: id } })
      await tx.user.delete({ where: { id } })
    })

    return NextResponse.json({ ok: true, message: "User account removed." })
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && (error.code === "P2003" || error.code === "P2014")) {
      return NextResponse.json({ error: "This account is part of the assessment audit trail and cannot be deleted. Deactivate it instead." }, { status: 409 })
    }
    console.error("User deletion error:", error)
    return NextResponse.json({ error: "Unable to remove user account" }, { status: 500 })
  }
}
