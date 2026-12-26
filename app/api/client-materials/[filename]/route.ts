import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/lib/auth-config"
import { requireRole } from "@/lib/authorization"
import overview from "@/docs/client-materials/StudentOS_School_Overview_and_Directives.pdf"
import walkthrough from "@/docs/client-materials/StudentOS_School_Workflow_Walkthrough.pdf"

// Each import is a base64 data URL; see the webpack rule in next.config.mjs.
const DOCUMENTS = new Map([
  ["StudentOS_School_Overview_and_Directives.pdf", overview],
  ["StudentOS_School_Workflow_Walkthrough.pdf", walkthrough],
])

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ filename: string }> }
) {
  try {
    const session = await auth()
    const access = requireRole(session, ["SUPER_ADMIN"])
    if (!access.ok) return access.response

    const { filename } = await params
    const decodedFilename = decodeURIComponent(filename)

    const document = DOCUMENTS.get(decodedFilename)
    if (!document) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 })
    }

    const file = Buffer.from(document.slice(document.indexOf(",") + 1), "base64")

    return new NextResponse(new Uint8Array(file), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${decodedFilename}"`,
        "Cache-Control": "private, no-store",
      },
    })
  } catch (error) {
    console.error("Client material retrieval error:", error)
    return NextResponse.json({ error: "Unable to retrieve document" }, { status: 500 })
  }
}
