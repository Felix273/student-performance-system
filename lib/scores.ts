/** A mark as typed or uploaded, or null when it is blank or not a plain number. A blank must never become zero. */
export function parseScore(value: unknown): number | null {
  if (typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim())) return Number(value)
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

const cell = (row: Record<string, unknown>, keys: string[]) => keys.map((key) => row[key]).find((value) => value !== undefined && value !== null && String(value).trim() !== "")

/** One row of a score sheet, accepting the column headings schools commonly use. */
export function toScoreRow(row: Record<string, unknown>) {
  return {
    admissionNo: String(cell(row, ["admissionNo", "Admission No", "admission_no"]) ?? "").trim(),
    score: parseScore(cell(row, ["score", "Score", "SCORE"])),
  }
}
