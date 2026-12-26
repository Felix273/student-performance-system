import { NextRequest, NextResponse } from "next/server"
import { createHmac, timingSafeEqual } from "node:crypto"
import type { Session } from "next-auth"
import { prisma } from "@/lib/prisma"
import { isUserRole, requireRole, type UserRole } from "@/lib/authorization"

const TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60

// Bearer tokens, not cookies, authenticate this API, so any origin may call it.
export const mobileCorsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept",
}

export function mobileOptions() {
  return new NextResponse(null, { status: 204, headers: mobileCorsHeaders })
}

export function mobileJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { ...mobileCorsHeaders, "Cache-Control": "no-store" } })
}

type TokenPayload = { userId: string; sessionVersion?: number; exp: number }

function sign(input: string) {
  const secret = process.env.NEXTAUTH_SECRET
  // A built-in default would let anyone who has read the source forge a token.
  if (!secret) throw new Error("NEXTAUTH_SECRET must be set to issue or verify mobile tokens")
  return createHmac("sha256", secret).update(input).digest()
}

export function issueMobileToken(user: { id: string; role: string; schoolId: string | null; sessionVersion: number }, nowMs = Date.now()) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
  const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({
    userId: user.id,
    role: user.role,
    schoolId: user.schoolId,
    sessionVersion: user.sessionVersion,
    exp: Math.floor(nowMs / 1000) + TOKEN_TTL_SECONDS,
  })}`
  return `${unsigned}.${sign(unsigned).toString("base64url")}`
}

export function readMobileToken(token: string, nowMs = Date.now()): TokenPayload | null {
  const [header, body, signature, ...rest] = token.split(".")
  if (!header || !body || !signature || rest.length) return null
  const actual = Buffer.from(signature, "base64url")
  const expected = sign(`${header}.${body}`)
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"))
    if (typeof payload?.userId !== "string" || typeof payload.exp !== "number" || payload.exp <= nowMs / 1000) return null
    return payload
  } catch {
    return null
  }
}

/**
 * Authenticates a mobile request. Role, school and account state are re-read from the
 * database every time, exactly as for web sessions, so deactivation, role changes,
 * password changes and "sign out everywhere" take effect immediately. The returned
 * session works with the same authorization helpers the web API uses.
 */
export async function authenticateMobile(request: NextRequest, roles: readonly UserRole[]) {
  const fail = (error: string, status = 401) => ({ ok: false as const, response: mobileJson({ error }, status) })

  const header = request.headers.get("authorization")
  if (!header?.startsWith("Bearer ")) return fail("Bearer token required")
  const token = readMobileToken(header.slice(7).trim())
  if (!token) return fail("Your session is invalid or has expired. Please sign in again.")

  const user = await prisma.user.findUnique({
    where: { id: token.userId },
    select: { id: true, name: true, email: true, role: true, schoolId: true, isActive: true, sessionVersion: true, mustChangePassword: true, mfaEnabled: true, school: { select: { name: true, status: true } } },
  })
  if (!user || !isUserRole(user.role) || !user.isActive || user.school?.status !== "ACTIVE" || user.sessionVersion !== (token.sessionVersion ?? 0)) {
    return fail("Your session is no longer valid. Please sign in again.")
  }

  const session = {
    expires: new Date(token.exp * 1000).toISOString(),
    user: { id: user.id, name: user.name, email: user.email, role: user.role, schoolId: user.schoolId, schoolName: user.school.name, mustChangePassword: user.mustChangePassword, mfaEnabled: user.mfaEnabled },
  } as Session
  const access = requireRole(session, roles)
  if (!access.ok) {
    const { error } = await access.response.json()
    return fail(error, access.response.status)
  }
  return { ok: true as const, session, userId: user.id, role: user.role, schoolId: user.schoolId as string }
}

/** Re-emits a shared authorization helper's refusal with the mobile CORS headers. */
export async function mobileDenied(response: Response) {
  return mobileJson(await response.json(), response.status)
}
