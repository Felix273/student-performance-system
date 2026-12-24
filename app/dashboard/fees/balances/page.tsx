import Link from "next/link"
import { redirect } from "next/navigation"
import { auth } from "@/lib/auth-config"
import { prisma } from "@/lib/prisma"
import { loadFeeStatements } from "@/lib/fees/ledger"
import { guardianContactSelect, guardianPhones } from "@/lib/sms/recipients"
import { smsGatewayMode } from "@/lib/sms/smsService"
import BalancesClient from "./BalancesClient"

export const metadata = { title: "Fee Balances | Fentech StudentOS" }

export default async function FeeBalancesPage() {
  const session = await auth()
  if (!session || session.user.role !== "SCHOOL_ADMIN" || !session.user.schoolId) redirect("/dashboard")
  const schoolId = session.user.schoolId
  const [students, statements] = await Promise.all([
    prisma.student.findMany({
      where: { schoolId },
      select: { id: true, name: true, admissionNo: true, class: { select: { id: true, name: true } }, ...guardianContactSelect },
      orderBy: { name: "asc" },
    }),
    loadFeeStatements(schoolId),
  ])
  const rows = students
    .flatMap((student) => {
      const statement = statements.get(student.id)
      if (!statement || statement.balance <= 0) return []
      return [{
        id: student.id,
        name: student.name,
        admissionNo: student.admissionNo,
        classId: student.class.id,
        className: student.class.name,
        charged: statement.charged,
        paid: statement.paid,
        balance: statement.balance,
        overdue: statement.overdue,
        broughtForward: statement.broughtForward,
        reachable: guardianPhones(student).length > 0,
      }]
    })
    .sort((a, b) => b.overdue - a.overdue || b.balance - a.balance)

  return (
    <div className="space-y-8 animate-fade-in">
      <section className="border-b border-[#e0e2e8] pb-8">
        <Link href="/dashboard/fees" className="text-xs font-medium text-[#4262ff]">← Fees</Link>
        <h1 className="mt-5 text-4xl font-medium tracking-[-.055em] text-[#1c1c1e] sm:text-5xl">Fee balances</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-[#6b6f7e]">Every learner who still owes fees, with the largest overdue amounts first. Balances cover all plans set for this academic year. Unpaid fees from earlier years, starting with 2026, are carried over.</p>
      </section>
      <BalancesClient rows={rows} learners={students.length} gatewayMode={smsGatewayMode()} />
    </div>
  )
}
