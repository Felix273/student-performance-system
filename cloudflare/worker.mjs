// Entry point on Cloudflare. A plain Worker on the free plan may use only 10 ms of processing per
// request, and signing in alone needs over 300 ms. A Durable Object has a far larger allowance on
// the same plan, so the Worker only passes requests on and the whole app runs inside one object.
import { DurableObject } from "cloudflare:workers"
import app from "../.open-next/worker.js"

export * from "../.open-next/worker.js"

export class SchoolApp extends DurableObject {
  fetch(request) {
    return app.fetch(request, this.env, this.ctx)
  }
}

const worker = {
  async fetch(request, env) {
    // The hint only counts the first time: it starts the object near the database (Neon, us-east-2).
    const forward = () => env.APP.get(env.APP.idFromName("app"), { locationHint: "enam" }).fetch(request)
    try {
      return await forward()
    } catch (error) {
      // The object restarts on every deployment. Reading again is safe; saving twice is not.
      if (request.method !== "GET" && request.method !== "HEAD") throw error
      return forward()
    }
  },
}

export default worker
