// Signing in has to open the app.
//
// After a password reset the browser is sitting on /login with a real session
// already in hand. Nothing on that route checked for one, so signing in left
// the form exactly where it was: no error, no movement, nothing to tell you
// it had worked. Closing the app and starting it again appeared to fix it,
// because a fresh load begins at / and redirects.
//
// That is the worst possible moment for it — straight after a reset is when
// somebody is least sure their new password took.
//
// Read from the source: the behaviour is a redirect inside a React component
// and there is nothing to call, but its absence is exactly what the bug was.

import { readFileSync } from 'fs'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }

const login = readFileSync('src/pages/Login.tsx', 'utf8')
const app = readFileSync('src/App.tsx', 'utf8')
const auth = readFileSync('src/lib/auth.tsx', 'utf8')

// ── /login lets a signed-in person through ──────────────────
{
  ok(/session/.test(login), 'the login screen knows whether there is a session')
  ok(/<Navigate\s+to="\/dashboard"/.test(login),
     'and sends one that exists to the app, instead of leaving the form sitting there')
  ok(/!\w*[Ll]oading\s*&&\s*session/.test(login),
     'only once the session has actually been read — redirecting while it loads '
     + 'bounces every visitor off the login screen before they can type')
}

// ── The PIN still stands in front of the app ────────────────
{
  ok(app.includes('if (!session) return <Navigate to="/login"'),
     'no session still means the login screen')
  ok(app.indexOf('if (!session)') < app.indexOf('if (locked)'),
     'and the PIN is checked after the session, never instead of it — '
     + 'a lock is not a way of signing in')
}

// ── Signing out takes the PIN with it ───────────────────────
{
  ok(/clearPin\(session\?\.user\?\.id/.test(auth),
     'signing out clears this device’s PIN, since a PIN unlocks a session that exists')

  const layout = readFileSync('src/components/Layout.tsx', 'utf8')
  ok(layout.includes('hasPin('),
     'and the sign-out button knows whether there is one to lose')
  ok(/confirm\([^)]*PIN/s.test(layout),
     'so it can say so first — otherwise the app simply stops asking for a PIN '
     + 'and nothing explains why')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
