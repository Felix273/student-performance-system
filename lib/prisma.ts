import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import { cloudflareContext, runsOnCloudflare } from './cloudflare'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

function createClient(connectionString: string | undefined, max?: number): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString, max }),
    log: process.env.NODE_ENV === 'development'
      ? ['query', 'error', 'warn']
      : ['error'],
  })
}

/**
 * Cloudflare only allows a database connection to be used by the Durable Object (or, without one,
 * the single request) that opened it. Both are identified by `ctx`, so each gets its own client.
 */
function clientPerContext(): PrismaClient {
  const clients = new WeakMap<object, PrismaClient>()
  const current = () => {
    const context = cloudflareContext()
    if (!context) throw new Error('The database is only available while handling a request')
    let client = clients.get(context.ctx)
    if (!client) {
      // Six connections may be opening at once; leave room for email and SMS.
      client = createClient(process.env.DATABASE_URL, 4)
      clients.set(context.ctx, client)
    }
    return client
  }
  return new Proxy({} as PrismaClient, {
    get(_target, property) {
      const client = current()
      const value = Reflect.get(client, property, client)
      return typeof value === 'function' ? value.bind(client) : value
    },
  })
}

export const prisma = globalForPrisma.prisma ?? (runsOnCloudflare() ? clientPerContext() : createClient(process.env.DATABASE_URL))

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma

// Multi-tenant helper function
export async function getSchoolByDomain(domain: string) {
  return await prisma.school.findUnique({
    where: { domain },
  })
}

// Get school context from request headers or subdomain
export function extractTenantFromRequest(hostname: string): string {
  // Extract subdomain from hostname
  // Example: school1.yourdomain.com -> school1
  const parts = hostname.split('.')
  if (parts.length > 2) {
    return parts[0]
  }
  return 'default'
}
