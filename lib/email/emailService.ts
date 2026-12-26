import tls from "node:tls"
import nodemailer from "nodemailer"
import type { Transporter } from "nodemailer"
import { runsOnCloudflare } from "@/lib/cloudflare"

interface EmailOptions {
  to: string
  subject: string
  html: string
  text?: string
}

// ---------------------------------------------------------------------------
// Transporter singleton
//
// WHY: Creating a new Nodemailer transport on every sendEmail() call opens a
// fresh TCP/TLS connection each time. For Gmail and Resend this adds ~200 ms
// of latency per email and burns through connection limits. Ethereal creates
// a new test account on every call, making preview URLs inconsistent.
//
// The singleton is initialised once on first use and reused for all subsequent
// calls within the same process. In serverless environments (Vercel) each warm
// instance reuses the connection; cold starts pay the one-time setup cost.
// ---------------------------------------------------------------------------
let _transporter: Transporter | null = null

type SocketCallback = (error: Error | null, socket?: { connection: tls.TLSSocket; secured: true }) => void

/**
 * Nodemailer looks up the mail server's IP address and connects to that. Cloudflare then checks the
 * server's certificate against the IP address and refuses, so there we connect by name ourselves.
 */
function secureSocket(host: string) {
  if (!runsOnCloudflare()) return {}
  return {
    getSocket: (_options: unknown, callback: SocketCallback) => {
      const connection = tls.connect({ host, port: 465, servername: host })
      connection.once("error", callback)
      connection.once("secureConnect", () => {
        connection.off("error", callback)
        callback(null, { connection, secured: true })
      })
    },
  }
}

/** True only when production has a usable provider, key and sender address. */
export function isEmailDeliveryConfigured() {
  const provider = process.env.EMAIL_PROVIDER?.trim().toLowerCase()
  const from = process.env.EMAIL_FROM?.trim()
  if (provider === "resend" && process.env.RESEND_API_KEY?.trim() && from) return true
  if (provider === "gmail" && process.env.GMAIL_USER?.trim() && process.env.GMAIL_APP_PASSWORD?.trim() && from) return true
  return process.env.NODE_ENV !== "production"
}

async function getTransporter(): Promise<Transporter> {
  if (_transporter) return _transporter

  const provider = process.env.EMAIL_PROVIDER?.trim().toLowerCase()

  if (provider === "resend" && process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim()) {
    // Resend — recommended for production
    _transporter = nodemailer.createTransport({
      ...secureSocket("smtp.resend.com"),
      host: "smtp.resend.com",
      port: 465,
      secure: true,
      auth: {
        user: "resend",
        pass: process.env.RESEND_API_KEY,
      },
    })
  } else if (provider === "gmail" && process.env.GMAIL_USER?.trim() && process.env.GMAIL_APP_PASSWORD?.trim() && process.env.EMAIL_FROM?.trim()) {
    // Gmail SMTP
    _transporter = nodemailer.createTransport({
      ...secureSocket("smtp.gmail.com"),
      service: "gmail",
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD,
      },
    })
  } else {
    // Ethereal — free test accounts for development / CI
    const testAccount = await nodemailer.createTestAccount()
    _transporter = nodemailer.createTransport({
      host: "smtp.ethereal.email",
      port: 587,
      secure: false,
      auth: {
        user: testAccount.user,
        pass: testAccount.pass,
      },
    })
    console.log("📧 Ethereal test account:", testAccount.user)
  }

  return _transporter
}

export async function sendEmail({ to, subject, html, text }: EmailOptions) {
  try {
    if (!isEmailDeliveryConfigured()) {
      return { success: false, error: "Email delivery is not configured" }
    }
    const transporter = await getTransporter()

    const info = await transporter.sendMail({
      from: process.env.EMAIL_FROM || "Fentech StudentOS <noreply@example.invalid>",
      to,
      subject,
      html,
      text: text ?? html.replace(/<[^>]*>/g, ""), // Strip HTML for plain-text fallback
    })

    console.log("✓ Email sent:", info.messageId)

    const previewUrl = nodemailer.getTestMessageUrl(info)
    if (previewUrl) {
      console.log("📧 Preview URL:", previewUrl)
    }

    return {
      success: true,
      messageId: info.messageId as string,
      previewUrl: previewUrl || undefined,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown email error"
    console.error("✗ Email sending failed:", error)
    return { success: false, error: message }
  }
}

export async function sendBulkEmail(emails: EmailOptions[]) {
  const results = await Promise.all(emails.map((email) => sendEmail(email)))

  return {
    sent: results.filter((result) => result.success).length,
    failed: results.filter((result) => !result.success).length,
    results,
  }
}
