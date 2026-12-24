import assert from "node:assert/strict"
import test from "node:test"
import { randomUUID } from "node:crypto"
import "dotenv/config"
import { loadApp, request, withId } from "./helpers/app-harness.mjs"

const testDatabaseUrl = process.env.TEST_DATABASE_URL
if (testDatabaseUrl && testDatabaseUrl === process.env.DATABASE_URL) throw new Error("TEST_DATABASE_URL must be a dedicated database, not DATABASE_URL")
const skip = !testDatabaseUrl && "Set TEST_DATABASE_URL to a dedicated pre-migrated database"

test("day-to-day school operations stay correct and inside one school", { skip }, async (t) => {
  process.env.DATABASE_URL = testDatabaseUrl
  process.env.NEXTAUTH_SECRET = "integration-test-secret-that-is-long-enough"
  // Without gateway credentials every SMS is recorded as simulated and nothing leaves the machine.
  for (const key of ["AT_API_KEY", "AFRICAS_TALKING_API_KEY", "AT_USERNAME", "AFRICAS_TALKING_USERNAME"]) process.env[key] = ""

  const { load, signIn, restore } = loadApp()
  const { prisma } = load("lib/prisma.ts")
  const mobile = load("lib/security/mobileAuth.ts")
  const mobileAttendance = load("app/api/mobile/v1/teacher/attendance/route.ts")
  const attendance = load("app/api/attendance/route.ts")
  const payments = load("app/api/fees/payments/route.ts")
  const payment = load("app/api/fees/payments/[id]/route.ts")
  const reminders = load("app/api/fees/reminders/route.ts")
  const user = load("app/api/users/[id]/route.ts")
  const student = load("app/api/students/[id]/route.ts")
  const move = load("app/api/students/move/route.ts")
  const schoolClass = load("app/api/classes/[id]/route.ts")
  const assessment = load("app/api/assessments/[id]/route.ts")
  const results = load("app/api/assessments/[id]/results/route.ts")
  const feePlan = load("app/api/fees/structures/[id]/route.ts")
  const importLearners = load("app/api/students/bulk/route.ts")
  const bulkScores = load("app/api/assessments/bulk-scores/route.ts")
  const academicYears = load("app/api/settings/academic-years/route.ts")
  const { createTrialSubscription } = load("lib/platform/subscriptions.ts")
  const { loadFeeStatements } = load("lib/fees/ledger.ts")
  const { localDateString } = load("lib/dates.ts")

  const suffix = randomUUID()
  const schoolIds = []
  async function tenant(label) {
    const school = await prisma.school.create({ data: { name: `Ops ${label}`, domain: `ops-${label}-${suffix}.test` } })
    schoolIds.push(school.id)
    const person = (role, name = role) => prisma.user.create({ data: { email: `${name}-${label}-${suffix}@ops.test`.toLowerCase(), name, password: "not-used", role, schoolId: school.id, phone: role === "PARENT" ? "+254712345678" : null } })
    const [admin, teacher, parent, secondAdmin] = [await person("SCHOOL_ADMIN"), await person("TEACHER"), await person("PARENT"), await person("SCHOOL_ADMIN", "second")]
    const [classA, classB] = await Promise.all(["A", "B"].map((name) => prisma.class.create({ data: { name, grade: "4", schoolId: school.id } })))
    const subject = await prisma.subject.create({ data: { name: "Maths", code: `M-${label}-${suffix}`, schoolId: school.id } })
    await prisma.teacherClass.create({ data: { teacherId: teacher.id, classId: classA.id, subjectId: subject.id } })
    const learner = await prisma.student.create({ data: { name: "Amina", admissionNo: "001", classId: classA.id, schoolId: school.id } })
    await prisma.parentStudent.create({ data: { parentId: parent.id, studentId: learner.id } })
    const plan = await prisma.feeStructure.create({ data: { schoolId: school.id, classId: classA.id, term: "Term 1", academicYear: "2026", tuitionFee: 1000, totalAmount: 1000, dueDate: new Date("2026-02-01") } })
    const quiz = await prisma.assessment.create({ data: { title: "Quiz", type: "QUIZ", maxScore: 10, classId: classA.id, subjectId: subject.id, schoolId: school.id, date: new Date("2026-02-01") } })
    return { school, admin, teacher, parent, secondAdmin, classA, classB, subject, learner, plan, quiz }
  }
  const read = async (response) => ({ status: response.status, body: await response.json() })
  const today = localDateString("Africa/Nairobi")
  const smsCount = (schoolId, category) => prisma.smsDeliveryLog.count({ where: { schoolId, category } })
  async function until(check) {
    for (let i = 0; i < 40 && !(await check()); i++) await new Promise((resolve) => setTimeout(resolve, 50))
    assert.ok(await check())
  }

  try {
    const a = await tenant("a")
    const b = await tenant("b")
    const token = (account) => mobile.issueMobileToken(account)

    await t.test("the mobile register is limited to the teacher's own classes", async () => {
      const roll = (account, classId) => mobileAttendance.GET(request(`/x?classId=${classId}`, { token: token(account) })).then(read)
      const save = (account, classId, studentId, status = "ABSENT") => mobileAttendance.POST(request("/x", { token: token(account), body: { classId, date: today, records: [{ studentId, status }] } })).then(read)
      assert.equal((await roll(a.teacher, a.classA.id)).body.students.length, 1)
      assert.equal((await roll(a.teacher, b.classA.id)).status, 403)
      assert.equal((await roll(a.teacher, a.classB.id)).status, 403)
      assert.equal((await roll(a.parent, a.classA.id)).status, 403)
      assert.equal((await save(a.parent, a.classA.id, a.learner.id)).status, 403)
      assert.equal((await save(a.teacher, b.classA.id, b.learner.id)).status, 403)
      const foreign = await save(a.teacher, a.classA.id, b.learner.id)
      assert.deepEqual([foreign.status, foreign.body.savedCount], [207, 0])
      assert.equal(await prisma.attendance.count({ where: { student: { schoolId: { in: schoolIds } } } }), 0)
    })

    await t.test("mobile tokens cannot be forged and stop working when revoked", async () => {
      const status = async (value) => (await mobileAttendance.GET(request(`/x?classId=${a.classA.id}`, { token: value }))).status
      const valid = token(a.teacher)
      const [header, , signature] = valid.split(".")
      const forged = Buffer.from(JSON.stringify({ userId: a.admin.id, sessionVersion: 0, exp: 9999999999 })).toString("base64url")
      assert.equal(await status(valid), 200)
      assert.equal(await status(`${header}.${forged}.${signature}`), 401)
      assert.equal(await status(mobile.issueMobileToken(a.teacher, Date.now() - 31 * 86400000)), 401)
      await prisma.user.update({ where: { id: a.teacher.id }, data: { sessionVersion: { increment: 1 } } })
      assert.equal(await status(valid), 401)
      a.teacher.sessionVersion++
    })

    await t.test("an absence is alerted once, and a saved register can be read back", async () => {
      const mark = async (status, date = today) => {
        signIn(a.teacher)
        return read(await attendance.POST(request("/x", { body: { classId: a.classA.id, records: [{ studentId: a.learner.id, date, status }] } })))
      }
      assert.equal((await mark("ABSENT")).status, 200)
      await until(async () => (await smsCount(a.school.id, "ATTENDANCE_ALERT")) === 1)
      await mark("ABSENT")
      await mark("ABSENT", "2026-02-03")
      await new Promise((resolve) => setTimeout(resolve, 300))
      assert.equal(await smsCount(a.school.id, "ATTENDANCE_ALERT"), 1)
      const { body } = await read(await attendance.GET(request(`/x?classId=${a.classA.id}&startDate=2026-02-03&endDate=2026-02-03`)))
      assert.deepEqual(body.map((row) => [row.studentId, row.status]), [[a.learner.id, "ABSENT"]])
    })

    const pay = async (amountPaid, extra = {}) => read(await payments.POST(request("/x", { body: { feeStructureId: a.plan.id, studentId: a.learner.id, amountPaid, paymentMethod: "CASH", paymentDate: today, ...extra } })))
    const balance = async () => (await loadFeeStatements(a.school.id)).get(a.learner.id).balance

    await t.test("simultaneous payments cannot exceed the balance, and voiding restores it", async () => {
      signIn(a.admin)
      const race = await Promise.all([pay(700), pay(700)])
      assert.deepEqual(race.map((result) => result.status).sort(), [201, 400])
      assert.equal(await balance(), 300)
      const { payment: recorded } = race.find((result) => result.status === 201).body
      const cancel = async (reason) => read(await payment.PATCH(request("/x", { body: { action: "VOID", reason } }), withId(recorded.id)))
      signIn(b.admin)
      assert.equal((await cancel("Not my school")).status, 404)
      signIn(a.admin)
      assert.equal((await cancel("")).status, 400)
      assert.equal((await cancel("Entered twice")).status, 200)
      assert.equal((await cancel("Entered twice")).status, 409)
      assert.equal(await balance(), 1000)
      assert.equal((await prisma.feePayment.findUnique({ where: { id: recorded.id } })).amountPaid, 700, "the record is kept")
    })

    await t.test("payments reject reused references and another school's records", async () => {
      signIn(a.admin)
      assert.equal((await pay(100, { transactionId: "qwe123" })).status, 201)
      assert.equal((await pay(100, { transactionId: "QWE123" })).status, 409)
      assert.equal((await pay(100, { studentId: b.learner.id })).status, 404)
      assert.equal((await pay(100, { feeStructureId: b.plan.id })).status, 404)
      signIn(a.teacher)
      assert.equal((await pay(100)).status, 403)
    })

    await t.test("fee reminders use the ledger balance and skip other schools", async () => {
      signIn(a.admin)
      const { status, body } = await read(await reminders.POST(request("/x", { body: { studentIds: [a.learner.id, b.learner.id] } })))
      assert.deepEqual([status, body.simulated, body.sent], [200, 1, 0])
      const log = await prisma.smsDeliveryLog.findFirst({ where: { schoolId: a.school.id, category: "FEE_REMINDER" } })
      assert.match(log.message, /KES 900/)
      assert.equal(await smsCount(b.school.id, "FEE_REMINDER"), 0)
    })

    await t.test("editing staff keeps subject access separate and protects administrators", async () => {
      signIn(a.admin)
      const edit = async (id, body) => read(await user.PATCH(request("/x", { body }), withId(id)))
      const saved = await edit(a.teacher.id, { name: "Renamed", classIds: [], phone: "0722000000" })
      assert.deepEqual([saved.status, saved.body.user.phone, "password" in saved.body.user], [200, "+254722000000", false])
      assert.deepEqual((await prisma.teacherClass.findMany({ where: { teacherId: a.teacher.id } })).map((row) => row.subjectId), [a.subject.id])
      assert.equal((await edit(a.teacher.id, { classIds: [b.classA.id] })).status, 400)
      assert.equal((await edit(a.teacher.id, { password: "short1" })).status, 400)
      assert.equal((await edit(a.secondAdmin.id, { password: "A-long-enough-pass1" })).status, 404)
      assert.equal((await edit(b.teacher.id, { name: "Hijacked" })).status, 404)
      assert.equal((await user.DELETE(request("/x"), withId(a.secondAdmin.id))).status, 404)
    })

    await t.test("learners can be corrected and moved, but not deleted once they have history", async () => {
      signIn(a.admin)
      const edit = async (id, body) => read(await student.PATCH(request("/x", { body }), withId(id)))
      const other = await prisma.student.create({ data: { name: "Mistake", admissionNo: "002", classId: a.classA.id, schoolId: a.school.id } })
      assert.equal((await edit(a.learner.id, { admissionNo: "002" })).status, 409)
      assert.equal((await edit(a.learner.id, { classId: b.classA.id })).status, 400)
      assert.equal((await edit(b.learner.id, { name: "Hijacked" })).status, 404)
      assert.equal((await student.DELETE(request("/x"), withId(a.learner.id))).status, 409)
      assert.equal((await student.DELETE(request("/x"), withId(other.id))).status, 200)

      const shift = async (body) => read(await move.POST(request("/x", { body: { fromClassId: a.classA.id, toClassId: a.classB.id, studentIds: [a.learner.id, b.learner.id], ...body } })))
      assert.equal((await shift({ toClassId: b.classB.id })).status, 404)
      assert.deepEqual((await shift({})).body, { moved: 1 })
      assert.equal((await prisma.student.findUnique({ where: { id: b.learner.id } })).classId, b.classA.id)
      assert.equal(await balance(), 900, "part-paid terms follow the learner")
    })

    await t.test("classes and assessments that hold records are protected", async () => {
      signIn(a.admin)
      assert.equal((await schoolClass.DELETE(request("/x"), withId(a.classB.id))).status, 409)
      assert.equal((await schoolClass.DELETE(request("/x"), withId(b.classB.id))).status, 404)
      const rename = async (id, name) => (await schoolClass.PATCH(request("/x", { body: { name, grade: "4" } }), withId(id))).status
      assert.equal(await rename(a.classB.id, "A"), 409)
      assert.equal(await rename(b.classB.id, "Hijacked"), 404)

      await prisma.assessmentResult.create({ data: { studentId: a.learner.id, assessmentId: a.quiz.id, score: 8 } })
      const edit = async (id, maxScore) => (await assessment.PATCH(request("/x", { body: { title: "Quiz 1", type: "QUIZ", maxScore, date: "2026-02-02" } }), withId(id))).status
      signIn(a.teacher)
      assert.equal(await edit(a.quiz.id, 5), 409)
      assert.equal(await edit(a.quiz.id, 20), 200)
      assert.equal(await edit(b.quiz.id, 20), 404)
      assert.equal((await assessment.DELETE(request("/x"), withId(a.quiz.id))).status, 409)
    })

    await t.test("a blank score is never saved as zero, whichever way it arrives", async () => {
      const learner = await prisma.student.create({ data: { name: "Baraka", admissionNo: "003", classId: a.classA.id, schoolId: a.school.id } })
      const quiz = await prisma.assessment.create({ data: { title: "Blanks", type: "QUIZ", maxScore: 10, classId: a.classA.id, subjectId: a.subject.id, schoolId: a.school.id, date: new Date("2026-02-01") } })
      const saved = async () => (await prisma.assessmentResult.findUnique({ where: { studentId_assessmentId: { studentId: learner.id, assessmentId: quiz.id } } }))?.score
      const enter = async (score) => (await results.POST(request("/x", { body: { results: [{ studentId: learner.id, score }] } }), withId(quiz.id))).status
      const upload = async (...rows) => read(await bulkScores.POST(request("/x", { body: { assessmentId: quiz.id, scores: rows.map((score) => ({ admissionNo: "003", score })) } })))
      signIn(a.teacher)
      assert.equal(await enter(7), 200)
      for (const blank of ["", " ", null, undefined, false, []]) {
        assert.equal(await enter(blank), 400)
        const { status, body } = await upload(blank)
        assert.deepEqual([status, body.processed, body.failed.length], [207, 0, 1])
        assert.equal(await saved(), 7)
      }
      const repeated = await upload(5, 6)
      assert.deepEqual([repeated.status, repeated.body.processed, await saved()], [207, 1, 5], "a learner listed twice is reported, not silently overwritten")
      assert.equal(await enter(0), 200)
      assert.equal(await saved(), 0, "a real zero is still a score")
      assert.equal((await upload("8.5")).status, 200)
      assert.equal(await saved(), 8.5)
    })

    await t.test("admins and the right teachers can import scores, nobody else", async () => {
      const send = async (account, quiz) => { signIn(account); return read(await bulkScores.POST(request("/x", { body: { assessmentId: quiz.id, scores: [{ admissionNo: "001", score: 7 }] } }))) }
      assert.deepEqual([(await send(b.admin, b.quiz)).body.processed, (await send(b.teacher, b.quiz)).body.processed], [1, 1])
      assert.equal((await send(a.admin, b.quiz)).status, 403)
      assert.equal((await send(a.teacher, b.quiz)).status, 403)
      assert.equal((await send(b.parent, b.quiz)).status, 403)
    })

    await t.test("a plan with payments keeps its class, term and year", async () => {
      signIn(b.admin)
      const base = { classId: b.classA.id, term: "Term 1", academicYear: "2026", tuitionFee: 1000, labFee: 0, libraryFee: 0, sportsFee: 0, examFee: 0, otherFees: 0, dueDate: "2026-02-01" }
      const edit = async (changes) => (await feePlan.PUT(request("/x", { body: { ...base, ...changes } }), withId(b.plan.id))).status
      assert.equal(await edit({ term: "Term 2" }), 200)
      assert.equal(await edit({}), 200)
      const paid = await read(await payments.POST(request("/x", { body: { feeStructureId: b.plan.id, studentId: b.learner.id, amountPaid: 100, paymentMethod: "CASH", paymentDate: today } })))
      assert.equal(paid.status, 201)
      for (const change of [{ term: "Term 2" }, { academicYear: "2027" }, { classId: b.classB.id }]) assert.equal(await edit(change), 409)
      assert.equal(await edit({ tuitionFee: 1200, dueDate: "2026-02-10" }), 200)
    })

    await t.test("every way of changing class keeps last year's unpaid fees on the old class", async () => {
      const c = await tenant("c")
      await createTrialSubscription(c.school.id)
      signIn(c.admin)
      const learners = [c.learner]
      for (const n of ["002", "003"]) learners.push(await prisma.student.create({ data: { name: `Learner ${n}`, admissionNo: n, classId: c.classA.id, schoolId: c.school.id } }))
      await prisma.feeStructure.create({ data: { schoolId: c.school.id, classId: c.classB.id, term: "Term 1", academicYear: "2026", tuitionFee: 5000, totalAmount: 5000, dueDate: new Date("2026-02-01") } })
      await prisma.feeStructure.update({ where: { id: c.plan.id }, data: { dueDate: new Date("2099-01-01") } })
      const next = await prisma.feeStructure.create({ data: { schoolId: c.school.id, classId: c.classB.id, term: "Term 1", academicYear: "2027", tuitionFee: 2000, totalAmount: 2000, dueDate: new Date("2099-02-01") } })
      await prisma.academicYear.create({ data: { schoolId: c.school.id, name: "2027", startsOn: new Date("2027-01-01"), endsOn: new Date("2027-11-20"), isCurrent: true } })
      assert.equal((await move.POST(request("/x", { body: { fromClassId: c.classA.id, toClassId: c.classB.id, studentIds: [learners[0].id] } }))).status, 200)
      assert.equal((await student.PATCH(request("/x", { body: { classId: c.classB.id } }), withId(learners[1].id))).status, 200)
      assert.equal((await importLearners.POST(request("/x", { body: { students: [{ name: "Learner 003", admissionNo: "003", className: "B", grade: "4" }] } }))).status, 201)
      const statements = await loadFeeStatements(c.school.id)
      for (const learner of learners) assert.deepEqual(statements.get(learner.id).lines.map((line) => [line.structureId, line.balance]), [[c.plan.id, 1000], [next.id, 2000]])
      // Saving without a class change adds no history.
      await student.PATCH(request("/x", { body: { classId: c.classB.id, name: "Same class" } }), withId(learners[1].id))
      assert.equal(await prisma.studentClassHistory.count({ where: { studentId: learners[1].id } }), 1)
      // The payment API accepts the arrears, up to what is owed.
      const settle = async (amountPaid) => (await payments.POST(request("/x", { body: { feeStructureId: c.plan.id, studentId: learners[0].id, amountPaid, paymentMethod: "CASH", paymentDate: today } }))).status
      assert.deepEqual([await settle(1001), await settle(1000)], [400, 201])
    })

    await t.test("academic years: only the school's own terms change, and a failed save changes nothing", async () => {
      const calendar = (schoolId, name, isCurrent) => prisma.academicYear.create({ data: { schoolId, name, isCurrent, startsOn: new Date("2026-01-05"), endsOn: new Date("2026-11-20"), periods: { create: { name: "Term 1", code: "TERM_1", sequence: 1, startsOn: new Date("2026-01-05"), endsOn: new Date("2026-04-03") } } }, include: { periods: true } })
      const current = await calendar(a.school.id, "2026", true)
      const next = await calendar(a.school.id, "2027", false)
      const foreign = await calendar(b.school.id, "2026", true)
      const currentYear = async () => (await prisma.academicYear.findMany({ where: { schoolId: a.school.id, isCurrent: true } })).map((year) => year.name)
      const term = (id) => prisma.academicPeriod.findUnique({ where: { id }, select: { name: true, startsOn: true, endsOn: true } })
      const save = async (body) => (await academicYears.PATCH(request("/x", { body }))).status
      const rename = (year) => [{ id: year.periods[0].id, name: "Changed", startsOn: "2026-05-01", endsOn: "2026-08-01" }]
      signIn(a.admin)

      const before = await term(foreign.periods[0].id)
      assert.equal(await save({ id: next.id, isCurrent: true, periods: rename(foreign) }), 400)
      assert.deepEqual(await term(foreign.periods[0].id), before, "another school's term is untouched")
      assert.equal(await save({ id: next.id, periods: rename(current) }), 400, "nor can a term be edited through a different year")
      assert.equal(await save({ id: foreign.id, isCurrent: true }), 404)
      assert.equal(await save({ id: next.id, name: "2026", isCurrent: true }), 409)
      assert.deepEqual(await currentYear(), ["2026"], "a refused save leaves the current year in place")

      assert.equal(await save({ id: next.id, isCurrent: true, periods: rename(next) }), 200)
      assert.equal((await term(next.periods[0].id)).name, "Changed")
      assert.deepEqual(await currentYear(), ["2027"])

      const add = async (name, isCurrent) => (await academicYears.POST(request("/x", { body: { name, isCurrent, startsOn: "2028-01-05", endsOn: "2028-11-20" } }))).status
      assert.equal(await add("2028", false), 201)
      assert.deepEqual(await currentYear(), ["2027"])
      assert.equal(await add("2029", true), 201)
      assert.deepEqual(await currentYear(), ["2029"])
    })
  } finally {
    const inSchools = { schoolId: { in: schoolIds } }
    await prisma.platformAuditEvent.deleteMany({ where: inSchools }).catch(() => {})
    await prisma.smsDeliveryLog.deleteMany({ where: inSchools })
    await prisma.feePayment.deleteMany({ where: { student: inSchools } })
    await prisma.assessmentResult.deleteMany({ where: { student: inSchools } })
    await prisma.attendance.deleteMany({ where: { student: inSchools } })
    await prisma.feeStructure.deleteMany({ where: inSchools })
    await prisma.assessment.deleteMany({ where: inSchools })
    await prisma.parentStudent.deleteMany({ where: { student: inSchools } })
    await prisma.teacherClass.deleteMany({ where: { class: inSchools } })
    await prisma.student.deleteMany({ where: inSchools })
    await prisma.academicYear.deleteMany({ where: inSchools })
    await prisma.class.deleteMany({ where: inSchools })
    await prisma.subject.deleteMany({ where: inSchools })
    await prisma.user.deleteMany({ where: inSchools })
    await prisma.school.deleteMany({ where: { id: { in: schoolIds } } })
    await prisma.$disconnect()
    restore()
  }
})
