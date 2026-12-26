import { defineCloudflareConfig } from "@opennextjs/cloudflare"
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache"

// Every page with school data is rendered per request, so nothing is revalidated and no cache storage is needed.
export default defineCloudflareConfig({ incrementalCache: staticAssetsIncrementalCache })
