import { pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const pbkdf2Async = promisify(pbkdf2)
const ITERATIONS = 600_000
const KEY_LENGTH = 32

// PBKDF2 uses a fresh random salt for each account and is built into Node.js.
export async function hashPassword(password) {
  const salt = randomBytes(16)
  const hash = await pbkdf2Async(password, salt, ITERATIONS, KEY_LENGTH, 'sha256')
  return { salt: salt.toString('hex'), hash: hash.toString('hex') }
}

export async function verifyPassword(password, saltHex, expectedHashHex) {
  const salt = Buffer.from(saltHex, 'hex')
  const expectedHash = Buffer.from(expectedHashHex, 'hex')
  if (salt.length !== 16 || expectedHash.length !== KEY_LENGTH) return false
  const actualHash = await pbkdf2Async(password, salt, ITERATIONS, KEY_LENGTH, 'sha256')
  return timingSafeEqual(actualHash, expectedHash)
}

export const passwordHashSettings = Object.freeze({ iterations: ITERATIONS, keyLength: KEY_LENGTH, digest: 'sha256' })
