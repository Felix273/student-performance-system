import { prisma } from "@/lib/prisma"

type Scored = { assessmentId: string; score: number; assessment: { maxScore: number } }

const oneDecimal = (value: number) => Math.round(value * 10) / 10
const mean = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0)
const percent = (result: { score: number; assessment: { maxScore: number } }) => (result.score / result.assessment.maxScore) * 100
const letter = (score: number) => (score >= 80 ? "A" : score >= 70 ? "B" : score >= 60 ? "C" : score >= 50 ? "D" : "F")

function groupPush<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/**
 * Chart data for one learner. Class averages are left out entirely (not zeroed) unless
 * the caller is staff, because parents must not see figures derived from other learners.
 */
export async function getStudentAnalytics(studentId: string, options: { includeClassAverages: boolean }) {
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    select: {
      id: true,
      schoolId: true,
      assessments: {
        select: { assessmentId: true, score: true, assessment: { select: { maxScore: true, date: true, type: true, subject: { select: { name: true } } } } },
        orderBy: { assessment: { date: "asc" } },
      },
    },
  })
  if (!student) return null

  const results = student.assessments.filter((result) => result.assessment.maxScore > 0)
  const peers: Scored[] = options.includeClassAverages && results.length
    ? await prisma.assessmentResult.findMany({
        // Everyone who sat the same assessment, so the average stays right after a class move.
        where: { student: { schoolId: student.schoolId }, assessmentId: { in: results.map((result) => result.assessmentId) } },
        select: { assessmentId: true, score: true, assessment: { select: { maxScore: true } } },
      })
    : []

  const peersByAssessment = new Map<string, number[]>()
  for (const peer of peers) groupPush(peersByAssessment, peer.assessmentId, percent(peer))

  const subjects = new Map<string, number[]>()
  const subjectClassAverages = new Map<string, number[]>()
  const types = new Map<string, number[]>()
  const grades = new Map<string, number>()
  for (const result of results) {
    const value = percent(result)
    groupPush(subjects, result.assessment.subject.name, value)
    groupPush(types, result.assessment.type, value)
    grades.set(letter(value), (grades.get(letter(value)) ?? 0) + 1)
    const classValues = peersByAssessment.get(result.assessmentId)
    if (classValues) groupPush(subjectClassAverages, result.assessment.subject.name, mean(classValues))
  }

  const percentages = results.map(percent)
  return {
    summary: {
      currentAverage: oneDecimal(mean(percentages)),
      highest: percentages.length ? oneDecimal(Math.max(...percentages)) : 0,
      lowest: percentages.length ? oneDecimal(Math.min(...percentages)) : 0,
      totalAssessments: results.length,
    },
    performanceTrend: results.map((result) => ({
      date: result.assessment.date.toISOString().slice(0, 10),
      score: oneDecimal(percent(result)),
      ...(options.includeClassAverages ? { average: oneDecimal(mean(peersByAssessment.get(result.assessmentId) ?? [])) } : {}),
    })),
    subjectPerformance: [...subjects].map(([subject, values]) => ({
      subject,
      score: oneDecimal(mean(values)),
      ...(options.includeClassAverages ? { classAverage: oneDecimal(mean(subjectClassAverages.get(subject) ?? [])) } : {}),
    })),
    assessmentTypePerformance: [...types].map(([type, values]) => ({ type, score: oneDecimal(mean(values)), maxScore: 100 })),
    gradeDistribution: [...grades].sort(([a], [b]) => a.localeCompare(b)).map(([grade, count]) => ({ grade, count })),
  }
}
