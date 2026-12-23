import { after } from "next/server"

/**
 * Runs work after the response is sent while keeping a serverless instance alive for it.
 * A bare un-awaited promise can be frozen or dropped as soon as the response goes out.
 */
export function runAfterResponse(label: string, task: () => Promise<unknown>) {
  const guarded = async () => {
    try {
      await task()
    } catch (error) {
      console.error(`${label} failed:`, error)
    }
  }
  try {
    after(guarded)
  } catch {
    // Outside a Next.js request (scripts, tests) there is no response to wait for.
    void guarded()
  }
}
