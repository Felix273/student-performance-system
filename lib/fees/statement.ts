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
 * - Unpaid plans from an earlier year are carried over on the class the learner was in when
 *   that year's last plan fell due or the next year was made current, provided they had joined by the end of that year.
 * - Class changes are only recorded from 2026, so years before that appear only when the
 *   learner has payments in them.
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

/** What is needed to bill a finished year: when the learner joined, the classes they left, and when each year ended. */
export type StatementHistory = {
  joinedAt: Date
  classChanges: { classId: string; leftAt: Date; duringYear?: string | null }[]
  yearEnds: { name: string; endsOn: Date }[]
}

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
  /** The part of the balance that belongs to earlier years. */
  broughtForward: number
}

export const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

const FIRST_YEAR_WITH_CLASS_HISTORY = 2026
const yearNumber = (name: string) => Number(name.match(/\d{4}/)?.[0] ?? 0)

/** The year being billed now. It may have no plans yet, when a new year has just been made current. */
export function billingYear(structures: { academicYear: string }[], currentYear?: string | null) {
  const years = [...new Set(structures.map((item) => item.academicYear))].sort()
  const latest = years.at(-1) ?? null
  if (!currentYear || !latest) return latest
  const match = years.find((year) => year === currentYear) ?? years.find((year) => yearNumber(year) > 0 && yearNumber(year) === yearNumber(currentYear))
  if (match) return match
  return yearNumber(currentYear) > yearNumber(latest) ? currentYear : latest
}

/** The class whose plans a learner owes for a finished year, or null when they do not owe that year. */
function classInYear(year: string, structures: StatementStructure[], classId: string, history: StatementHistory) {
  const end = history.yearEnds.find((item) => item.name === year) ?? history.yearEnds.find((item) => yearNumber(item.name) === yearNumber(year))
  const endsOn = end?.endsOn ?? new Date(Date.UTC(yearNumber(year), 11, 31, 23, 59, 59))
  if (history.joinedAt.getTime() >= endsOn.getTime() + 86_400_000) return null
  const lastDue = Math.max(...structures.filter((item) => item.academicYear === year).map((item) => item.dueDate.getTime()))
  const asOf = Math.min(lastDue, endsOn.getTime())
  // A promotion is often made before the old year's last due date, once the new year is current.
  const afterYear = (item: StatementHistory["classChanges"][number]) => item.leftAt.getTime() > asOf || yearNumber(item.duringYear ?? "") > yearNumber(year)
  const left = history.classChanges.filter(afterYear).sort((a, b) => a.leftAt.getTime() - b.leftAt.getTime())
  return left[0]?.classId ?? classId
}

export function buildFeeStatement(input: {
  classId: string
  structures: StatementStructure[]
  payments: StatementPayment[]
  history: StatementHistory
  currentYear?: string | null
  now?: Date
}): FeeStatement {
  const now = input.now ?? new Date()
  const byId = new Map(input.structures.map((item) => [item.id, item]))
  const completed = input.payments.filter((item) => item.status === "COMPLETED" && byId.has(item.feeStructureId))
  const year = billingYear(input.structures, input.currentYear)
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
  const billedClass = new Map<string, string | null>()
  for (const name of new Set(input.structures.map((item) => item.academicYear))) {
    if (name === year) billedClass.set(name, input.classId)
    else if (year && yearNumber(name) >= FIRST_YEAR_WITH_CLASS_HISTORY && yearNumber(name) < yearNumber(year)) billedClass.set(name, classInYear(name, input.structures, input.classId, input.history))
  }
  for (const structure of input.structures) {
    if (billedClass.get(structure.academicYear) === structure.classId) charges.set(termKey(structure), structure)
  }
  for (const [key, candidates] of paidStructures) {
    const expected = billedClass.get(candidates[0].academicYear) ?? input.classId
    charges.set(key, candidates.find((item) => item.classId === expected) ?? candidates[0])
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
    broughtForward: sum((line) => (year && yearNumber(line.academicYear) < yearNumber(year) ? line.balance : 0)),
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
  // A plan not billed to them, such as next year's or one from before class history: it can still be paid.
  return structure.classId === studentClassId ? roundMoney(structure.totalAmount) : null
}
