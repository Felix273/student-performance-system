import { auth } from "@/lib/auth-config"
import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { localToday } from "@/lib/dates"
import AttendanceOverviewClient from "./AttendanceOverviewClient"

export const metadata = {
  title: "Daily Attendance | Fentech StudentOS",
}

export default async function AttendancePage() {
  const session = await auth()
  if (!session || !["SCHOOL_ADMIN", "TEACHER"].includes(session.user.role || "")) {
    redirect("/dashboard")
  }

  const schoolId = session.user.schoolId
  if (!schoolId) redirect("/dashboard")

  const isTeacher = session.user.role === "TEACHER"

  // Fetch classes: scoped to teacher if teacher, or all school classes if admin
  const classes = await prisma.class.findMany({
    where: {
      schoolId,
      ...(isTeacher ? { teachers: { some: { teacherId: session.user.id } } } : {}),
    },
    select: {
      id: true,
      name: true,
      grade: true,
      _count: { select: { students: true } },
    },
    orderBy: { name: "asc" },
  })

  const school = await prisma.school.findUnique({ where: { id: schoolId }, select: { timezone: true } })
  const todayDate = localToday(school?.timezone)

  const todayRecords = await prisma.attendance.findMany({
    where: {
      student: { schoolId, classId: { in: classes.map((item) => item.id) } },
      date: todayDate,
    },
    include: {
      student: {
        select: {
          id: true,
          name: true,
          admissionNo: true,
          class: { select: { id: true, name: true, grade: true } },
        },
      },
    },
  })

  const todayFormatted = todayDate.toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  })

  return (
    <AttendanceOverviewClient
      classes={classes}
      todayRecords={todayRecords}
      todayFormatted={todayFormatted}
    />
  )
}
