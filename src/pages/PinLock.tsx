// The PIN screen, shown in front of the app on a device already signed in.
//
// It is not a sign-in: the session is already there, and this stands in front
// of it so that coming back to the app on your own phone is four digits
// instead of a password typed on a roof. Getting it wrong five times throws
// the PIN away and sends you to the password, because with no backend here
// that is the only thing stopping a number this short being guessed at.

import { useState, useRef, useEffect } from 'react'
import { useAuth } from '@/lib/auth'
import { tryPin, loadPin, attemptsLeft, PIN_MAX } from '@/lib/pin'
import { Delete } from 'lucide-react'

export default function PinLock({ onUnlock }: { onUnlock: () => void }) {
  const { user, signOut } = useAuth()
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [left, setLeft] = useState(() => attemptsLeft(loadPin(user?.id ?? '')))
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => { field.current?.focus() }, [])

  async function submit(value: string) {
    if (busy || !user?.id) return
    setBusy(true); setError('')
    const res = await tryPin(user.id, value)
    setBusy(false)
    if (res.ok) { onUnlock(); return }
    setPin('')
    setError(res.message)
    setLeft(res.left)
    // The PIN is gone; there is nothing left on this screen to do.
    if (res.cleared) onUnlock()
  }

  // Appended through the updater, not from `pin` in this closure: tapping a
  // keypad faster than React re-renders made every tap in that tick see the
  // same empty value, so three digits typed quickly arrived as one.
  const type = (d: string) => {
    if (busy) return
    setPin(p => (p + d).slice(0, PIN_MAX))
    setError('')
  }

  const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9']

  return (
    <div className="min-h-screen bg-[#f5f4f0] flex items-center justify-center p-4">
      <div className="w-full max-w-[300px]">
        <div className="mb-6 text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-blue-600 mb-4">
            <span className="text-2xl">🎨</span>
          </div>
          <h1 className="text-xl font-bold text-gray-900">Enter your PIN</h1>
          {user?.email && <p className="text-gray-500 text-xs mt-1">{user.email}</p>}
        </div>

        {/* The dots, and a real input behind them so a hardware keyboard and
            a password manager both still work. */}
        <form onSubmit={e => { e.preventDefault(); submit(pin) }}>
          <input ref={field} type="password" inputMode="numeric" autoComplete="off"
            value={pin} maxLength={PIN_MAX}
            onChange={e => { setPin(e.target.value.replace(/\D/g, '').slice(0, PIN_MAX)); setError('') }}
            className="sr-only" aria-label="PIN" />
          <div onClick={() => field.current?.focus()}
            className="flex justify-center gap-3 mb-5 cursor-text" aria-hidden>
            {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
              <span key={i}
                className={`w-3 h-3 rounded-full transition-colors ${
                  i < pin.length ? 'bg-blue-600' : 'bg-gray-300'}`} />
            ))}
          </div>

          {error && (
            <p className="text-red-700 text-xs bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3 text-center">
              {error}
            </p>
          )}
          {!error && left < 3 && (
            <p className="text-amber-700 text-xs text-center mb-3">
              {left} {left === 1 ? 'try' : 'tries'} left before the PIN is removed.
            </p>
          )}

          {/* A keypad, because this is used one-handed on a phone. */}
          <div className="grid grid-cols-3 gap-2">
            {KEYS.map(d => (
              <button key={d} type="button" onClick={() => type(d)} disabled={busy}
                className="py-3.5 text-lg font-semibold bg-white border border-gray-200 rounded-xl active:bg-gray-100 disabled:opacity-50">
                {d}
              </button>
            ))}
            <button type="button" onClick={() => { setPin(''); setError('') }} disabled={busy}
              className="py-3.5 text-xs text-gray-500 rounded-xl active:bg-gray-100 disabled:opacity-50">
              Clear
            </button>
            <button type="button" onClick={() => type('0')} disabled={busy}
              className="py-3.5 text-lg font-semibold bg-white border border-gray-200 rounded-xl active:bg-gray-100 disabled:opacity-50">
              0
            </button>
            <button type="button" onClick={() => { setPin(p => p.slice(0, -1)); setError('') }} disabled={busy}
              className="py-3.5 flex items-center justify-center text-gray-500 rounded-xl active:bg-gray-100 disabled:opacity-50">
              <Delete size={18} />
            </button>
          </div>

          <button type="submit" disabled={busy || pin.length < 4}
            className="w-full mt-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-semibold rounded-lg py-2.5">
            {busy ? 'Checking…' : 'Unlock'}
          </button>
        </form>

        {/* Not "forgot your PIN" — there is nothing to recover. Signing out
            and using the password is the whole answer, so it says that. */}
        <button onClick={async () => { await signOut(); onUnlock() }}
          className="w-full mt-3 text-xs text-gray-500 hover:underline py-1">
          Use my password instead
        </button>
      </div>
    </div>
  )
}
