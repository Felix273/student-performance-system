import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth-config"
import { prisma } from "@/lib/prisma"
import { canImportScores } from "@/lib/authorization"
import { clientIp, recordPlatformEvent } from "@/lib/platform/audit"
import { parseScore } from "@/lib/scores"

export async function POST(request: NextRequest) {
  try {
    const session = await auth()
    const body = await request.json()
    const { assessmentId, scores } = body
    if (!assessmentId || !Array.isArray(scores) || scores.length === 0 || scores.length > 500) return NextResponse.json({ error: "Provide an assessment and between 1 and 500 scores" }, { status: 400 })

    const assessment = await prisma.assessment.findUnique({ where: { id: assessmentId }, select: { id: true, schoolId: true, classId: true, subjectId: true, maxScore: true } })
    if (!assessment) return NextResponse.json({ error: "Assessment not found" }, { status: 404 })
    const access = await canImportScores(session, assessment)
    if (!access.ok) return access.response

    const admissionNumbers = scores.map((item: { admissionNo?: string }) => String(item.admissionNo || "").trim()).filter(Boolean)
    const students = await prisma.student.findMany({ where: { admissionNo: { in: admissionNumbers }, classId: assessment.classId, schoolId: assessment.schoolId }, select: { id: true, admissionNo: true } })
    const byAdmission = new Map(students.map((student) => [student.admissionNo, student]))
    const failed: string[] = []
    const valid: { studentId: string; score: number }[] = []
    const seen = new Set<string>()
    for (const item of scores) {
      const admissionNo = String(item.admissionNo || "").trim()
      const student = byAdmission.get(admissionNo)
      const score = parseScore(item.score)
      if (!student) failed.push(`${admissionNo || "Unknown"}: student is not in this assessment class`)
      else if (seen.has(student.id)) failed.push(`${admissionNo}: listed more than once, only the first valid row was used`)
      else if (score === null || score < 0 || score > assessment.maxScore) failed.push(`${admissionNo}: score must be between 0 and ${assessment.maxScore}`)
      else {
        seen.add(student.id)
        valid.push({ studentId: student.id, score })
      }
    }

    if (valid.length) {
      await prisma.$transaction(valid.map((item) => prisma.assessmentResult.upsert({
        where: { studentId_assessmentId: { studentId: item.studentId, assessmentId } },
        update: { score: item.score },
        create: { studentId: item.studentId, assessmentId, score: item.score },
      })))
    }
    if (valid.length && access.role === "SCHOOL_ADMIN") {
      await recordPlatformEvent({ actor: access.user, action: "scores.imported", targetType: "Assessment", targetId: assessmentId, schoolId: assessment.schoolId, metadata: { count: valid.length }, ip: clientIp(request.headers) })
    }
    return NextResponse.json({ message: failed.length ? "Bulk score upload completed with errors" : "Bulk score upload completed", processed: valid.length, failed }, { status: failed.length ? 207 : 200 })
  } catch (error) {
    console.error("Bulk score upload error:", error)
    return NextResponse.json({ error: "Unable to process score upload" }, { status: 500 })
  }
}
