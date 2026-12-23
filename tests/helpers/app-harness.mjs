import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

/**
 * Loads the app's TypeScript modules directly, with the "@/" alias resolved and the
 * signed-in user controlled by the test. Everything else, database included, is real.
 */
export function loadApp() {
  process.env.TS_NODE_COMPILER_OPTIONS = JSON.stringify({ module: "CommonJS", moduleResolution: "node" })
  const require = createRequire(import.meta.url)
  const Module = require("node:module")
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
  const resolveFilename = Module._resolveFilename
  Module._resolveFilename = function (specifier, parent, isMain, options) {
    return resolveFilename.call(this, specifier.startsWith("@/") ? path.join(root, specifier.slice(2)) : specifier, parent, isMain, options)
  }
  require("ts-node/register/transpile-only")

  let session = null
  const stub = (id, exports) => { require.cache[id] = { id, filename: id, loaded: true, exports } }
  stub(path.join(root, "lib/auth-config.ts"), { auth: async () => session })
  class CredentialsSignin extends Error { code = "credentials" }
  stub(require.resolve("next-auth"), { CredentialsSignin })

  return {
    load: (file) => require(path.join(root, file)),
    signIn: (user) => { session = user ? { user } : null },
    restore: () => { Module._resolveFilename = resolveFilename },
  }
}

export function request(url, { body, token } = {}) {
  const full = new URL(url, "http://localhost")
  return { url: full.href, nextUrl: full, headers: new Headers(token ? { authorization: `Bearer ${token}` } : {}), json: async () => body }
}

export const withId = (id) => ({ params: Promise.resolve({ id }) })
