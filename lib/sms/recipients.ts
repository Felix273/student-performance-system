import { prisma } from "@/lib/prisma"

/** Spread into a student select to load everything needed to choose a guardian's number. */
export const guardianContactSelect = {
  parentPhone: true,
  parents: {
    select: { parent: { select: { phone: true, isActive: true, parentNotificationPreference: { select: { smsEnabled: true } } } } },
  },
} as const

type GuardianContact = {
  parentPhone: string | null
  parents: { parent: { phone: string | null; isActive: boolean; parentNotificationPreference: { smsEnabled: boolean } | null } }[]
}

const digits = (phone: string) => phone.replace(/\D/g, "").slice(-9)

/** Reachable guardian numbers in priority order, leaving out anyone who opted out of SMS. */
export function guardianPhones(student: GuardianContact) {
  const linked = student.parents.map(({ parent }) => parent).filter((parent) => parent.phone)
  const optedOut = new Set(linked.filter((parent) => parent.parentNotificationPreference?.smsEnabled === false).map((parent) => digits(parent.phone!)))
  return [student.parentPhone, ...linked.filter((parent) => parent.isActive).map((parent) => parent.phone)]
    .filter((phone): phone is string => Boolean(phone))
    .filter((phone) => !optedOut.has(digits(phone)))
}

/** School-level switch for automatic messages. Broadcasts an administrator sends by hand are not affected. */
export async function automaticSmsEnabled(schoolId: string) {
  const preference = await prisma.schoolNotificationPreference.findUnique({ where: { schoolId }, select: { smsEnabled: true } })
  return preference?.smsEnabled !== false
}
