import { NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import { authorizeTeacherLesson, lessonError } from "@/lib/teacherLessonWorkspace"
import { authenticateMobile, mobileDenied, mobileJson, mobileOptions } from "@/lib/security/mobileAuth"

export const OPTIONS = mobileOptions

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await authenticateMobile(request, ["TEACHER", "SCHOOL_ADMIN"])
  if (!authCheck.ok) return authCheck.response

  const { id } = await params

  try {
    const lessonAccess = await authorizeTeacherLesson(authCheck.session, id)
    if (!lessonAccess.ok) return mobileDenied(lessonError(lessonAccess))

    const entry = await prisma.timetableEntry.findUnique({
      where: { id },
      include: {
        class: { select: { id: true, name: true, grade: true } },
        subject: { select: { id: true, name: true, code: true } },
        teacher: { select: { id: true, name: true } },
        academicYear: { select: { name: true } },
        period: { select: { name: true } },
        focuses: {
          include: {
            learningOutcome: { select: { id: true, code: true, statement: true } },
            competency: { select: { id: true, code: true, name: true } },
          },
        },
      },
    })

    if (!entry) {
      return mobileJson({ error: "Lesson not found" }, 404)
    }

    // Get learners for this class
    const learners = await prisma.student.findMany({
      where: { classId: entry.classId, schoolId: authCheck.schoolId },
      select: {
        id: true,
        name: true,
        admissionNo: true,
        cbcEvidence: {
          take: 1,
          orderBy: { createdAt: "desc" },
          select: { id: true, masteryLevel: true, narrative: true, status: true },
        },
      },
      orderBy: { name: "asc" },
    })

    return mobileJson(
      {
        lesson: {
          id: entry.id,
          day: entry.day,
          startTime: entry.startTime,
          endTime: entry.endTime,
          room: entry.room || "Room not set",
          notes: entry.notes,
          className: entry.class.name,
          classId: entry.class.id,
          grade: entry.class.grade,
          subjectName: entry.subject.name,
          subjectCode: entry.subject.code,
          year: entry.academicYear.name,
          term: entry.period?.name || "Term 1",
          outcomes: entry.focuses.flatMap((f) => (f.learningOutcome ? [f.learningOutcome] : [])),
          competencies: entry.focuses.flatMap((f) => (f.competency ? [f.competency] : [])),
          learners: learners.map((l) => ({
            id: l.id,
            name: l.name,
            admissionNo: l.admissionNo,
            latestEvidence: l.cbcEvidence[0] || null,
          })),
        },
      }
    )
  } catch (error) {
    console.error("Mobile lesson detail error:", error)
    return mobileJson({ error: "Unable to load lesson details" }, 500)
  }
}
