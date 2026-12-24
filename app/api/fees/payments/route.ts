import { NextRequest, NextResponse } from "next/server"
import { randomBytes } from "node:crypto"
import { PaymentMethod, PaymentStatus } from "@prisma/client"
import { auth } from "@/lib/auth-config"
import { prisma } from "@/lib/prisma"
import { requireRole } from "@/lib/authorization"
import { runAfterResponse } from "@/lib/background"
import { academicYearSelect, statementBasis, statementStudentSelect } from "@/lib/fees/ledger"
import { buildFeeStatement, outstandingOn, roundMoney } from "@/lib/fees/statement"
import { automaticSmsEnabled, guardianContactSelect, guardianPhones } from "@/lib/sms/recipients"
import { sendSms } from "@/lib/sms/smsService"

const methods = new Set(Object.values(PaymentMethod))
const statuses = new Set(Object.values(PaymentStatus))

const METHOD_LABELS: Record<PaymentMethod, string> = { MOBILE_MONEY: "M-PESA", CASH: "cash", BANK_TRANSFER: "bank transfer", CHEQUE: "cheque", ONLINE: "online payment" }

const paymentInclude = {
  student: { select: { id: true, name: true, admissionNo: true, class: { select: { id: true, name: true } } } },
  feeStructure: { select: { id: true, term: true, academicYear: true, totalAmount: true, class: { select: { id: true, name: true } } } },
} as const

function newReceiptNumber() {
  return `RCPT-${new Date().getFullYear()}-${Date.now().toString(36).toUpperCase()}${randomBytes(2).toString("hex").toUpperCase()}`
}

function scopeFor(access: { role: string; user: { schoolId?: string | null } }, requestedSchoolId?: string | null) {
  return access.role === "SCHOOL_ADMIN" ? access.user.schoolId : requestedSchoolId || undefined
}

