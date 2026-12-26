import assert from "node:assert/strict"
import test from "node:test"
import { loadApp } from "./helpers/app-harness.mjs"

const { load, restore } = loadApp()
test.after(restore)

const { buildFeeStatement, outstandingOn } = load("lib/fees/statement.ts")
const { assessSupportNeeds } = load("lib/insights/earlyWarning.ts")
const { dateOnly, localDateString, pickCurrentPeriod } = load("lib/dates.ts")
const { normalizeKenyanPhone } = load("lib/sms/phoneUtils.ts")
const { guardianPhones } = load("lib/sms/recipients.ts")
const { toScoreRow } = load("lib/scores.ts")
const { gradeLabel } = load("lib/grade.ts")
const { toCsv } = load("lib/csv.ts")
const { generateTemporaryPassword } = load("lib/security/temporaryPassword.ts")
const { passwordProblem } = load("lib/security/password.ts")

const plan = (id, classId, term, totalAmount, dueDate, academicYear = "2026") => ({ id, classId, term, academicYear, totalAmount, dueDate: new Date(dueDate) })
const paid = (feeStructureId, amountPaid, status = "COMPLETED") => ({ feeStructureId, amountPaid, status })
const structures = [
  plan("a1", "A", "Term 1", 10000, "2026-02-01"),
  plan("a2", "A", "Term 2", 8000, "2026-06-01"),
  plan("b1", "B", "Term 1", 12000, "2026-02-01"),
  plan("b2", "B", "Term 2", 9000, "2026-06-01"),
  plan("old", "A", "Term 3", 7000, "2025-09-01", "2025"),
]
const now = new Date("2026-03-01T00:00:00Z")
const history = (overrides = {}) => ({ joinedAt: new Date("2024-01-10"), classChanges: [], yearEnds: [], ...overrides })
const statement = (input) => buildFeeStatement({ history: history(), ...input })

test("a payment for one term never reduces another term's balance", () => {
  const result = statement({ classId: "A", structures, payments: [paid("a1", 10500)], now })
  assert.deepEqual(result.lines.map((line) => [line.structureId, line.balance, line.overdue]), [["a1", 0, false], ["a2", 8000, false]])
  assert.equal(result.balance, 8000)
  assert.equal(result.credit, 500)
})

test("only completed payments count, and unpaid past-due terms are overdue", () => {
  const result = statement({ classId: "A", structures, payments: [paid("a1", 4000), paid("a1", 3000, "PENDING"), paid("a1", 3000, "REFUNDED")], now })
  assert.equal(result.paid, 4000)
  assert.equal(result.overdue, 6000)
})

test("a learner who changes class mid-year is not billed twice for a term they paid towards", () => {
  const result = statement({ classId: "B", structures, payments: [paid("a1", 4000)], now })
  assert.deepEqual(result.lines.map((line) => [line.structureId, line.balance]), [["a1", 6000], ["b2", 9000]])
  assert.equal(outstandingOn(result, structures[0], "B"), 6000)
  assert.equal(outstandingOn(result, structures[2], "B"), null)
})

test("years from before class history appear only when the learner has payments in them", () => {
  assert.equal(statement({ classId: "A", structures, payments: [], now }).lines.some((line) => line.structureId === "old"), false)
  assert.equal(statement({ classId: "A", structures, payments: [paid("old", 1000)], now }).lines.find((line) => line.structureId === "old").balance, 6000)
})

const nextYear = [...structures, plan("a27", "A", "Term 1", 11000, "2027-02-01", "2027"), plan("b27", "B", "Term 1", 13000, "2027-02-01", "2027")]
const owed = (input) => statement({ classId: "B", structures: nextYear, payments: [], currentYear: "2027", now: new Date("2027-01-15"), ...input }).lines.map((line) => [line.structureId, line.balance])

test("unpaid fees carry into the new year on the class the learner was in then", () => {
  const promoted = history({ classChanges: [{ classId: "A", leftAt: new Date("2027-01-04") }] })
  assert.deepEqual(owed({ history: promoted }), [["a1", 10000], ["a2", 8000], ["b27", 13000]])
  assert.deepEqual(owed({ history: promoted, payments: [paid("a1", 10000), paid("a2", 1)] }), [["a1", 0], ["a2", 7999], ["b27", 13000]])
  assert.equal(statement({ classId: "B", structures: nextYear, payments: [], currentYear: "2027", history: promoted, now }).broughtForward, 18000)
  // Two promotions later the first class still answers for 2026.
  const twice = history({ classChanges: [{ classId: "C", leftAt: new Date("2028-01-04") }, { classId: "A", leftAt: new Date("2027-01-04") }] })
  assert.deepEqual(owed({ history: twice }).slice(0, 2), [["a1", 10000], ["a2", 8000]])
  // Promoted in December, after 2027 was made current but before the last 2026 plan is due.
  const lateDue = [...nextYear, plan("a3", "A", "Term 3", 6000, "2026-12-30")]
  const early = (duringYear) => history({ classChanges: [{ classId: "A", leftAt: new Date("2026-12-24"), duringYear }] })
  assert.deepEqual(owed({ structures: lateDue, history: early("2027") }), [["a1", 10000], ["a2", 8000], ["a3", 6000], ["b27", 13000]])
  assert.deepEqual(owed({ structures: lateDue, history: early("2026") }), [["b1", 12000], ["b2", 9000], ["b27", 13000]])
  // A move during 2026, before its last plan was due, is billed the same way it was at the time.
  assert.deepEqual(owed({ history: history({ classChanges: [{ classId: "A", leftAt: new Date("2026-03-01") }] }) }).slice(0, 2), [["b1", 12000], ["b2", 9000]])
})

