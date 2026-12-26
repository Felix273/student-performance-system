import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { buildFeeStatement, type FeeStatement } from "@/lib/fees/statement"

/** The learner fields a statement is built from, besides their payments. */
export const statementStudentSelect = { classId: true, createdAt: true, classHistory: { select: { classId: true, leftAt: true, duringYear: true } } } as const
export const academicYearSelect = { name: true, endsOn: true, isCurrent: true } as const

type StatementStudent = Prisma.StudentGetPayload<{ select: typeof statementStudentSelect }>
type SchoolYear = Prisma.AcademicYearGetPayload<{ select: typeof academicYearSelect }>

/** Shared by every reader, so the payment API and the screens cannot disagree. */
export function statementBasis(student: StatementStudent, years: SchoolYear[]) {
  return {
    classId: student.classId,
    history: { joinedAt: student.createdAt, classChanges: student.classHistory, yearEnds: years },
    currentYear: years.find((year) => year.isCurrent)?.name,
  }
}

const structureSelect = { id: true, classId: true, term: true, academicYear: true, totalAmount: true, dueDate: true } as const

/** Fee statements for any set of a single school's learners, in a fixed number of queries. */
export async function loadFeeStatements(schoolId: string, where: Prisma.StudentWhereInput = {}, now = new Date()) {
  const [students, structures, years] = await Promise.all([
    prisma.student.findMany({
      where: { AND: [where, { schoolId }] },
      select: {
        id: true,
        ...statementStudentSelect,
        feePayments: { where: { status: "COMPLETED" }, select: { feeStructureId: true, amountPaid: true, status: true } },
      },
    }),
    prisma.feeStructure.findMany({ where: { schoolId }, select: structureSelect }),
    prisma.academicYear.findMany({ where: { schoolId }, select: academicYearSelect }),
  ])
  return new Map<string, FeeStatement>(
    students.map((student) => [
      student.id,
      buildFeeStatement({ ...statementBasis(student, years), structures, payments: student.feePayments, now }),
    ]),
  )
}

export type FeeTotals = { charged: number; paid: number; balance: number; overdue: number; owing: number; learners: number }

export function totalStatements(statements: Iterable<FeeStatement>): FeeTotals {
  const totals: FeeTotals = { charged: 0, paid: 0, balance: 0, overdue: 0, owing: 0, learners: 0 }
  for (const statement of statements) {
    totals.learners++
    totals.charged += statement.charged
    totals.paid += statement.paid
    totals.balance += statement.balance
    totals.overdue += statement.overdue
    if (statement.balance > 0) totals.owing++
  }
  return totals
}

/** What each fee plan bills, has collected and is still owed, taken from the learners' own statements. */
export function totalsByPlan(statements: Iterable<FeeStatement>) {
  const plans = new Map<string, { learners: number; charged: number; paid: number; balance: number }>()
  for (const { lines } of statements) {
    for (const line of lines) {
      const plan = plans.get(line.structureId) ?? { learners: 0, charged: 0, paid: 0, balance: 0 }
      plan.learners++
      plan.charged += line.charged
      plan.paid += line.paid
      plan.balance += line.balance
      plans.set(line.structureId, plan)
    }
  }
  return plans
}