export async function GET(request: NextRequest) {
  try {
    const session = await auth()
    const access = requireRole(session, ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response

    const { searchParams } = new URL(request.url)
    const schoolId = scopeFor(access, searchParams.get("schoolId"))
    if (!schoolId) return NextResponse.json({ error: "School is required" }, { status: 400 })

    const feeStructureId = searchParams.get("feeStructureId")
    const studentId = searchParams.get("studentId")
    const status = searchParams.get("status")

    const payments = await prisma.feePayment.findMany({
      where: {
        feeStructure: { schoolId, ...(feeStructureId ? { id: feeStructureId } : {}) },
        ...(studentId ? { studentId } : {}),
        ...(status && statuses.has(status as PaymentStatus) ? { status: status as PaymentStatus } : {}),
      },
      include: paymentInclude,
      orderBy: [{ paymentDate: "desc" }, { createdAt: "desc" }],
    })

    return NextResponse.json(payments)
  } catch (error) {
    console.error("Fee payments fetch error:", error)
    return NextResponse.json({ error: "Unable to load fee payments" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth()
    const access = requireRole(session, ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response

    const body = await request.json()
    const requestedSchoolId = typeof body.schoolId === "string" ? body.schoolId : null
    const schoolId = scopeFor(access, requestedSchoolId)
    const feeStructureId = String(body.feeStructureId || "")
    const studentId = String(body.studentId || "")
    const amountPaid = roundMoney(Number(body.amountPaid))
    const paymentDate = new Date(body.paymentDate || new Date())
    const paymentMethod = String(body.paymentMethod || "")
    const status = String(body.status || "COMPLETED")
    const transactionId = body.transactionId ? String(body.transactionId).trim().toUpperCase() || null : null
    const remarks = body.remarks ? String(body.remarks).trim().slice(0, 1000) : null

    const receiptNumber = String(body.receiptNumber || "").trim() || newReceiptNumber()
    const paidBy = String(body.paidBy || "").trim() || "Parent / Guardian"
    const collectedBy = access.user.name ?? access.user.email ?? "School Administrator"

    if (
      !schoolId ||
      !feeStructureId ||
      !studentId ||
      !Number.isFinite(amountPaid) ||
      amountPaid <= 0 ||
      Number.isNaN(paymentDate.getTime()) ||
      !methods.has(paymentMethod as PaymentMethod) ||
      !statuses.has(status as PaymentStatus)
    ) {
      return NextResponse.json(
        { error: "A valid fee structure, student, positive amount, date, payment method, and status are required" },
        { status: 400 }
      )
    }

    const outcome = await prisma.$transaction(async (tx) => {
      // Serialises payments for one learner so two clerks cannot both spend the same balance.
      await tx.$queryRaw`SELECT "id" FROM "Student" WHERE "id" = ${studentId} AND "schoolId" = ${schoolId} FOR UPDATE`
      // Stops the plan being changed to another class or term while this payment is recorded.
      await tx.$queryRaw`SELECT "id" FROM "FeeStructure" WHERE "id" = ${feeStructureId} AND "schoolId" = ${schoolId} FOR SHARE`

      const [structures, student, years] = await Promise.all([
        tx.feeStructure.findMany({ where: { schoolId }, select: { id: true, classId: true, term: true, academicYear: true, totalAmount: true, dueDate: true } }),
        tx.student.findFirst({
          where: { id: studentId, schoolId },
          select: { name: true, admissionNo: true, ...statementStudentSelect, school: { select: { name: true } }, ...guardianContactSelect, feePayments: { select: { feeStructureId: true, amountPaid: true, status: true, transactionId: true } } },
        }),
        tx.academicYear.findMany({ where: { schoolId }, select: academicYearSelect }),
      ])
      const structure = structures.find((item) => item.id === feeStructureId)
      if (!structure) return { error: "Fee structure not found in this school", code: 404 as const }
      if (!student) return { error: "Student not found in this school", code: 404 as const }

      const statement = buildFeeStatement({ ...statementBasis(student, years), structures, payments: student.feePayments })
      const outstanding = outstandingOn(statement, structure, student.classId)
      if (outstanding === null) {
        return { error: "This learner is not billed on that fee plan. Choose the plan for their class, or the one they have already paid against this term.", code: 400 as const }
      }
      if (status === PaymentStatus.COMPLETED && amountPaid > outstanding) {
        return { error: `Payment exceeds the student's outstanding balance of KES ${outstanding.toLocaleString("en-KE")}`, code: 400 as const }
      }
      // One reference may legitimately cover siblings, but never the same learner twice.
      if (transactionId && student.feePayments.some((item) => item.transactionId?.toUpperCase() === transactionId && (item.status === "COMPLETED" || item.status === "PENDING"))) {
        return { error: `Reference ${transactionId} is already recorded for this learner`, code: 409 as const }
      }

      const payment = await tx.feePayment.create({
        data: { studentId, feeStructureId, amountPaid, paymentDate, paymentMethod: paymentMethod as PaymentMethod, transactionId, receiptNumber, remarks, paidBy, collectedBy, status: status as PaymentStatus },
        include: paymentInclude,
      })
      return { payment, student, balance: status === PaymentStatus.COMPLETED ? roundMoney(outstanding - amountPaid) : outstanding }
    })
    if ("error" in outcome) return NextResponse.json({ error: outcome.error }, { status: outcome.code })
    const { payment, student, balance } = outcome

    const parentPhone = guardianPhones(student)[0]
    if (parentPhone && payment.status === PaymentStatus.COMPLETED) {
      const via = [METHOD_LABELS[payment.paymentMethod], transactionId].filter(Boolean).join(" ")
      runAfterResponse("Payment receipt SMS", async () => {
        if (!(await automaticSmsEnabled(schoolId))) return
        await sendSms({
          to: parentPhone,
          message: `${student.school.name}: Confirmed KES ${amountPaid.toLocaleString("en-KE")} received for ${student.name} (${student.admissionNo}) via ${via}. Term balance: KES ${balance.toLocaleString("en-KE")}. Receipt: ${receiptNumber}. Thank you.`,
          schoolId,
          category: "FEE_RECEIPT",
          actorId: access.user.id,
        })
      })
    }

    return NextResponse.json({ message: "Payment recorded successfully", payment, balance }, { status: 201 })
  } catch (error: unknown) {
    if (typeof error === "object" && error && "code" in error && error.code === "P2002") {
      return NextResponse.json({ error: "Receipt number already exists" }, { status: 409 })
    }
    console.error("Fee payment creation error:", error)
    return NextResponse.json({ error: "Unable to record fee payment" }, { status: 500 })
  }
}
