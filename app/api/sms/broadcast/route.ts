import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth-config"
import { requireRole } from "@/lib/authorization"
import { prisma } from "@/lib/prisma"
import { guardianContactSelect, guardianPhones } from "@/lib/sms/recipients"
import { sendSms } from "@/lib/sms/smsService"

async function guardianNumbers(where: { schoolId: string; classId?: string }) {
  const students = await prisma.student.findMany({ where, select: guardianContactSelect })
  return students.flatMap(guardianPhones)
}

export async function GET() {
  try {
    const session = await auth()
    const access = requireRole(session, ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response

    const schoolId = access.user.schoolId
    if (!schoolId) return NextResponse.json({ error: "School not assigned" }, { status: 400 })

    const logs = await prisma.smsDeliveryLog.findMany({
      where: { schoolId },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { sentBy: { select: { name: true, email: true } } },
    })

    return NextResponse.json({ logs })
  } catch (error) {
    console.error("SMS logs fetch error:", error)
    return NextResponse.json({ error: "Unable to load SMS logs" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth()
    const access = requireRole(session, ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response

    const schoolId = access.user.schoolId
    if (!schoolId) return NextResponse.json({ error: "School not assigned" }, { status: 400 })

    const body = await request.json()
    const { targetGroup, classId, customPhones, message } = body

    if (!message || typeof message !== "string" || message.trim().length < 4) {
      return NextResponse.json({ error: "Message must be at least 4 characters" }, { status: 400 })
    }
    if (message.length > 900) {
      return NextResponse.json({ error: "Keep the message under 900 characters" }, { status: 400 })
    }

    const school = await prisma.school.findUnique({
      where: { id: schoolId },
      select: { name: true },
    })
    if (!school) return NextResponse.json({ error: "School not found" }, { status: 404 })

    let phoneNumbers: string[] = []

    if (targetGroup === "CUSTOM" && customPhones) {
      // Split by commas, newlines, or spaces
      phoneNumbers = String(customPhones)
        .split(/[\n,;]+/)
        .map((p) => p.trim())
        .filter(Boolean)
    } else if (targetGroup === "CLASS" && classId) {
      phoneNumbers = await guardianNumbers({ schoolId, classId: String(classId) })
    } else if (targetGroup === "ALL_PARENTS") {
      phoneNumbers = await guardianNumbers({ schoolId })
    } else if (targetGroup === "TEACHERS") {
      const teachers = await prisma.user.findMany({
        where: { schoolId, role: "TEACHER", isActive: true },
        select: { phone: true },
      })
      teachers.forEach((t) => {
        if (t.phone) phoneNumbers.push(t.phone)
      })
    }

    if (phoneNumbers.length === 0) {
      return NextResponse.json({
        error: "No phone numbers found for this audience. Use 'Direct / Test Numbers' to enter a number directly.",
      }, { status: 400 })
    }

    const prefixedMessage = `${school.name}: ${message.trim()}`

    const result = await sendSms({
      to: phoneNumbers,
      message: prefixedMessage,
      schoolId,
      category: "GENERAL_BROADCAST",
      actorId: access.user.id,
    })

    if (!result.success) return NextResponse.json({ error: result.error || "The SMS gateway did not accept any recipient", result }, { status: 502 })
    const summary = result.simulated
      ? `No SMS gateway is configured, so this broadcast was recorded as a simulation for ${result.recipientsCount} recipient(s). Nothing was sent.`
      : `SMS sent to ${result.sentCount} of ${result.recipientsCount} recipient(s).${result.failedCount ? ` ${result.failedCount} failed; see the ledger.` : ""}`
    return NextResponse.json({ message: summary, result })
  } catch (error) {
    console.error("SMS broadcast error:", error)
    return NextResponse.json({ error: "Unable to send SMS broadcast" }, { status: 500 })
  }
}
