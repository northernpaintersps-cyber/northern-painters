// A PIN to get back into the app on a device you have already signed in on.
//
// WHAT THIS IS, AND WHAT IT IS NOT
//
// It is not a password and it cannot be. There is no backend here: the app
// talks to Supabase straight from the browser, so nothing can rate-limit a
// four-digit number and nothing can check it but this device. A PIN accepted
// as a credential would be ten thousand guesses away from a business's books.
//
// So the PIN does not sign you in. You sign in properly once — password or
// emailed link — and the Supabase session that creates is what keeps you
// signed in. The PIN stands in front of the app afterwards, so coming back to
// it on your own phone is four digits instead of a password you then have to
// remember on a roof.
//
// Which means being straight about the limit: the session token sits in this
// browser's storage either way, and somebody who has the unlocked phone and
// knows where to look can read it whether or not a PIN is set. This stops the
// person who picks the phone up off the dash. It is a lock on the screen, not
// encryption of the data, and the Settings page says so in those words.
//
// What it IS worth doing properly: never storing the PIN itself. People reuse
// the same four digits on their banking app, so a PIN read out of a browser's
// storage is worth more elsewhere than it is here. It is stored as a PBKDF2
// hash with a random salt, which is cheap to check once and slow to attack in
// bulk, and it never goes near Supabase or a backup.

const ITERATIONS = 250_000
const KEY_BITS = 256

export const PIN_MIN = 4
export const PIN_MAX = 8

/**
 * Wrong tries before the PIN is thrown away and a full sign-in is needed.
 *
 * This is the only real defence available. With no server to slow anybody
 * down, a PIN that could be guessed at forever would be worth less than no
 * PIN at all — it would just be a smaller password. Five is enough for a cold
 * morning and far too few to work through ten thousand.
 */
export const MAX_ATTEMPTS = 5

export interface PinRecord {
  /** Hex PBKDF2 output. The PIN itself is never stored. */
  hash: string
  salt: string
  iterations: number
  /** Failed attempts since the last success. */
  failed: number
  createdAt: string
}

export interface PinVerdict { ok: boolean; message: string }

/** Is this an acceptable PIN? */
export function checkPin(pin: string, confirm?: string): PinVerdict {
  const p = String(pin ?? '')
  if (!p) return { ok: false, message: '' }
  if (!/^\d*$/.test(p)) return { ok: false, message: 'Digits only.' }
  if (p.length < PIN_MIN)
    return { ok: false, message: `At least ${PIN_MIN} digits — ${PIN_MIN - p.length} to go.` }
  if (p.length > PIN_MAX) return { ok: false, message: `At most ${PIN_MAX} digits.` }
  // Refused outright rather than warned about. A PIN is short enough that the
  // obvious ones are a real share of what gets tried first, and "are you
  // sure?" on 1234 is a question with one answer.
  if (/^(\d)\1*$/.test(p)) return { ok: false, message: 'All the same digit — pick another.' }
  if (isRun(p)) return { ok: false, message: 'That is a straight run of digits — pick another.' }
  if (confirm !== undefined) {
    if (!confirm) return { ok: false, message: '' }
    if (p !== confirm) return { ok: false, message: 'The two do not match.' }
  }
  return { ok: true, message: 'Looks good.' }
}

/** 1234, 4321, 9876 — counting up or down the whole way. */
function isRun(p: string): boolean {
  if (p.length < 3) return false
  const step = Number(p[1]) - Number(p[0])
  if (step !== 1 && step !== -1) return false
  for (let i = 2; i < p.length; i++) {
    if (Number(p[i]) - Number(p[i - 1]) !== step) return false
  }
  return true
}

const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')

const subtle = () => globalThis.crypto?.subtle

export async function hashPin(pin: string, salt: string, iterations = ITERATIONS): Promise<string> {
  const s = subtle()
  if (!s) throw new Error('This browser cannot store a PIN securely.')
  const enc = new TextEncoder()
  const key = await s.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits'])
  const bits = await s.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations, hash: 'SHA-256' }, key, KEY_BITS)
  return hex(bits)
}

/** A fresh record for a new PIN. */
export async function makePin(pin: string): Promise<PinRecord> {
  const salt = hex(globalThis.crypto.getRandomValues(new Uint8Array(16)).buffer)
  return {
    hash: await hashPin(pin, salt),
    salt,
    iterations: ITERATIONS,
    failed: 0,
    createdAt: new Date().toISOString(),
  }
}

