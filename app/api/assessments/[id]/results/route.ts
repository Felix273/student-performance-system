import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth-config"
import { prisma } from "@/lib/prisma"
import { canEditAssessment } from "@/lib/authorization"
import { parseScore } from "@/lib/scores"

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth()
    const { id: assessmentId } = await params
    const assessment = await prisma.assessment.findUnique({ where: { id: assessmentId }, select: { id: true, schoolId: true, classId: true, subjectId: true, maxScore: true } })
    if (!assessment) return NextResponse.json({ error: "Assessment not found" }, { status: 404 })
    const access = await canEditAssessment(session, assessment)
    if (!access.ok) return access.response

    const body = await request.json()
    if (!Array.isArray(body.results) || body.results.length === 0 || body.results.length > 500) return NextResponse.json({ error: "Provide between 1 and 500 results" }, { status: 400 })
    const studentIds = body.results.map((item: { studentId?: string }) => item.studentId).filter(Boolean)
    const students = await prisma.student.findMany({ where: { id: { in: studentIds }, classId: assessment.classId, schoolId: assessment.schoolId }, select: { id: true } })
    const validStudents = new Set(students.map((student) => student.id))
    const results: { studentId: string; score: number }[] = []
    for (const item of body.results) {
      const score = parseScore(item.score)
      if (!validStudents.has(item.studentId) || score === null || score < 0 || score > assessment.maxScore) {
        return NextResponse.json({ error: "Each student must belong to the assessment class and scores must be within range" }, { status: 400 })
      }
      results.push({ studentId: item.studentId, score })
    }

    await prisma.$transaction(results.map((item) => prisma.assessmentResult.upsert({
      where: { studentId_assessmentId: { studentId: item.studentId, assessmentId } },
      update: { score: item.score },
      create: { studentId: item.studentId, assessmentId, score: item.score },
    })))
    return NextResponse.json({ message: "Scores saved successfully", count: results.length }, { status: 200 })
  } catch (error) {
    console.error("Error saving scores:", error)
    return NextResponse.json({ error: "Unable to save scores" }, { status: 500 })
  }
}
