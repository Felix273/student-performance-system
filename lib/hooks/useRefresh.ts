"use client"

import { useCallback, useEffect, useReducer, useTransition } from "react"
import { useRouter } from "next/navigation"

const NUDGE_MS = 100

/**
 * Reloads the current page's server data after a change. `refreshing` is true meanwhile.
 *
 * Use this instead of a bare router.refresh(). In production builds the new data often
 * arrived (about 1 refresh in 4 when measured) without being painted until some other
 * state changed, so a save looked as if it had been lost. Re-rendering while the refresh
 * is pending makes React pick the finished result up.
 *
 * After a save that moves to another page use `navigate(href)`, not router.push() followed
 * by router.refresh(): that pair could leave the user on the submitted form. The next page
 * loads its data fresh anyway.
 */
export function useRefresh() {
  const router = useRouter()
  const [refreshing, startTransition] = useTransition()
  const [, nudge] = useReducer((count: number) => count + 1, 0)
  const refresh = useCallback(() => startTransition(() => router.refresh()), [router])
  const navigate = useCallback((href: string) => startTransition(() => router.push(href)), [router])

  useEffect(() => {
    if (!refreshing) return
    const timer = setInterval(nudge, NUDGE_MS)
    return () => clearInterval(timer)
  }, [refreshing])

  return { refresh, navigate, refreshing }
}
