// Setting, changing and removing the unlock PIN.
//
// The copy here is as much of the feature as the code is. A PIN looks like a
// security control and this one is not quite that, so the panel says what it
// does and what it does not rather than letting the padlock imply something
// the app cannot deliver.

import { useState } from 'react'
import { useAuth } from '@/lib/auth'
import {
  checkPin, makePin, savePin, clearPin, loadPin, markUnlocked, verifyPin,
  PIN_MIN, PIN_MAX, MAX_ATTEMPTS,
} from '@/lib/pin'
import { Lock, Check } from 'lucide-react'

const FIELD = 'w-32 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-gray-900 tracking-[0.3em] text-center focus:outline-none focus:ring-2 focus:ring-blue-500'

export default function PinSettings() {
  const { user } = useAuth()
  const uid = user?.id ?? ''
  const [has, setHas] = useState(() => !!loadPin(uid))
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [pin, setPin] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [busy, setBusy] = useState(false)

  const verdict = checkPin(pin, confirm)
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, PIN_MAX)

  const reset = () => { setCurrent(''); setPin(''); setConfirm(''); setError('') }

  async function save() {
    if (!verdict.ok || !uid) return
    setBusy(true); setError('')
    try {
      // Changing one asks for the old one. Not much of a gate — anybody at
      // this screen is already inside the app — but it stops a PIN being
      // changed out from under its owner by somebody handed the unlocked
      // phone for a moment.
      if (has && !(await verifyPin(current, loadPin(uid)))) {
        setError('That is not your current PIN.')
        return
      }
      savePin(uid, await makePin(pin))
      // Set from inside the app, so this device is already past the lock.
      markUnlocked(uid)
      setHas(true); setOpen(false); reset()
      setDone('PIN saved. It will be asked for next time the app is opened.')
      setTimeout(() => setDone(''), 4000)
    } catch (e: any) {
      setError(e?.message ?? 'Could not save the PIN.')
    } finally { setBusy(false) }
  }

  function remove() {
    if (!confirmBox('Remove the PIN from this device? Signing in will need your password or an emailed link.')) return
    clearPin(uid)
    setHas(false); setOpen(false); reset()
    setDone('PIN removed from this device.')
    setTimeout(() => setDone(''), 4000)
  }

  return (
    <section className="bg-white rounded-xl border border-gray-200 p-6 space-y-3">
      <div className="flex items-center gap-2">
        <Lock size={16} className="text-gray-500" />
        <h2 className="text-base font-semibold text-gray-900">Unlock PIN</h2>
        {has && (
          <span className="text-[11px] font-semibold text-[#0a7c4e] bg-[#dcfce7] rounded px-1.5 py-0.5">
            set on this device
          </span>
        )}
      </div>

      <p className="text-sm text-gray-600">
        A {PIN_MIN}–{PIN_MAX} digit PIN to get back into the app on this device, instead of typing
        your password every time. You still sign in properly once — the PIN stands in front of
        that afterwards.
      </p>

      {/* Said plainly, because a padlock icon promises more than this can do. */}
      <div className="text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 space-y-1">
        <p><strong className="text-gray-700">What it does:</strong> stops someone picking up your
          phone and reading the books. It is a lock on the screen.</p>
        <p><strong className="text-gray-700">What it does not:</strong> encrypt anything. Someone
          who has your unlocked phone and knows their way around a browser can get at the data
          whether or not a PIN is set. For that, use your phone's own screen lock.</p>
        <p><strong className="text-gray-700">It lives only here.</strong> The PIN is stored on this
          device, never in your account and never in a backup, so it does not follow you onto a
          device you have not unlocked. Set one on each device you use.</p>
        <p>{MAX_ATTEMPTS} wrong tries removes it, and you sign in with your password instead —
          there is no server here to slow anyone down, so that is what stops a four-digit number
          being guessed at.</p>
      </div>

      {done && (
        <p className="text-green-800 text-sm bg-green-50 border border-green-200 rounded-lg px-3 py-2 flex items-center gap-1.5">
          <Check size={14} /> {done}
        </p>
      )}

      {!open ? (
        <div className="flex gap-2 flex-wrap">
          <button onClick={() => { reset(); setOpen(true) }}
            className="px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-lg">
            {has ? 'Change PIN' : 'Set a PIN'}
          </button>
          {has && (
            <button onClick={remove}
              className="px-3 py-2 border border-gray-200 text-gray-600 text-sm rounded-lg hover:bg-gray-50">
              Remove PIN
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3 border-t border-gray-100 pt-3">
          {has && (
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Current PIN</label>
              <input type="password" inputMode="numeric" autoComplete="off" value={current}
                onChange={e => { setCurrent(digits(e.target.value)); setError('') }}
                className={FIELD} />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">
              {has ? 'New PIN' : 'PIN'}
            </label>
            <input type="password" inputMode="numeric" autoComplete="off" value={pin}
              onChange={e => { setPin(digits(e.target.value)); setError('') }}
              className={FIELD} autoFocus />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Again</label>
            <input type="password" inputMode="numeric" autoComplete="off" value={confirm}
              onChange={e => { setConfirm(digits(e.target.value)); setError('') }}
              className={FIELD} />
          </div>

          {verdict.message && (
            <p className={`text-xs ${verdict.ok ? 'text-green-700' : 'text-gray-500'}`}>{verdict.message}</p>
          )}
          {error && (
            <p className="text-red-700 text-xs bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
          )}

          <div className="flex gap-2">
            <button onClick={save} disabled={!verdict.ok || busy || (has && current.length < PIN_MIN)}
              className="px-3 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-sm font-semibold rounded-lg">
              {busy ? 'Saving…' : has ? 'Change it' : 'Set it'}
            </button>
            <button onClick={() => { setOpen(false); reset() }}
              className="px-3 py-2 border border-gray-200 text-gray-600 text-sm rounded-lg hover:bg-gray-50">
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

/** window.confirm, wrapped so the component stays testable. */
function confirmBox(msg: string): boolean {
  return typeof window === 'undefined' ? true : window.confirm(msg)
}
