"use client"

import { useState } from "react"
import { useRefresh } from "@/lib/hooks/useRefresh"

type Assessment = { id: string; title: string; type: string; maxScore: number; date: string }
const TYPES = ["QUIZ", "ASSIGNMENT", "MID_TERM", "FINAL_EXAM", "PROJECT"]
const field = "mt-1.5 min-h-11 w-full rounded-xl border border-[#c7cad5] bg-white px-3.5 text-sm font-normal text-[#1c1c1e] outline-none focus:border-[#4262ff]"

export default function AssessmentActions({ assessment }: { assessment: Assessment }) {
  const { refresh } = useRefresh()
  const [form, setForm] = useState<Assessment | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const send = async (method: "PATCH" | "DELETE") => {
    setBusy(true)
    setError("")
    try {
      const response = await fetch(`/api/assessments/${assessment.id}`, { method, headers: { "Content-Type": "application/json" }, ...(method === "PATCH" ? { body: JSON.stringify(form) } : {}) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || "The change could not be saved")
      setForm(null)
      refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be saved")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" onClick={() => { setForm(assessment); setError("") }} className="text-xs font-semibold text-slate-600 hover:text-slate-900">Edit</button>
      {form && (
        <div role="dialog" aria-modal="true" aria-label={`Edit ${assessment.title}`} onKeyDown={(event) => { if (event.key === "Escape") setForm(null) }} className="fixed inset-0 z-50 flex items-center justify-center whitespace-normal bg-black/40 p-4">
          <form onSubmit={(event) => { event.preventDefault(); void send("PATCH") }} className="w-full max-w-md space-y-4 rounded-[24px] bg-white p-6 text-xs font-semibold text-[#4f5664] shadow-2xl">
            <h2 className="text-lg font-semibold text-[#1c1c1e]">Edit assessment</h2>
            {error && <p role="alert" className="rounded-xl bg-[#fff1f1] px-4 py-2.5 text-sm font-medium text-[#a33a3a]">{error}</p>}
            <label className="block">Title<input autoFocus required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} className={field} /></label>
            <label className="block">Type<select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value })} className={field}>{TYPES.map((type) => <option key={type} value={type}>{type.replaceAll("_", " ").toLowerCase()}</option>)}</select></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">Maximum score<input required type="number" min="0.5" step="0.5" value={form.maxScore || ""} onChange={(event) => setForm({ ...form, maxScore: Number(event.target.value) })} className={field} /></label>
              <label className="block">Date<input required type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} className={field} /></label>
            </div>
            <div className="flex items-center justify-between gap-3 pt-2">
              <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Delete “${assessment.title}”? This only works while it has no scores.`)) void send("DELETE") }} className="rounded-lg px-2 py-2 text-red-700 hover:bg-red-50">Delete</button>
              <div className="flex gap-2">
                <button type="button" onClick={() => setForm(null)} className="miro-pill border border-[#d8dde5] px-4 py-2">Cancel</button>
                <button disabled={busy} className="miro-pill bg-[#1c1c1e] px-4 py-2 text-white disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>
              </div>
            </div>
          </form>
        </div>
      )}
    </>
  )
}
