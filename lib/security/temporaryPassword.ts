const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ"
const LOWER = "abcdefghjkmnpqrstuvwxyz"
const DIGITS = "23456789"
const SYMBOLS = "#$@!"

/** Unbiased random index from the platform's cryptographic generator. */
function randomIndex(size: number) {
  const limit = Math.floor(0x100000000 / size) * size
  const buffer = new Uint32Array(1)
  do globalThis.crypto.getRandomValues(buffer)
  while (buffer[0] >= limit)
  return buffer[0] % size
}

const pick = (alphabet: string) => alphabet[randomIndex(alphabet.length)]

/** A readable temporary password that always satisfies the password policy. */
export function generateTemporaryPassword(length = 14) {
  const characters = [pick(UPPER), pick(LOWER), pick(DIGITS), pick(SYMBOLS)]
  while (characters.length < length) characters.push(pick(UPPER + LOWER + DIGITS + SYMBOLS))
  for (let i = characters.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1)
    ;[characters[i], characters[j]] = [characters[j], characters[i]]
  }
  return characters.join("")
}
