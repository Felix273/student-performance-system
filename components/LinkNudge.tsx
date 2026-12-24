"use client"

import { useEffect, useReducer } from "react"

const NUDGE_MS = 100
const GIVE_UP_MS = 10_000

/**
 * Makes sure a clicked link opens. Occasionally (about 1 click in 20 right after a page loads) the next
 * page arrived but was not shown until something else on the screen changed. Re-rendering until the
 * address changes makes React pick it up. `useRefresh` does the same for saves.
 */
export default function LinkNudge() {
  const [, nudge] = useReducer((count: number) => count + 1, 0)

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined
    const stop = () => clearInterval(timer)
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a") : null
      if (!link || link.origin !== location.origin || link.target || link.hasAttribute("download")) return
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const from = location.href
      const started = Date.now()
      stop()
      timer = setInterval(() => {
        nudge()
        if (location.href !== from || Date.now() - started > GIVE_UP_MS) stop()
      }, NUDGE_MS)
    }
    document.addEventListener("click", onClick)
    return () => {
      stop()
      document.removeEventListener("click", onClick)
    }
  }, [])

  return null
}
