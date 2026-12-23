/** Schools type grades as "4", "G4", "Grade 4", "PP1" or "Form 2"; show each of them once and readably. */
export function gradeLabel(grade: string) {
  const value = grade.trim()
  const number = value.match(/^(?:g\s*)?(\d{1,2})$/i)
  return number ? `Grade ${number[1]}` : value
}
