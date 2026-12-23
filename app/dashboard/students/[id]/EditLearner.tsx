"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useRefresh } from "@/lib/hooks/useRefresh"
import { gradeLabel } from "@/lib/grade"

type Props = {
  student: { id: string; name: string; admissionNo: string; parentPhone: string | null; classId: string }
  classes: { id: string; name: string; grade: string }[]
}

const field = "mt-1.5 min-h-11 w-full rounded-xl border border-[#c7cad5] bg-white px-3.5 text-sm font-normal text-[#1c1c1e] outline-none focus:border-[#4262ff] focus:ring-3 focus:ring-[#4262ff]/10"
const label = "block text-xs font-semibold text-[#4f5664]"

export default function EditLearner({ student, classes }: Props) {
  const router = useRouter()
  const { refresh } = useRefresh()
  const initial = { name: student.name, admissionNo: student.admissionNo, parentPhone: student.parentPhone ?? "", classId: student.classId }
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")

  const send = async (method: "PATCH" | "DELETE") => {
    setBusy(true)
    setError("")
    setMessage("")
    try {
      const response = await fetch(`/api/students/${student.id}`, {
        method,
        ...(method === "PATCH" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) } : {}),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || "The change could not be saved")
      if (method === "DELETE") return router.push("/dashboard/students")
      setMessage("Learner record updated.")
      setOpen(false)
      refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be saved")
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="miro-surface p-5 sm:p-6" aria-labelledby="edit-learner-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 id="edit-learner-title" className="text-lg font-medium text-[#1c1c1e]">Learner record</h3>
          <p className="mt-1 text-xs text-[#6b6f7e]">Guardian phone: {student.parentPhone ?? "not recorded"}</p>
        </div>
        <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); setForm(initial); setError("") }} className="miro-pill border border-[#d8dde5] px-4 py-2 text-xs font-semibold text-[#1c1c1e] hover:bg-[#f7f8fa]">
          {open ? "Cancel" : "Edit record"}
        </button>
      </div>
      {message && <p role="status" className="mt-4 rounded-xl bg-[#c3faf5] px-4 py-2.5 text-sm font-medium text-[#187574]">{message}</p>}
      {error && <p role="alert" className="mt-4 rounded-xl bg-[#fff1f1] px-4 py-2.5 text-sm font-medium text-[#a33a3a]">{error}</p>}
      {open && (
        <form onSubmit={(event) => { event.preventDefault(); void send("PATCH") }} className="mt-5 space-y-5 border-t border-[#eef0f3] pt-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={label}>Full name<input required minLength={2} maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className={field} /></label>
            <label className={label}>Admission number<input required maxLength={50} value={form.admissionNo} onChange={(event) => setForm({ ...form, admissionNo: event.target.value })} className={field} /></label>
            <label className={label}>Class
              <select value={form.classId} onChange={(event) => setForm({ ...form, classId: event.target.value })} className={field}>
                {classes.map((item) => <option key={item.id} value={item.id}>{item.name} ({gradeLabel(item.grade)})</option>)}
              </select>
            </label>
            <label className={label}>Guardian phone<input type="tel" value={form.parentPhone} placeholder="e.g. 0712 345 678" onChange={(event) => setForm({ ...form, parentPhone: event.target.value })} className={field} /></label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Delete ${student.name}? This only works for a record with no attendance, results or payments.`)) void send("DELETE") }} className="rounded-lg px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">Delete record</button>
            <button disabled={busy} className="miro-pill bg-[#1c1c1e] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Save changes"}</button>
          </div>
        </form>
      )}
    </section>
  )
}
