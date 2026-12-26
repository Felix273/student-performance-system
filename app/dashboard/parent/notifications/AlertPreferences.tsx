"use client"

import { useState } from "react"

type Preferences = { emailEnabled: boolean; inAppEnabled: boolean; smsEnabled: boolean; dailyDigest: boolean; acknowledgementRequired: boolean | null }

export default function AlertPreferences({ initial, emailAvailable }: { initial: Preferences; emailAvailable: boolean }) {
  const [saved, setSaved] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")

  const change = async (key: "smsEnabled" | "emailEnabled" | "inAppEnabled", value: boolean) => {
    setBusy(true)
    setMessage("")
    const next = { ...saved, [key]: value }
    try {
      const response = await fetch("/api/parent/notification-preferences", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) })
      if (!response.ok) throw new Error("Not saved")
      setSaved(next)
      setMessage("Preferences saved.")
    } catch {
      setMessage("Your change was not saved. Please try again.")
    } finally {
      setBusy(false)
    }
  }

  const options = [
    { key: "smsEnabled", label: "SMS to my phone", help: "Absence alerts, fee receipts and school messages.", disabled: false },
    { key: "inAppEnabled", label: "Alerts on this page", help: "Published results and learning updates.", disabled: false },
    { key: "emailEnabled", label: "Email", help: emailAvailable ? "Published results by email." : "Your school has not set up email yet.", disabled: !emailAvailable },
  ] as const

  return (
    <section className="miro-surface mt-8 p-6" aria-labelledby="alert-preferences-title">
      <h2 id="alert-preferences-title" className="text-lg font-semibold text-[#1c1c1e]">How we contact you</h2>
      <div className="mt-4 divide-y divide-[#eef0f3]">
        {options.map((option) => (
          <label key={option.key} className="flex items-start gap-4 py-4">
            <input type="checkbox" checked={saved[option.key]} disabled={busy || option.disabled} onChange={(event) => change(option.key, event.target.checked)} className="mt-0.5 h-4 w-4 accent-[#1c1c1e]" />
            <span><span className="block text-sm font-semibold">{option.label}</span><span className="block text-xs text-[#6b6f7e]">{option.help}</span></span>
          </label>
        ))}
      </div>
      {message && <p role="status" className="text-sm font-medium text-[#4c5fa8]">{message}</p>}
    </section>
  )
}