test("arrears survive a new year with no plans yet, but newcomers do not inherit them", () => {
  const promoted = history({ classChanges: [{ classId: "A", leftAt: new Date("2027-01-04") }] })
  assert.deepEqual(owed({ structures, history: promoted }), [["a1", 10000], ["a2", 8000]])
  assert.deepEqual(owed({ currentYear: null, history: promoted }), [["a1", 10000], ["a2", 8000], ["b27", 13000]])
  assert.deepEqual(owed({ history: history({ joinedAt: new Date("2027-01-10") }) }), [["b27", 13000]])
  const yearEnds = [{ name: "2026", endsOn: new Date("2026-11-20") }]
  assert.deepEqual(owed({ history: history({ joinedAt: new Date("2026-12-05"), yearEnds }) }), [["b27", 13000]])
  // While 2026 is still current, 2027 plans are not billed.
  assert.deepEqual(owed({ currentYear: "2026" }), [["b1", 12000], ["b2", 9000]])
})

const days = (statuses) => statuses.map((status, index) => ({ status, date: new Date(Date.UTC(2026, 2, 20 - index)) }))
const scores = (values) => values.map((percentage, index) => ({ percentage, date: new Date(Date.UTC(2026, 0, index + 1)) }))

test("support signals name their evidence and ignore excused days", () => {
  assert.deepEqual(assessSupportNeeds({ attendance: days(["PRESENT", "PRESENT", "LATE", "PRESENT", "PRESENT"]), scores: scores([70, 72]) }).signals, [])
  assert.equal(assessSupportNeeds({ attendance: days(["ABSENT", "EXCUSED", "ABSENT", "ABSENT", "PRESENT"]), scores: [] }).signals[0].reason, "Absent for the last 3 recorded days")
  assert.deepEqual(assessSupportNeeds({ attendance: days(["EXCUSED", "EXCUSED", "EXCUSED", "EXCUSED"]), scores: [] }).signals, [])
})

test("support signals separate low achievement from decline", () => {
  assert.deepEqual(assessSupportNeeds({ attendance: [], scores: scores([90, 88, 66, 64]) }).signals.map((signal) => [signal.kind, signal.severity]), [["DECLINE", "HIGH"]])
  assert.deepEqual(assessSupportNeeds({ attendance: [], scores: scores([45, 47]) }).signals.map((signal) => [signal.kind, signal.severity]), [["ACHIEVEMENT", "WATCH"]])
  assert.deepEqual(assessSupportNeeds({ attendance: [], scores: scores([20]) }).signals, [], "one result is not a pattern")
})

test("dates follow the school's calendar and reject impossible days", () => {
  assert.equal(localDateString("Africa/Nairobi", new Date("2026-03-01T22:30:00Z")), "2026-03-02")
  assert.equal(localDateString("Not/AZone", new Date("2026-03-01T12:00:00Z")), "2026-03-01")
  assert.equal(dateOnly("2026-02-31"), null)
  assert.equal(dateOnly("2026-02-28").toISOString(), "2026-02-28T00:00:00.000Z")
})

test("between terms, the current term is the one that just finished", () => {
  const terms = [1, 5, 9].map((month) => ({ month, startsOn: new Date(Date.UTC(2026, month - 1, 1)), endsOn: new Date(Date.UTC(2026, month + 1, 28)) }))
  assert.equal(pickCurrentPeriod(terms, new Date("2026-06-15T00:00:00Z")).month, 5)
  assert.equal(pickCurrentPeriod(terms, new Date("2026-04-10T00:00:00Z")).month, 1)
  assert.equal(pickCurrentPeriod(terms, new Date("2025-12-10T00:00:00Z")).month, 1)
})

test("guardian numbers respect opt-outs and inactive accounts", () => {
  const parent = (phone, smsEnabled = true, isActive = true) => ({ parent: { phone, isActive, parentNotificationPreference: { smsEnabled } } })
  assert.equal(normalizeKenyanPhone("0712 345-678"), "+254712345678")
  assert.equal(normalizeKenyanPhone("12345"), null)
  assert.equal(normalizeKenyanPhone("0812345678"), null, "a mistyped local number is not a foreign one")
  assert.equal(normalizeKenyanPhone("+44 7911 123456"), "+447911123456")
  assert.deepEqual(guardianPhones({ parentPhone: "0712345678", parents: [parent("+254712345678", false), parent("+254733000000"), parent("+254733000001", true, false)] }), ["+254733000000"])
})

test("score sheets keep blanks and typing slips apart from a real zero", () => {
  assert.deepEqual(toScoreRow({ admissionNo: " 001 ", score: "7.5" }), { admissionNo: "001", score: 7.5 })
  assert.deepEqual(toScoreRow({ "Admission No": 2, Score: 0 }), { admissionNo: "2", score: 0 })
  for (const score of ["", " ", null, undefined, "absent", "45abc", "4,5"]) assert.equal(toScoreRow({ admissionNo: "001", score }).score, null)
})

test("grades are labelled once however the school typed them", () => {
  assert.deepEqual(["4", "G4", "Grade 4", "PP1", "Form 2"].map(gradeLabel), ["Grade 4", "Grade 4", "Grade 4", "PP1", "Form 2"])
})

test("CSV exports quote text and defuse formulas without altering numbers", () => {
  assert.equal(toCsv([["=HYPERLINK(1)", 'Say "hi"', -5]]), `"'=HYPERLINK(1)","Say ""hi""","-5"`)
})

test("generated temporary passwords always satisfy the password policy", () => {
  const generated = Array.from({ length: 200 }, () => generateTemporaryPassword())
  assert.ok(generated.every((password) => passwordProblem(password) === null))
  assert.equal(new Set(generated).size, 200)
})
