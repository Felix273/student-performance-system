import { NextRequest } from "next/server"
import { CredentialsSignin } from "next-auth"
import { prisma } from "@/lib/prisma"
import { verifyCredentials } from "@/lib/auth/credentials"
import { clientIp } from "@/lib/platform/audit"
import { issueMobileToken, mobileJson, mobileOptions } from "@/lib/security/mobileAuth"

export const OPTIONS = mobileOptions

const signInErrors: Record<string, { status: number; error: string }> = {
  mfa_required: { status: 401, error: "Enter the code from your authenticator app" },
  invalid_code: { status: 401, error: "That verification code is not valid" },
  account_locked: { status: 429, error: "Too many failed attempts. Try again in 15 minutes." },
  account_unavailable: { status: 403, error: "This account or school is not active" },
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null)
    if (typeof body?.email !== "string" || typeof body?.password !== "string" || !body.email || !body.password) {
      return mobileJson({ error: "Email and password are required" }, 400)
    }

    // The same verifier as the web form: lockout, second factor and audit all apply here too.
    const verified = await verifyCredentials({
      email: body.email,
      password: body.password,
      code: typeof body.code === "string" ? body.code : undefined,
      ip: clientIp(request.headers),
    })
    if (!verified) return mobileJson({ error: "Invalid email or password" }, 401)
    if (verified.role === "SUPER_ADMIN") return mobileJson({ error: "Platform operators must use the web workspace" }, 403)

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: verified.id },
      select: { id: true, name: true, email: true, role: true, schoolId: true, sessionVersion: true, mustChangePassword: true, school: { select: { id: true, name: true, logoUrl: true } } },
    })
    return mobileJson({
      token: issueMobileToken(user),
      user: { id: user.id, name: user.name, email: user.email, role: user.role, mustChangePassword: user.mustChangePassword, school: user.school },
    })
  } catch (error) {
    if (error instanceof CredentialsSignin) {
      const code = (error as CredentialsSignin & { code: string }).code
      const known = signInErrors[code]
      if (known) return mobileJson({ error: known.error, code }, known.status)
    }
    console.error("Mobile auth error:", error)
    return mobileJson({ error: "Unable to process login request" }, 500)
  }
}
