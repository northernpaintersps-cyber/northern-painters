// Getting back in, when the password is gone.
//
// This exists because of an afternoon spent locked out of the business's own
// records. There was no "forgot password" anywhere in the app, no sign-in
// link, and nowhere for a recovery email to land — so the only way back in
// was the Supabase dashboard, a SQL console and an hour. Standing on a site
// with a client waiting, that is not a recovery procedure.
//
// What is here is the part worth testing: deciding whether a password is
// acceptable, and turning Supabase's error strings into something that tells
// you what to do next. The screens are thin wrappers over those two.

/** The shortest password Supabase itself will accept. */
export const MIN_PASSWORD = 8

export interface PasswordVerdict {
  ok: boolean
  /** Shown under the field. Empty when there is nothing to say yet. */
  message: string
}

/**
 * Is this password usable?
 *
 * Deliberately only two rules: long enough, and typed the same twice. No
 * symbol or digit requirements — they push people towards one memorable bad
 * password reused everywhere, and this account already has a second factor in
 * practice, which is that losing it means losing access to a business's books
 * and therefore getting looked after.
 *
 * The confirmation check is the one that earns its place. A password typed
 * once and mistyped locks you out of the thing you were in the middle of
 * fixing.
 */
export function checkPassword(password: string, confirm?: string): PasswordVerdict {
  const p = String(password ?? '')
  if (!p) return { ok: false, message: '' }
  if (p.length < MIN_PASSWORD)
    return { ok: false, message: `At least ${MIN_PASSWORD} characters — ${MIN_PASSWORD - p.length} to go.` }
  if (confirm !== undefined) {
    if (!confirm) return { ok: false, message: '' }
    if (p !== confirm) return { ok: false, message: 'The two do not match.' }
  }
  return { ok: true, message: 'Looks good.' }
}

/**
 * What Supabase said, in words that say what to do.
 *
 * Every message here was met while locked out, which is the only reason they
 * are worth special-casing: each one looks like a dead end and each one has a
 * next step that is not obvious from the raw text.
 */
export function authMessage(raw: unknown): string {
  const m = String((raw as any)?.message ?? raw ?? '').toLowerCase()
  if (!m) return ''

  if (m.includes('invalid login credentials'))
    return 'That email and password do not match an account. If you are not sure of the password, use “Email me a sign-in link” below.'

  if (m.includes('email not confirmed'))
    return 'This account has not been confirmed yet. Use “Email me a sign-in link” — opening it confirms the account and signs you in.'

  if (m.includes('rate limit') || m.includes('too many requests') || m.includes('over_email_send_rate_limit'))
    return 'Too many emails have been sent in the last hour. Wait an hour and try again, or set a password from the Supabase dashboard — asking again now will not make it reset sooner.'

  if (m.includes('requested path is invalid') || m.includes('redirect'))
    return 'The link pointed somewhere this project does not allow. In Supabase, set Authentication → URL Configuration → Site URL to this app’s address, then send a new link.'

  if (m.includes('expired') || m.includes('invalid or has expired'))
    return 'That link has expired or has already been used. Each one works once, and only for an hour. Send yourself a fresh one.'

  if (m.includes('same password') || m.includes('should be different'))
    return 'That is the password you already have. Choose a different one.'

  if (m.includes('weak') || m.includes('password should be'))
    return `Too short — at least ${MIN_PASSWORD} characters.`

  if (m.includes('user not found'))
    return 'No account uses that email address. Check the spelling.'

  if (m.includes('failed to fetch') || m.includes('network'))
    return 'Could not reach the server. Check the connection and try again.'

  // Anything unrecognised is shown as it came: a message nobody wrote for
  // this situation is still better than a shrug.
  return String((raw as any)?.message ?? raw ?? '')
}

/** What to tell someone who has just been emailed a link. */
export function sentMessage(email: string, kind: 'link' | 'reset'): string {
  const where = email.trim() ? ` to ${email.trim()}` : ''
  return kind === 'link'
    ? `Sign-in link sent${where}. Open it on the device you want to be signed in on — it works once, and for an hour.`
    : `Reset link sent${where}. Open it and you will be asked for a new password. It works once, and for an hour.`
}

/**
 * Is this a recovery visit?
 *
 * Supabase puts the outcome in the URL fragment, and an expired link arrives
 * as an error rather than a session — in which case the app must not sit on a
 * password form waiting for a session that is never coming.
 */
export function recoveryFromUrl(hash: unknown, search: unknown = ''):
  { recovery: boolean; error: string } {
  const h = String(hash ?? '').replace(/^#/, '')
  const s = String(search ?? '').replace(/^\?/, '')
  const p = new URLSearchParams(h)
  const q = new URLSearchParams(s)

  const err = p.get('error_description') ?? q.get('error_description')
    ?? p.get('error') ?? q.get('error')
  if (err) return { recovery: true, error: authMessage(err.replace(/\+/g, ' ')) }

  const type = p.get('type') ?? q.get('type')
  return { recovery: type === 'recovery', error: '' }
}
