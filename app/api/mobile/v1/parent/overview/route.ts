import { NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import { pickCurrentPeriod } from "@/lib/dates"
import { loadFeeStatements } from "@/lib/fees/ledger"
import { authenticateMobile, mobileJson, mobileOptions } from "@/lib/security/mobileAuth"

export const OPTIONS = mobileOptions

export async function GET(request: NextRequest) {
  const authCheck = await authenticateMobile(request, ["PARENT", "SCHOOL_ADMIN"])
  if (!authCheck.ok) return authCheck.response

  const { userId, schoolId } = authCheck

  try {
    const parentLinks = await prisma.parentStudent.findMany({
      where: { parentId: userId, student: { schoolId } },
      include: {
        student: {
          include: {
            class: { select: { id: true, name: true, grade: true } },
            school: { select: { id: true, name: true, logoUrl: true } },
            feePayments: {
              where: { status: "COMPLETED" },
              orderBy: { paymentDate: "desc" },
              take: 5,
              select: {
                id: true,
                amountPaid: true,
                paymentDate: true,
                paymentMethod: true,
                receiptNumber: true,
                transactionId: true,
              },
            },
            cbcEvidence: {
              where: { status: "PUBLISHED" },
              orderBy: { publishedAt: "desc" },
              take: 10,
              select: {
                id: true,
                masteryLevel: true,
                narrative: true,
                publishedAt: true,
                publishedSnapshot: true,
                learningOutcome: { select: { code: true, statement: true } },
                competency: { select: { code: true, name: true } },
                assessmentPlan: { select: { title: true } },
              },
            },
          },
        },
      },
    })

    if (parentLinks.length === 0) {
      return mobileJson({ children: [] })
    }

    const now = new Date()
    const statements = await loadFeeStatements(schoolId, { id: { in: parentLinks.map((link) => link.studentId) } }, now)

    // Get current active academic period for report card links
    const periods = await prisma.academicPeriod.findMany({
      where: { academicYear: { schoolId, isCurrent: true } },
      select: { id: true, name: true, startsOn: true, endsOn: true, academicYear: { select: { name: true } } },
      orderBy: { sequence: "asc" },
    })
    const currentPeriod = pickCurrentPeriod(periods, now)

    const children = parentLinks.map(({ student }) => {
      const statement = statements.get(student.id)
      const focus = statement?.lines.find((line) => line.balance > 0) ?? statement?.lines.at(-1)

      return {
        id: student.id,
        name: student.name,
        admissionNo: student.admissionNo,
        className: student.class.name,
        classId: student.class.id,
        grade: student.class.grade,
        schoolName: student.school.name,
        schoolLogo: student.school.logoUrl,
        reportCardPeriodId: currentPeriod?.id || null,
        reportCardPeriodName: currentPeriod ? `${currentPeriod.academicYear.name} · ${currentPeriod.name}` : null,
        finance: {
          totalBilled: statement?.charged ?? 0,
          totalPaid: statement?.paid ?? 0,
          balance: statement?.balance ?? 0,
          overdue: statement?.overdue ?? 0,
          isCleared: Boolean(statement?.lines.length) && statement?.balance === 0,
          dueDate: focus?.dueDate.toISOString() ?? null,
          termName: focus ? `${focus.academicYear} ${focus.term}` : "Current Term",
          terms: (statement?.lines ?? []).map((line) => ({ ...line, dueDate: line.dueDate.toISOString() })),
          recentPayments: student.feePayments.map((p) => ({
            id: p.id,
            amount: p.amountPaid,
            date: p.paymentDate.toISOString(),
            method: p.paymentMethod,
            receiptNumber: p.receiptNumber,
            transactionId: p.transactionId,
          })),
        },
        evidence: student.cbcEvidence.map((e) => {
          const snapshot = (e.publishedSnapshot as Record<string, unknown> | null) ?? {}
          return {
            id: e.id,
            title: e.assessmentPlan?.title || (snapshot.planTitle as string) || "CBC Learning Evaluation",
            masteryLevel: e.masteryLevel || (snapshot.masteryLevel as string) || "ME",
            outcome: e.learningOutcome?.statement || ((snapshot.learningOutcome as { statement?: string })?.statement) || "Core Learning Outcome",
            competency: e.competency?.name || ((snapshot.competency as { name?: string })?.name) || "Core Competency",
            narrative: e.narrative || (snapshot.narrative as string) || null,
            publishedAt: e.publishedAt ? e.publishedAt.toISOString() : null,
          }
        }),
      }
    })

    return mobileJson({ children })
  } catch (error) {
    console.error("Mobile parent overview error:", error)
    return mobileJson({ error: "Unable to load parent overview" }, 500)
  }
}
