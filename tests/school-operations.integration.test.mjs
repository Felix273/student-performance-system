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
    await prisma.class.deleteMany({ where: inSchools })
    await prisma.subject.deleteMany({ where: inSchools })
    await prisma.user.deleteMany({ where: inSchools })
    await prisma.school.deleteMany({ where: { id: { in: schoolIds } } })
    await prisma.$disconnect()
    restore()
  }
})
