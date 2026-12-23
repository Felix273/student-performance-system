type Cell = string | number | null | undefined

/** Quotes every cell, and defuses text a spreadsheet would otherwise run as a formula. */
export function toCsv(rows: Cell[][]) {
  return rows
    .map((row) => row.map((cell) => {
      const text = String(cell ?? "")
      const safe = typeof cell === "string" && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
      return `"${safe.replaceAll('"', '""')}"`
    }).join(","))
    .join("\r\n")
}

export function downloadCsv(filename: string, rows: Cell[][]) {
  // The byte order mark makes Excel read names with accents correctly.
  const url = URL.createObjectURL(new Blob(["\uFEFF", toCsv(rows)], { type: "text/csv;charset=utf-8" }))
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}
