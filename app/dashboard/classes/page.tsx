import { redirect } from "next/navigation"
import { auth } from "@/lib/auth-config"
import { prisma } from "@/lib/prisma"
import ClassesClient from "./ClassesClient"

export const metadata = { title: "Classes | Fentech StudentOS" }

export default async function ClassesPage() {
  const session = await auth()
  if (!session || session.user.role !== "SCHOOL_ADMIN" || !session.user.schoolId) redirect("/dashboard")
  const classes = await prisma.class.findMany({
    where: { schoolId: session.user.schoolId },
    select: {
      id: true,
      name: true,
      grade: true,
      students: { select: { id: true, name: true, admissionNo: true }, orderBy: { name: "asc" } },
      teachers: { where: { subjectId: null }, select: { teacher: { select: { name: true } } } },
    },
    orderBy: { name: "asc" },
  })
  return (
    <div className="space-y-8 animate-fade-in">
      <header className="border-b border-[#e0e2e8] pb-8">
        <h1 className="text-4xl font-medium tracking-[-.055em] text-[#1c1c1e] sm:text-5xl">Classes</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-[#6b6f7e]">Create and rename classes, and move learners between them, for example at the end of a year.</p>
      </header>
      <ClassesClient classes={classes.map(({ teachers, ...item }) => ({ ...item, classTeachers: teachers.map(({ teacher }) => teacher.name) }))} />
    </div>
  )
}
