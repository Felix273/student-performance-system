/**
 * The one definition of what a learner owes. Every screen, SMS and API must use
 * this rather than re-deriving balances.
 *
 * Rules
 * - One charge per academic year + term. If the learner has already paid against a
 *   plan for that term, that plan is the charge (so a class move never double-bills);
 *   otherwise it is the current class's plan.
 * - All completed payments for a term count towards that term, whichever plan they
 *   were recorded on.
 * - Earlier years are only included when the learner has payments in them. Class
 *   history is not stored, so an unpaid plan from a past year cannot be attributed
 *   safely to a learner who may have been in a different class then.
 */
export type StatementStructure = {
  id: string
  classId: string
  term: string
  academicYear: string
  totalAmount: number
  dueDate: Date
}
export type StatementPayment = { feeStructureId: string; amountPaid: number; status: string }

export type StatementLine = {
  structureId: string
  term: string
  academicYear: string
  dueDate: Date
  charged: number
  paid: number
  balance: number
  overdue: boolean
}

export type FeeStatement = {
  lines: StatementLine[]
  charged: number
  paid: number
  balance: number
  overdue: number
  credit: number
  nextDueDate: Date | null
}

export const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

export function billingYear(structures: { academicYear: string }[], currentYear?: string | null) {
  if (currentYear && structures.some((item) => item.academicYear === currentYear)) return currentYear
  return structures.map((item) => item.academicYear).sort().at(-1) ?? null
}

export function buildFeeStatement(input: {
  classId: string
  structures: StatementStructure[]
  payments: StatementPayment[]
  currentYear?: string | null
  now?: Date
}): FeeStatement {
  const now = input.now ?? new Date()
  const byId = new Map(input.structures.map((item) => [item.id, item]))
  const completed = input.payments.filter((item) => item.status === "COMPLETED" && byId.has(item.feeStructureId))
  const year = billingYear(input.structures.filter((item) => item.classId === input.classId), input.currentYear)
  const termKey = (item: StatementStructure) => `${item.academicYear}\u0000${item.term}`

  const paidByTerm = new Map<string, number>()
  const paidStructures = new Map<string, StatementStructure[]>()
  for (const payment of completed) {
    const structure = byId.get(payment.feeStructureId)!
    const key = termKey(structure)
    paidByTerm.set(key, (paidByTerm.get(key) ?? 0) + payment.amountPaid)
    paidStructures.set(key, [...(paidStructures.get(key) ?? []), structure])
  }

  const charges = new Map<string, StatementStructure>()
  for (const structure of input.structures) {
    if (structure.classId === input.classId && structure.academicYear === year) charges.set(termKey(structure), structure)
  }
  for (const [key, candidates] of paidStructures) {
    charges.set(key, candidates.find((item) => item.classId === input.classId) ?? candidates[0])
  }

  const lines = [...charges.entries()]
    .map(([key, structure]) => {
      const paid = roundMoney(paidByTerm.get(key) ?? 0)
      const balance = roundMoney(Math.max(structure.totalAmount - paid, 0))
      return {
        structureId: structure.id,
        term: structure.term,
        academicYear: structure.academicYear,
        dueDate: structure.dueDate,
        charged: roundMoney(structure.totalAmount),
        paid,
        balance,
        overdue: balance > 0 && structure.dueDate < now,
      }
    })
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())

  const sum = (pick: (line: StatementLine) => number) => roundMoney(lines.reduce((total, line) => total + pick(line), 0))
  return {
    lines,
    charged: sum((line) => line.charged),
    paid: sum((line) => line.paid),
    balance: sum((line) => line.balance),
    overdue: sum((line) => (line.overdue ? line.balance : 0)),
    credit: sum((line) => Math.max(line.paid - line.charged, 0)),
    nextDueDate: lines.find((line) => line.balance > 0)?.dueDate ?? null,
  }
}

/**
 * What may still be paid against one plan, or null when the learner is not billed on it.
 * Shared by the payment form and the API so both always agree.
 */
export function outstandingOn(statement: { lines: Pick<StatementLine, "structureId" | "term" | "academicYear" | "balance">[] }, structure: Pick<StatementStructure, "id" | "classId" | "term" | "academicYear" | "totalAmount">, studentClassId: string) {
  const line = statement.lines.find((item) => item.term === structure.term && item.academicYear === structure.academicYear)
  if (line) return line.structureId === structure.id ? line.balance : null
  // An unpaid plan from an earlier year: not assumed owed, but arrears can still be collected on it.
  return structure.classId === studentClassId ? roundMoney(structure.totalAmount) : null
}
