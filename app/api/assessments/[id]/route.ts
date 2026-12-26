import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth-config"
import { prisma } from "@/lib/prisma"
import { canEditAssessment } from "@/lib/authorization"
import { clientIp, recordPlatformEvent } from "@/lib/platform/audit"
import { isForeignKeyViolation } from "@/lib/prismaErrors"

type Context = { params: Promise<{ id: string }> }
const TYPES = ["QUIZ", "ASSIGNMENT", "MID_TERM", "FINAL_EXAM", "PROJECT"] as const

async function authorize(id: string) {
  const session = await auth()
  const assessment = await prisma.assessment.findUnique({ where: { id }, select: { id: true, schoolId: true, classId: true, subjectId: true } })
  // Same answer for "missing" and "another school's" so ids cannot be probed.
  if (!assessment || (session?.user && assessment.schoolId !== session.user.schoolId)) return { ok: false as const, response: NextResponse.json({ error: "Assessment not found" }, { status: 404 }) }
  const access = await canEditAssessment(session, assessment)
  return access.ok ? { ok: true as const, access, assessment } : access
}

export async function PATCH(request: NextRequest, { params }: Context) {
  try {
    const { id } = await params
    const result = await authorize(id)
    if (!result.ok) return result.response
    const body = await request.json().catch(() => null)
    const title = String(body?.title ?? "").trim()
    const maxScore = Number(body?.maxScore)
    const date = new Date(body?.date)
    const type = TYPES.find((item) => item === body?.type)
    if (!title || !type || !Number.isFinite(maxScore) || maxScore <= 0 || Number.isNaN(date.getTime())) {
      return NextResponse.json({ error: "Valid title, type, maximum score, and date are required" }, { status: 400 })
    }
    const highest = await prisma.assessmentResult.aggregate({ where: { assessmentId: id }, _max: { score: true } })
    if ((highest._max.score ?? 0) > maxScore) return NextResponse.json({ error: `A score of ${highest._max.score} is already recorded, so the maximum cannot be lower than that` }, { status: 409 })
    return NextResponse.json(await prisma.assessment.update({ where: { id }, data: { title, type, maxScore, date }, select: { id: true, title: true, type: true, maxScore: true, date: true } }))
  } catch (error) {
    console.error("Assessment update error:", error)
    return NextResponse.json({ error: "Unable to update assessment" }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const { id } = await params
    const result = await authorize(id)
    if (!result.ok) return result.response
    const [results, evidence] = await Promise.all([
      prisma.assessmentResult.count({ where: { assessmentId: id } }),
      prisma.assessmentEvidence.count({ where: { assessmentId: id } }),
    ])
    if (results || evidence) return NextResponse.json({ error: `This assessment has ${results} score(s) and ${evidence} evidence record(s), so it cannot be deleted.` }, { status: 409 })
    await prisma.assessment.delete({ where: { id } })
    await recordPlatformEvent({ actor: result.access.user, action: "assessment.deleted", targetType: "Assessment", targetId: id, schoolId: result.assessment.schoolId, ip: clientIp(request.headers) })
    return NextResponse.json({ ok: true })
  } catch (error) {
    if (isForeignKeyViolation(error)) return NextResponse.json({ error: "This assessment is in use and cannot be deleted." }, { status: 409 })
    console.error("Assessment deletion error:", error)
    return NextResponse.json({ error: "Unable to delete assessment" }, { status: 500 })
  }
}
