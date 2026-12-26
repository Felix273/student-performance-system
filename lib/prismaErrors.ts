function hasCode(error: unknown, code: string) {
  return typeof error === "object" && error !== null && "code" in error && error.code === code
}

export const isUniqueViolation = (error: unknown) => hasCode(error, "P2002")
export const isForeignKeyViolation = (error: unknown) => hasCode(error, "P2003")
