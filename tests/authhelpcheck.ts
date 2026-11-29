// Getting back in, when the password is gone.
//
// Every message tested here was met while locked out of this business's own
// records for an afternoon: no forgot-password anywhere in the app, auth
// emails pointing at a dead localhost address, and the built-in mail sender
// rate-limited after a few attempts. Each error looked like a dead end and
// each had a next step that the raw text did not mention. That is what these
// assertions are protecting — not the wording, but the fact that every one
// of them says what to do next.

import {
  checkPassword, authMessage, sentMessage, recoveryFromUrl, MIN_PASSWORD,
} from '@/lib/authHelp'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
/** The point of every message: it tells you where to go or what to do. */
const actionable = (s: string) => /wait|use|set|send|check|choose|open|enter/i.test(s)

// ── Passwords ───────────────────────────────────────────────
ok(checkPassword('').message === '', 'nothing typed yet says nothing — no nagging before the first keystroke')
ok(!checkPassword('short').ok, 'too short is refused')
ok(checkPassword('short').message.includes('3 to go'),
   'and counts down, rather than restating the rule')
ok(checkPassword('longenough').ok, `${MIN_PASSWORD} characters is enough`)

ok(!checkPassword('longenough', '').ok, 'the confirmation is required when asked for')
ok(checkPassword('longenough', '').message === '', 'but says nothing until something is typed in it')
ok(!checkPassword('longenough', 'longenouch').ok, 'a mistyped confirmation is caught')
ok(checkPassword('longenough', 'longenouch').message === 'The two do not match.', 'and says so plainly')
ok(checkPassword('longenough', 'longenough').ok, 'two that match are accepted')

// The confirmation is the rule that earns its place: a password typed once
// and mistyped locks you out of the thing you were fixing.
ok(checkPassword('correct horse battery staple', 'correct horse battery staple').ok,
   'a long passphrase is fine — no symbol rules pushing people to one bad reused password')

// ── Messages that were actually met ─────────────────────────
{
  const m = authMessage({ message: 'Invalid login credentials' })
  ok(m.includes('sign-in link'), 'a wrong password points at the way in that does not need one')
  ok(actionable(m), 'and says what to do')
}
{
  const m = authMessage({ message: 'Email not confirmed' })
  ok(m.includes('sign-in link'), 'an unconfirmed account is told the link also confirms it')
}
{
  // Met after a handful of attempts. The raw text invites you to keep trying.
  const m = authMessage({ message: 'email rate limit exceeded' })
  ok(m.includes('hour'), 'the rate limit says how long')
  ok(/will not make it reset sooner|not make it reset/.test(m),
     'and says that asking again does not help, because the instinct is to retry')
  ok(m.includes('Supabase'), 'with the way round it')
}
{
  // This one arrives as a bare JSON body with no context whatsoever.
  const m = authMessage({ message: 'requested path is invalid' })
  ok(m.includes('Site URL'), 'an unlisted redirect names the setting to change')
  ok(m.includes('URL Configuration'), 'and where to find it')
}
{
  const m = authMessage({ message: 'Email link is invalid or has expired' })
  ok(m.includes('once'), 'an expired link explains that each works once')
  ok(m.includes('fresh'), 'and what to do instead')
}
ok(authMessage({ message: 'New password should be different from the old password' })
   .includes('already have'), 'reusing the old password is explained, not restated')
ok(authMessage({ message: 'User not found' }).includes('spelling'),
   'an unknown address suggests the likely cause')
ok(authMessage({ message: 'Failed to fetch' }).includes('connection'),
   'a network failure is not reported as an auth failure')

// Plain strings, not just error objects — the URL carries bare text.
ok(authMessage('email rate limit exceeded').includes('hour'), 'a bare string works too')

// Anything unrecognised is passed through rather than swallowed: a message
// nobody wrote for this situation still beats a shrug.
ok(authMessage({ message: 'Teapot refused' }) === 'Teapot refused', 'unknown errors are shown as they came')
ok(authMessage('') === '', 'and nothing produces nothing')
ok(authMessage(null) === '', 'as does null')
ok(authMessage(undefined) === '', 'and undefined')

// ── What someone is told after a link is sent ───────────────
{
  const m = sentMessage('a@b.com', 'link')
  ok(m.includes('a@b.com'), 'the address is repeated back, so a typo is visible')
  ok(m.includes('device'), 'and it says to open it on the right device')
  ok(m.includes('hour'), 'with how long it lasts')
  ok(sentMessage('a@b.com', 'reset').includes('new password'),
     'a reset says what will be asked for')
  ok(sentMessage('', 'link').length > 0, 'and it still reads if the address is blank')
}

// ── Recognising a recovery visit ────────────────────────────
ok(recoveryFromUrl('#type=recovery&access_token=x').recovery === true,
   'a recovery fragment is recognised')
ok(recoveryFromUrl('?type=recovery').recovery === true, 'in the query string as well')
ok(recoveryFromUrl('#type=magiclink').recovery === false, 'a magic link is not a recovery')
ok(recoveryFromUrl('').recovery === false, 'an ordinary visit is not')
ok(recoveryFromUrl(null).recovery === false, 'nor is nothing at all')

{
  // The case that matters most: an expired link produces an ERROR, not a
  // session. The screen must say so rather than wait for a session that is
  // never coming.
  const r = recoveryFromUrl('#error=access_denied&error_description=Email+link+is+invalid+or+has+expired')
  ok(r.recovery === true, 'a failed recovery still lands on the recovery screen')
  ok(r.error.includes('expired'), 'carrying the reason')
  ok(actionable(r.error), 'and what to do about it')
}
{
  const r = recoveryFromUrl('#error=server_error&error_description=something+odd')
  ok(r.recovery === true && r.error.length > 0, 'any error is surfaced, not only the known ones')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