/**
 * Does this PIN match?
 *
 * Compared in constant time out of habit rather than need — the comparison
 * happens on the attacker's own machine here, so it protects nothing. It
 * costs one line and stops this being the example somebody copies.
 */
export async function verifyPin(pin: string, rec: PinRecord | null): Promise<boolean> {
  if (!rec?.hash || !rec.salt) return false
  const got = await hashPin(pin, rec.salt, rec.iterations || ITERATIONS)
  return timingSafeEqual(got, rec.hash)
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// ── Where it lives ──────────────────────────────────────────
// Per user id, so signing in as somebody else on a shared tablet does not
// hand them the previous account's unlock. Never in Supabase: a PIN that
// synced would follow the account onto a device its owner never unlocked.

const KEY = (userId: string) => `np_pin:${userId}`
const UNLOCKED = (userId: string) => `np_pin_open:${userId}`

export function loadPin(userId: string): PinRecord | null {
  if (!userId) return null
  try {
    const raw = localStorage.getItem(KEY(userId))
    if (!raw) return null
    const v = JSON.parse(raw)
    return v?.hash && v?.salt ? { failed: 0, iterations: ITERATIONS, createdAt: '', ...v } : null
  } catch { return null }
}

export function savePin(userId: string, rec: PinRecord): void {
  if (!userId) return
  try { localStorage.setItem(KEY(userId), JSON.stringify(rec)) } catch { /* private window */ }
}

export function clearPin(userId: string): void {
  if (!userId) return
  try {
    localStorage.removeItem(KEY(userId))
    sessionStorage.removeItem(UNLOCKED(userId))
  } catch { /* nothing to clear */ }
}

/**
 * Whether this tab has already been unlocked.
 *
 * In sessionStorage, so it survives a reload — a dropped connection on site
 * should not ask for the PIN again — and is gone when the app is closed,
 * which is when you want the lock back.
 */
export function isUnlocked(userId: string): boolean {
  if (!userId) return false
  try { return sessionStorage.getItem(UNLOCKED(userId)) === '1' } catch { return false }
}

export function markUnlocked(userId: string): void {
  try { sessionStorage.setItem(UNLOCKED(userId), '1') } catch { /* private window */ }
}

export function lockNow(userId: string): void {
  try { sessionStorage.removeItem(UNLOCKED(userId)) } catch { /* already locked */ }
}

/** Is a PIN set on this device for this account? */
export const hasPin = (userId: string): boolean => !!userId && !!loadPin(userId)

/** Should the PIN screen be shown to this signed-in user? */
export const shouldLock = (userId: string): boolean =>
  !!userId && !!loadPin(userId) && !isUnlocked(userId)

export const attemptsLeft = (rec: PinRecord | null): number =>
  Math.max(0, MAX_ATTEMPTS - (rec?.failed ?? 0))

/**
 * The outcome of one attempt.
 *
 * On the last wrong try the PIN is deleted rather than locked for a while:
 * there is no clock here anybody could not reset, so a timed lockout would be
 * theatre. Deleting it means the way back in is the password, which is the
 * thing that actually checks who you are.
 */
export async function tryPin(userId: string, pin: string): Promise<
  { ok: true } | { ok: false; left: number; cleared: boolean; message: string }
> {
  const rec = loadPin(userId)
  if (!rec) return { ok: false, left: 0, cleared: true, message: 'No PIN is set on this device.' }

  if (await verifyPin(pin, rec)) {
    if (rec.failed) savePin(userId, { ...rec, failed: 0 })
    markUnlocked(userId)
    return { ok: true }
  }

  const failed = (rec.failed ?? 0) + 1
  const left = Math.max(0, MAX_ATTEMPTS - failed)
  if (left <= 0) {
    clearPin(userId)
    return {
      ok: false, left: 0, cleared: true,
      message: `${MAX_ATTEMPTS} wrong tries. The PIN has been removed — sign in with your `
        + 'password or an emailed link, and you can set a new one.',
    }
  }
  savePin(userId, { ...rec, failed })
  return {
    ok: false, left, cleared: false,
    message: `Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left before it is removed.`,
  }
}
