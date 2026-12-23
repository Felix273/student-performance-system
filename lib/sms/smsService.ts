import dns from "node:dns"
import { prisma } from "@/lib/prisma"
import { normalizeKenyanPhone } from "./phoneUtils"

export type SmsCategory =
  | "FEE_RECEIPT"
  | "FEE_REMINDER"
  | "ATTENDANCE_ALERT"
  | "REPORT_PUBLISHED"
  | "GENERAL_BROADCAST"

export interface SendSmsOptions {
  to: string | string[]
  message: string
  schoolId: string
  category?: SmsCategory
  actorId?: string
}

export interface SmsResult {
  success: boolean
  recipientsCount: number
  sentCount: number
  failedCount: number
  simulated?: boolean
  error?: string
}

// The gateway is unreliable over IPv6 from some hosts.
try { dns.setDefaultResultOrder("ipv4first") } catch {}

const BATCH_SIZE = 100
const REQUEST_TIMEOUT_MS = 15_000

function gatewayConfig() {
  return {
    apiKey: (process.env.AT_API_KEY || process.env.AFRICAS_TALKING_API_KEY || "").trim(),
    username: (process.env.AT_USERNAME || process.env.AFRICAS_TALKING_USERNAME || "").trim(),
    senderId: (process.env.AT_SENDER_ID || process.env.AFRICAS_TALKING_SENDER_ID || "").trim(),
  }
}

export function isSmsConfigured(): boolean {
  const { apiKey, username } = gatewayConfig()
  return Boolean(apiKey && username)
}

export type SmsGatewayMode = "LIVE" | "SANDBOX" | "SIMULATED"
export function smsGatewayMode(): SmsGatewayMode {
  if (!isSmsConfigured()) return "SIMULATED"
  return gatewayConfig().username.toLowerCase() === "sandbox" ? "SANDBOX" : "LIVE"
}

type GatewayRecipient = { number?: string; status?: string; messageId?: string; cost?: string }

async function postBatch(recipients: string[], message: string) {
  const { apiKey, username, senderId } = gatewayConfig()
  const sandbox = username.toLowerCase() === "sandbox"
  const params = new URLSearchParams({ username, to: recipients.join(","), message })
  if (senderId && !sandbox) params.append("from", senderId)

  const response = await fetch(`https://api.${sandbox ? "sandbox." : ""}africastalking.com/version1/messaging`, {
    method: "POST",
    headers: { apiKey, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  // Authentication failures come back as plain text, not JSON.
  const text = await response.text()
  if (!response.ok) throw new Error(`SMS gateway responded ${response.status}: ${text.slice(0, 200)}`)
  const data = JSON.parse(text) as { SMSMessageData?: { Message?: string; Recipients?: GatewayRecipient[] } }
  const entries = data.SMSMessageData?.Recipients ?? []
  if (!entries.length) throw new Error(data.SMSMessageData?.Message || "SMS gateway accepted no recipients")
  return entries
}

/** Sends to each distinct valid number. Never throws; every attempt, including failures, is written to the ledger. */
export async function sendSms({ to, message, schoolId, category = "GENERAL_BROADCAST", actorId }: SendSmsOptions): Promise<SmsResult> {
  const rawList = Array.isArray(to) ? to : [to]
  const recipients = [...new Set(rawList.map(normalizeKenyanPhone).filter((phone): phone is string => Boolean(phone)))]
  if (!recipients.length) {
    return { success: false, recipientsCount: 0, sentCount: 0, failedCount: rawList.length, error: "No valid phone numbers provided" }
  }

  const simulated = !isSmsConfigured()
  const log = { schoolId, message, category, sentById: actorId || null }
  let sentCount = 0
  let error: string | undefined

  for (let start = 0; start < recipients.length; start += BATCH_SIZE) {
    const batch = recipients.slice(start, start + BATCH_SIZE)
    let entries: GatewayRecipient[] = []
    let failure = "FAILED"
    if (!simulated) {
      try {
        entries = await postBatch(batch, message)
      } catch (caught) {
        error = caught instanceof Error ? caught.message : "SMS delivery failed"
        // After a timeout the gateway may still have delivered the batch, so do not claim it failed.
        if (caught instanceof Error && caught.name === "TimeoutError") failure = "UNKNOWN"
        console.error("SMS gateway error:", error)
      }
    }

    const data = batch.map((recipient) => {
      if (simulated) return { ...log, recipient, status: "SIMULATED" }
      const match = entries.find((entry) => entry.number === recipient)
      if (match?.status === "Success") sentCount++
      return { ...log, recipient, messageId: match?.messageId && match.messageId !== "None" ? match.messageId : null, cost: match?.cost || null, status: match?.status || failure }
    })
    try {
      await prisma.smsDeliveryLog.createMany({ data })
    } catch (caught) {
      console.error("Failed to write SMS delivery log:", caught)
    }
  }

  return {
    success: simulated || sentCount > 0,
    simulated,
    recipientsCount: recipients.length,
    sentCount,
    failedCount: simulated ? 0 : recipients.length - sentCount,
    ...(error ? { error } : {}),
  }
}
