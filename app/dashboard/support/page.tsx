import Link from "next/link"
import { redirect } from "next/navigation"
import { auth } from "@/lib/auth-config"
import { SUPPORT_RULES } from "@/lib/insights/earlyWarning"
import { loadSupportWatchlist } from "@/lib/insights/supportWatchlist"

export const metadata = { title: "Learner Support | Fentech StudentOS" }

const KIND = { ATTENDANCE: "Attendance", ACHIEVEMENT: "Achievement", DECLINE: "Declining results" }

export default async function SupportPage() {
  const session = await auth()
  if (!session || !["SCHOOL_ADMIN", "TEACHER"].includes(session.user.role || "") || !session.user.schoolId) redirect("/dashboard")
  const isTeacher = session.user.role === "TEACHER"
  const { flagged, total } = await loadSupportWatchlist(session.user.schoolId, isTeacher ? { teacherId: session.user.id } : {})

  return (
    <div className="space-y-8 animate-fade-in">
      <header className="border-b border-[#e0e2e8] pb-8">
        <h1 className="text-4xl font-medium tracking-[-.055em] text-[#1c1c1e] sm:text-5xl">Learner support</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-[#6b6f7e]">
          {flagged.length ? `${flagged.length} of ${total} learners ${isTeacher ? "in your classes " : ""}show a sign that they may need a check-in.` : `None of your ${total} learners currently match a support rule.`} Each one lists the exact reason, so you can decide what to do.
        </p>
      </header>

      {flagged.length > 0 && (
        <ul className="miro-surface divide-y divide-[#eef0f3]">
          {flagged.map((student) => (
            <li key={student.id} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:px-7">
              <div className="min-w-0 sm:w-64">
                <Link href={`/dashboard/students/${student.id}`} className="text-sm font-semibold text-[#1c1c1e] hover:text-[#4262ff]">{student.name}</Link>
                <p className="mt-0.5 text-xs text-[#6b6f7e]">{student.admissionNo} · {student.class.name}</p>
              </div>
              <ul className="flex-1 space-y-1.5">
                {student.signals.map((signal) => (
                  <li key={signal.kind} className="flex flex-wrap items-center gap-2 text-sm text-[#4f5664]">
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${signal.severity === "HIGH" ? "bg-[#ffe3e3] text-[#8f2f2f]" : "bg-[#fff4c4] text-[#746019]"}`}>{signal.severity === "HIGH" ? "Act soon" : "Watch"} · {KIND[signal.kind]}</span>
                    {signal.reason}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}

      <details className="miro-surface p-5 text-sm text-[#4f5664]">
        <summary className="cursor-pointer font-semibold text-[#1c1c1e]">How learners are flagged</summary>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 leading-6">
          <li>Attendance: {SUPPORT_RULES.consecutiveAbsences} or more recorded absences in a row, or below {SUPPORT_RULES.attendanceWatch}% over the last {SUPPORT_RULES.attendanceWindowDays} days with at least {SUPPORT_RULES.minAttendanceDays} days recorded. Excused days are not counted.</li>
          <li>Achievement: an average below {SUPPORT_RULES.achievementWatch}% across the latest {SUPPORT_RULES.recentScores} assessments this year.</li>
          <li>Declining results: this year&apos;s later assessments average at least {SUPPORT_RULES.declineWatch} points below the earlier ones.</li>
        </ul>
        <p className="mt-3">Fees and personal details are never used.</p>
      </details>
    </div>
  )
}
