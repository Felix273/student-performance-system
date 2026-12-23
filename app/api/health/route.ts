import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"

export const dynamic = "force-dynamic"

/** For uptime monitors. Touches a recently added column so a missed migration is reported, not just a dead database. */
export async function GET() {
  try {
    await prisma.user.findFirst({ select: { phone: true } })
    return NextResponse.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    console.error("Health check failed:", error)
    return NextResponse.json({ status: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } })
  }
}
