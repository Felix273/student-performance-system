import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth-config"
import { prisma } from "@/lib/prisma"
import { requireRole } from "@/lib/authorization"
import { clientIp, recordPlatformEvent } from "@/lib/platform/audit"

/** Voids a payment. The row and its receipt number are kept, so the ledger stays auditable. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const access = requireRole(await auth(), ["SCHOOL_ADMIN"])
    if (!access.ok) return access.response
    const schoolId = access.user.schoolId!
    const { id } = await params
    const body = await request.json().catch(() => null)
    const reason = String(body?.reason ?? "").trim()
    if (body?.action !== "VOID" || reason.length < 4 || reason.length > 300) {
      return NextResponse.json({ error: "Give a reason of 4 to 300 characters for voiding this payment" }, { status: 400 })
    }
    const payment = await prisma.feePayment.findFirst({ where: { id, feeStructure: { schoolId } }, select: { remarks: true } })
    if (!payment) return NextResponse.json({ error: "Payment not found" }, { status: 404 })

    const note = `Voided ${new Date().toISOString().slice(0, 10)} by ${access.user.name ?? access.user.email}: ${reason}`
    const remarks = [payment.remarks, note].filter(Boolean).join("\n")
    // Conditional write: a second click or a second clerk cannot void twice.
    const { count } = await prisma.feePayment.updateMany({ where: { id, status: { in: ["COMPLETED", "PENDING"] } }, data: { status: "REFUNDED", remarks } })
    if (!count) return NextResponse.json({ error: "This payment has already been voided or failed" }, { status: 409 })
    await recordPlatformEvent({ actor: access.user, action: "fee_payment.voided", targetType: "FeePayment", targetId: id, schoolId, ip: clientIp(request.headers) })
    return NextResponse.json({ id, status: "REFUNDED", remarks })
  } catch (error) {
    console.error("Payment void error:", error)
    return NextResponse.json({ error: "Unable to void payment" }, { status: 500 })
  }
}
