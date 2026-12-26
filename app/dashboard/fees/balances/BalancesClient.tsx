"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { downloadCsv } from "@/lib/csv"
import StatCard from "@/components/ui/StatCard"

type Row = { id: string; name: string; admissionNo: string; classId: string; className: string; charged: number; paid: number; balance: number; overdue: number; broughtForward: number; reachable: boolean }
type Summary = { sent: number; simulated: number; failed: number; noBalance: number; noPhone: string[] }

const money = (value: number) => `KES ${value.toLocaleString("en-KE", { maximumFractionDigits: 2 })}`
const BATCH = 100

function describe(summary: Summary) {
  const parts = [
    summary.sent ? `${summary.sent} sent` : "",
    summary.simulated ? `${summary.simulated} simulated, nothing was actually sent` : "",
    summary.failed ? `${summary.failed} failed` : "",
    summary.noBalance ? `${summary.noBalance} skipped, already paid` : "",
    summary.noPhone.length ? `${summary.noPhone.length} skipped, no reachable number` : "",
  ].filter(Boolean)
  return `Reminders: ${parts.join("; ") || "none sent"}.`
}

export default function BalancesClient({ rows, learners, gatewayMode }: { rows: Row[]; learners: number; gatewayMode: "LIVE" | "SANDBOX" | "SIMULATED" }) {
  const [search, setSearch] = useState("")
  const [classId, setClassId] = useState("")
  const [overdueOnly, setOverdueOnly] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")

  const classes = useMemo(() => [...new Map(rows.map((row) => [row.classId, row.className]))].sort((a, b) => a[1].localeCompare(b[1])), [rows])
  const visible = useMemo(() => {
    const query = search.trim().toLowerCase()
    return rows.filter((row) => (!classId || row.classId === classId) && (!overdueOnly || row.overdue > 0) && (!query || `${row.name} ${row.admissionNo}`.toLowerCase().includes(query)))
  }, [rows, search, classId, overdueOnly])
  // Only learners currently on screen can be messaged, so a filter never hides who will be texted.
  const recipients = visible.filter((row) => row.reachable && selected.has(row.id))
  const reachable = visible.filter((row) => row.reachable)
  const allSelected = reachable.length > 0 && recipients.length === reachable.length
  const balance = rows.reduce((sum, row) => sum + row.balance, 0)
  const overdue = rows.reduce((sum, row) => sum + row.overdue, 0)

  const toggle = (id: string) => setSelected((current) => {
    const next = new Set(current)
    if (!next.delete(id)) next.add(id)
    return next
  })

  const remind = async () => {
    if (!window.confirm(`Send an SMS with the current balance to ${recipients.length} guardian(s)?${gatewayMode === "LIVE" ? " Your SMS provider may charge for each message." : ""}`)) return
    setBusy(true)
    setError("")
    setMessage("")
    const total: Summary = { sent: 0, simulated: 0, failed: 0, noBalance: 0, noPhone: [] }
    const ids = recipients.map((row) => row.id)
    let done = 0
    try {
      for (; done < ids.length; done += BATCH) {
        const batch = ids.slice(done, done + BATCH)
        const response = await fetch("/api/fees/reminders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ studentIds: batch }) })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || "Reminders could not be sent")
        total.sent += data.sent
        total.simulated += data.simulated
        total.failed += data.failed
        total.noBalance += data.noBalance
        total.noPhone.push(...data.noPhone)
        // Finished batches are deselected so a retry never texts the same family twice.
        setSelected((current) => new Set([...current].filter((id) => !batch.includes(id))))
      }
      setMessage(describe(total))
    } catch (cause) {
      setError(`${cause instanceof Error ? cause.message : "Reminders could not be sent"}. ${done ? describe(total) : ""} Check the SMS ledger before trying again.`)
    } finally {
      setBusy(false)
    }
  }

  const exportCsv = () => downloadCsv("fee-balances.csv", [
    ["Admission no.", "Learner", "Class", "Charged", "Paid", "Balance", "Overdue", "From earlier years"],
    ...visible.map((row) => [row.admissionNo, row.name, row.className, row.charged, row.paid, row.balance, row.overdue, row.broughtForward]),
  ])

  return (
    <>
      <section className="grid gap-3 sm:grid-cols-3">
        <StatCard title="Outstanding" value={money(balance)} color="orange" />
        <StatCard title="Overdue" value={money(overdue)} color="red" />
        <StatCard title="Learners owing" value={`${rows.length} of ${learners}`} color="blue" />
      </section>

      {gatewayMode !== "LIVE" && <p className="rounded-2xl bg-[#fff4c4] px-5 py-4 text-sm text-[#746019]">{gatewayMode === "SANDBOX" ? "The SMS gateway is in sandbox mode, so messages do not reach real phones." : "No SMS gateway is configured, so reminders are only recorded as simulations."}</p>}
      {message && <p role="status" className="rounded-2xl bg-[#c3faf5] px-5 py-4 text-sm font-medium text-[#187574]">{message}</p>}
      {error && <p role="alert" className="rounded-2xl bg-[#fff1f1] px-5 py-4 text-sm font-medium text-[#a33a3a]">{error}</p>}

      <section className="miro-surface overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-[#eef0f3] p-5 lg:flex-row lg:items-center">
          <input type="search" aria-label="Search learners" placeholder="Search name or admission no." value={search} onChange={(event) => setSearch(event.target.value)} className="min-h-10 rounded-xl border border-[#dfe2e8] px-3.5 text-sm outline-none focus:border-[#4262ff] lg:w-64" />
          <select aria-label="Class" value={classId} onChange={(event) => setClassId(event.target.value)} className="min-h-10 rounded-xl border border-[#dfe2e8] bg-white px-3 text-sm">
            <option value="">All classes</option>
            {classes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <label className="flex min-h-10 items-center gap-2 text-sm text-[#4f5664]"><input type="checkbox" checked={overdueOnly} onChange={(event) => setOverdueOnly(event.target.checked)} className="h-4 w-4 accent-[#1c1c1e]" />Overdue only</label>
          <div className="flex flex-wrap gap-2 lg:ml-auto">
            <button type="button" onClick={exportCsv} disabled={!visible.length} className="miro-pill border border-[#d8dde5] px-4 py-2.5 text-xs font-semibold disabled:opacity-50">Export CSV</button>
            <button type="button" onClick={remind} disabled={busy || !recipients.length} className="miro-pill bg-[#1c1c1e] px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-40">{busy ? "Sending…" : `Send SMS reminder (${recipients.length})`}</button>
          </div>
        </div>
        {visible.length ? (
          <div className="overflow-x-auto" tabIndex={0} aria-label="Fee balances table">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="bg-[#f7f8fa] text-left text-[11px] font-semibold uppercase tracking-wide text-[#6b6f7e]">
                <tr>
                  <th className="w-12 px-5 py-3"><input type="checkbox" aria-label="Select all learners with a reachable guardian" checked={allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(reachable.map((row) => row.id)))} className="h-4 w-4 accent-[#1c1c1e]" /></th>
                  <th className="px-4 py-3">Learner</th><th className="px-4 py-3">Class</th>
                  <th className="px-4 py-3 text-right">Charged</th><th className="px-4 py-3 text-right">Paid</th><th className="px-4 py-3 text-right">Balance</th><th className="px-5 py-3 text-right">Overdue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef0f3]">
                {visible.map((row) => (
                  <tr key={row.id} className="hover:bg-[#fafbfc]">
                    <td className="px-5 py-3.5"><input type="checkbox" aria-label={`Select ${row.name}`} disabled={!row.reachable} checked={row.reachable && selected.has(row.id)} onChange={() => toggle(row.id)} className="h-4 w-4 accent-[#1c1c1e]" /></td>
                    <td className="px-4 py-3.5"><Link href={`/dashboard/students/${row.id}`} className="font-medium text-[#1c1c1e] hover:text-[#4262ff]">{row.name}</Link><span className="block text-xs text-[#6b6f7e]">{row.admissionNo}{row.reachable ? "" : " · no guardian number for SMS"}</span></td>
                    <td className="px-4 py-3.5 text-[#555a6a]">{row.className}</td>
                    <td className="px-4 py-3.5 text-right font-mono">{money(row.charged)}</td>
                    <td className="px-4 py-3.5 text-right font-mono">{money(row.paid)}</td>
                    <td className="px-4 py-3.5 text-right font-mono font-semibold">{money(row.balance)}{row.broughtForward > 0 && <span className="block font-sans text-xs font-normal text-[#6b6f7e]">{money(row.broughtForward)} from earlier years</span>}</td>
                    <td className="px-5 py-3.5 text-right font-mono text-[#a33a3a]">{row.overdue ? money(row.overdue) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="px-6 py-16 text-center text-sm text-[#6b6f7e]">{rows.length ? "No learners match these filters." : "Nobody owes fees."}</p>}
      </section>
    </>
  )
}
