/**
 * Everything the app needs to know about running on Cloudflare Workers.
 * On Vercel, plain Node and in tests, `cloudflareContext()` is null and nothing here has any effect.
 */
type CloudflareContext = {
  env: {
    HYPERDRIVE?: { connectionString: string }
    CF_VERSION_METADATA?: { id: string; tag?: string }
  }
  ctx: object
}

const isWorker = typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers"

/** The current request's bindings. OpenNext keeps them behind this symbol; its own helper pulls build tools into the bundle. */
export function cloudflareContext(): CloudflareContext | null {
  if (!isWorker) return null
  return (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] as CloudflareContext | undefined ?? null
}

export function runsOnCloudflare() {
  return isWorker
}
