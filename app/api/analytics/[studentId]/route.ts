import { NextResponse } from "next/server"
import { auth } from "@/lib/auth-config"
import { getStudentAnalytics } from "@/lib/analytics/studentAnalytics"
import { canAccessStudent } from "@/lib/authorization"

export async function GET(_request: Request, { params }: { params: Promise<{ studentId: string }> }) {
  try {
    const session = await auth()
    const { studentId } = await params
    const access = await canAccessStudent(session, studentId)
    if (!access.ok || !["SCHOOL_ADMIN", "TEACHER", "PARENT"].includes(access.role)) return access.ok ? NextResponse.json({ error: "Forbidden" }, { status: 403 }) : access.response

    const analytics = await getStudentAnalytics(studentId, { includeClassAverages: access.role !== "PARENT" })
    if (!analytics) return NextResponse.json({ error: "Student not found" }, { status: 404 })
    return NextResponse.json(analytics)
  } catch (error) {
    console.error("Analytics fetch error:", error)
    return NextResponse.json({ error: "Unable to load analytics" }, { status: 500 })
  }
}
