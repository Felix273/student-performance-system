/**
 * Transparent, rule-based signals that a learner may need support. Every flag names
 * the evidence behind it; there is no hidden score and nothing is inferred from fees
 * or personal characteristics.
 */
export type SupportSignal = { kind: "ATTENDANCE" | "ACHIEVEMENT" | "DECLINE"; severity: "HIGH" | "WATCH"; reason: string }
export type SupportInput = {
  attendance: { date: Date; status: string }[]
  /** Oldest first. */
  scores: { percentage: number; date: Date }[]
}

export const SUPPORT_RULES = {
  attendanceWindowDays: 30,
  minAttendanceDays: 5,
  attendanceWatch: 90,
  attendanceHigh: 80,
  consecutiveAbsences: 3,
  recentScores: 5,
  minScores: 2,
  achievementWatch: 50,
  achievementHigh: 40,
  minScoresForDecline: 4,
  declineWatch: 10,
  declineHigh: 20,
} as const

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

export function assessSupportNeeds(input: SupportInput, rules = SUPPORT_RULES) {
  const signals: SupportSignal[] = []

  // Excused days are neither a presence nor an unexplained absence.
  const counted = input.attendance.filter((day) => day.status !== "EXCUSED").sort((a, b) => b.date.getTime() - a.date.getTime())
  const firstAttended = counted.findIndex((day) => day.status !== "ABSENT")
  const streak = firstAttended === -1 ? counted.length : firstAttended
  const attendanceRate = counted.length ? Math.round((counted.filter((day) => day.status !== "ABSENT").length / counted.length) * 100) : null
  if (streak >= rules.consecutiveAbsences) {
    signals.push({ kind: "ATTENDANCE", severity: "HIGH", reason: `Absent for the last ${streak} recorded days` })
  } else if (attendanceRate !== null && counted.length >= rules.minAttendanceDays && attendanceRate < rules.attendanceWatch) {
    signals.push({
      kind: "ATTENDANCE",
      severity: attendanceRate < rules.attendanceHigh ? "HIGH" : "WATCH",
      reason: `${attendanceRate}% attendance over ${counted.length} recorded days`,
    })
  }

  const percentages = input.scores.map((score) => score.percentage)
  const recent = percentages.slice(-rules.recentScores)
  const recentAverage = recent.length ? mean(recent) : null
  if (recentAverage !== null && recent.length >= rules.minScores && recentAverage < rules.achievementWatch) {
    signals.push({
      kind: "ACHIEVEMENT",
      severity: recentAverage < rules.achievementHigh ? "HIGH" : "WATCH",
      reason: `Averaging ${Math.round(recentAverage)}% across the last ${recent.length} assessments`,
    })
  }
  if (percentages.length >= rules.minScoresForDecline) {
    const middle = Math.floor(percentages.length / 2)
    const drop = mean(percentages.slice(0, middle)) - mean(percentages.slice(middle))
    if (drop >= rules.declineWatch) {
      signals.push({ kind: "DECLINE", severity: drop >= rules.declineHigh ? "HIGH" : "WATCH", reason: `Average down ${Math.round(drop)} points against earlier work` })
    }
  }

  const priority = signals.reduce((total, signal) => total + (signal.severity === "HIGH" ? 3 : 1), 0)
  return { signals, priority, attendanceRate, recentAverage: recentAverage === null ? null : Math.round(recentAverage) }
}
