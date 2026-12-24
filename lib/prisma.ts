import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import { cloudflareContext, runsOnCloudflare } from './cloudflare'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

/**
 * Workers may not use a database connection outside the request that opened it, so each request
 * gets its own client, created on first use and dropped with the request.
 */
function perRequestClient(): PrismaClient {
  const clients = new WeakMap<object, PrismaClient>()
  const current = () => {
    const context = cloudflareContext()
    if (!context) throw new Error('The database is only available while handling a request')
    let client = clients.get(context.ctx)
    if (!client) {
      const connectionString = context.env.HYPERDRIVE?.connectionString ?? process.env.DATABASE_URL
      // A Worker request may hold six connections open at once; leave room for email and SMS.
      client = new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 4 }), log: ['error'] })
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

function sharedClient(): PrismaClient {
  return new PrismaClient({
    log: process.env.NODE_ENV === 'development'
      ? ['query', 'error', 'warn']
      : ['error'],
  })
}

export const prisma = globalForPrisma.prisma ?? (runsOnCloudflare() ? perRequestClient() : sharedClient())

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
