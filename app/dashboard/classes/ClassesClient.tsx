"use client"

import { useState } from "react"
import Link from "next/link"
import { useRefresh } from "@/lib/hooks/useRefresh"
import { gradeLabel } from "@/lib/grade"

type ClassRow = { id: string; name: string; grade: string; classTeachers: string[]; students: { id: string; name: string; admissionNo: string }[] }
const field = "min-h-11 w-full rounded-xl border border-[#c7cad5] bg-white px-3.5 text-sm text-[#1c1c1e] outline-none focus:border-[#4262ff]"
const outline = "miro-pill border border-[#d8dde5] px-3.5 py-2 text-xs font-semibold text-[#1c1c1e] hover:bg-[#f7f8fa] disabled:opacity-50"

export default function ClassesClient({ classes }: { classes: ClassRow[] }) {
  const { refresh } = useRefresh()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const [draft, setDraft] = useState({ name: "", grade: "" })
  const [editing, setEditing] = useState<{ id: string; name: string; grade: string } | null>(null)
  const [moving, setMoving] = useState<{ from: ClassRow; to: string; ids: Set<string> } | null>(null)

  const send = async (url: string, method: string, body: unknown, success: (data: { moved?: number }) => string) => {
    setBusy(true)
    setError("")
    setMessage("")
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || "The change could not be saved")
      setMessage(success(data))
      refresh()
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be saved")
      return false
    } finally {
      setBusy(false)
    }
  }

  const create = async (event: React.FormEvent) => {
    event.preventDefault()
    if (await send("/api/classes", "POST", draft, () => `${draft.name} created.`)) setDraft({ name: "", grade: "" })
  }
  const rename = async (event: React.FormEvent) => {
    event.preventDefault()
    if (editing && (await send(`/api/classes/${editing.id}`, "PATCH", editing, () => `${editing.name} updated.`))) setEditing(null)
  }
  const move = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!moving) return
    const target = classes.find((item) => item.id === moving.to)
    if (await send("/api/students/move", "POST", { fromClassId: moving.from.id, toClassId: moving.to, studentIds: [...moving.ids] }, (data) => `${data.moved} learner(s) moved to ${target?.name}.`)) setMoving(null)
  }

  return (
    <div className="space-y-5">
      {message && <p role="status" className="rounded-2xl bg-[#c3faf5] px-5 py-4 text-sm font-medium text-[#187574]">{message}</p>}
      {error && <p role="alert" className="rounded-2xl bg-[#fff1f1] px-5 py-4 text-sm font-medium text-[#a33a3a]">{error}</p>}

      <form onSubmit={create} className="miro-surface grid gap-3 p-5 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="text-xs font-semibold text-[#4f5664]">Class name<input required maxLength={80} placeholder="e.g. Grade 4 Blue" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} className={`mt-1.5 ${field}`} /></label>
        <label className="text-xs font-semibold text-[#4f5664]">Grade<input required maxLength={40} placeholder="e.g. Grade 4" value={draft.grade} onChange={(event) => setDraft({ ...draft, grade: event.target.value })} className={`mt-1.5 ${field}`} /></label>
        <button disabled={busy} className="miro-pill min-h-11 bg-[#1c1c1e] px-5 text-sm font-semibold text-white disabled:opacity-50">Add class</button>
      </form>

      <section className="miro-surface divide-y divide-[#eef0f3]">
        {classes.length === 0 && <p className="px-6 py-16 text-center text-sm text-[#6b6f7e]">No classes yet. Add the first one above.</p>}
        {classes.map((item) => (
          <article key={item.id} className="p-5 sm:px-7">
            {editing?.id === item.id ? (
              <form onSubmit={rename} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
                <input autoFocus aria-label="Class name" required maxLength={80} value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} className={field} />
                <input aria-label="Grade" required maxLength={40} value={editing.grade} onChange={(event) => setEditing({ ...editing, grade: event.target.value })} className={field} />
                <div className="flex gap-2"><button disabled={busy} className="miro-pill bg-[#1c1c1e] px-4 py-2 text-xs font-semibold text-white">Save</button><button type="button" onClick={() => setEditing(null)} className={outline}>Cancel</button></div>
              </form>
            ) : (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-semibold text-[#1c1c1e]">{item.name}</h2>
                  <p className="mt-1 text-xs text-[#6b6f7e]">{gradeLabel(item.grade)} · {item.students.length} learner{item.students.length === 1 ? "" : "s"} · {item.classTeachers.length ? `Class teacher: ${item.classTeachers.join(", ")}` : "No class teacher"}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => setEditing({ id: item.id, name: item.name, grade: item.grade })} className={outline}>Rename</button>
                  <button type="button" disabled={!item.students.length || classes.length < 2} onClick={() => setMoving({ from: item, to: "", ids: new Set(item.students.map((student) => student.id)) })} className={outline}>Move learners</button>
                  <button type="button" disabled={busy || item.students.length > 0} title={item.students.length ? "Move the learners out first" : undefined} onClick={() => { if (window.confirm(`Delete ${item.name}?`)) void send(`/api/classes/${item.id}`, "DELETE", null, () => `${item.name} deleted.`) }} className="rounded-lg px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40">Delete</button>
                </div>
              </div>
            )}
          </article>
        ))}
      </section>

      {moving && (
        <div role="dialog" aria-modal="true" aria-label={`Move learners from ${moving.from.name}`} onKeyDown={(event) => { if (event.key === "Escape") setMoving(null) }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={move} className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-[24px] bg-white p-6 shadow-2xl">
            <h2 className="text-lg font-semibold text-[#1c1c1e]">Move learners from {moving.from.name}</h2>
            <p className="mt-1 text-xs leading-5 text-[#6b6f7e]">Results, attendance and payments stay with each learner. From now on they are billed on the new class&apos;s fee plans, except for terms they have already paid towards.</p>
            <p className="mt-2 text-xs font-medium leading-5 text-[#746019]">Promoting learners at year end? Make the new academic year current in School Settings first, so this year&apos;s unpaid fees stay on their old class.</p>
            <label className="mt-4 text-xs font-semibold text-[#4f5664]">Move to
              <select autoFocus required value={moving.to} onChange={(event) => setMoving({ ...moving, to: event.target.value })} className={`mt-1.5 ${field}`}>
                <option value="">Choose a class</option>
                {classes.filter((item) => item.id !== moving.from.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <div className="mt-4 flex items-center justify-between text-xs font-semibold text-[#4f5664]">
              <span>{moving.ids.size} of {moving.from.students.length} selected</span>
              <button type="button" className="text-[#4262ff]" onClick={() => setMoving({ ...moving, ids: new Set(moving.ids.size ? [] : moving.from.students.map((student) => student.id)) })}>{moving.ids.size ? "Clear all" : "Select all"}</button>
            </div>
            <div className="mt-2 min-h-0 flex-1 divide-y divide-[#eef0f3] overflow-y-auto rounded-xl border border-[#e0e2e8]">
              {moving.from.students.map((student) => (
                <label key={student.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <input type="checkbox" checked={moving.ids.has(student.id)} onChange={() => { const ids = new Set(moving.ids); if (!ids.delete(student.id)) ids.add(student.id); setMoving({ ...moving, ids }) }} className="h-4 w-4 accent-[#1c1c1e]" />
                  <span>{student.name}</span><span className="ml-auto font-mono text-xs text-[#6b6f7e]">{student.admissionNo}</span>
                </label>
              ))}
            </div>
            {error && <p role="alert" className="mt-3 text-sm font-medium text-[#a33a3a]">{error}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setMoving(null)} className={outline}>Cancel</button>
              <button disabled={busy || !moving.ids.size || !moving.to} className="miro-pill bg-[#1c1c1e] px-5 py-2 text-xs font-semibold text-white disabled:opacity-50">{busy ? "Moving…" : `Move ${moving.ids.size}`}</button>
            </div>
          </form>
        </div>
      )}
      {classes.length > 0 && <p className="text-xs text-[#6b6f7e]">Assign class teachers under <Link href="/dashboard/users" className="font-semibold text-[#4262ff]">Staff &amp; Assignments</Link>.</p>}
    </div>
  )
}
