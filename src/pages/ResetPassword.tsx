// Where a recovery link lands.
//
// This screen is shown instead of the app whenever the visit came from a
// recovery link, even though that link creates a perfectly good session. If
// it did not, the person who clicked "set a new password" would be dropped
// on the dashboard, still not knowing their password, and would be back here
// the next time they signed out.

import { useState } from 'react'
import { useAuth } from '@/lib/auth'
import { authMessage, checkPassword, MIN_PASSWORD } from '@/lib/authHelp'

export default function ResetPassword() {
  const { user, recoveryError, updatePassword, endRecovery, signOut } = useAuth()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(false)

  const verdict = checkPassword(password, confirm)

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!verdict.ok) return
    setError(''); setSaving(true)
    const { error } = await updatePassword(password)
    setSaving(false)
    if (error) { setError(authMessage(error)); return }
    setDone(true)
  }

  const FIELD = 'w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 text-gray-900 placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent'

  return (
    <div className="min-h-screen bg-[#f5f4f0] flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-blue-600 mb-4">
            <span className="text-2xl">🎨</span>
          </div>
          <h1 className="text-2xl font-bold text-gray-900">Set a new password</h1>
          {user?.email && <p className="text-gray-500 text-sm mt-1">for {user.email}</p>}
        </div>

        <div className="bg-white rounded-2xl p-6 border border-gray-200">
          {/* An expired or reused link produces no session, so there is
              nothing to set a password on. Say so and offer the only thing
              that helps, rather than showing a form that cannot work. */}
          {recoveryError ? (
            <>
              <p className="text-red-700 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-4">
                {recoveryError}
              </p>
              <button onClick={endRecovery}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-lg py-2.5">
                Back to sign in
              </button>
            </>
          ) : done ? (
            <>
              <p className="text-green-800 text-sm bg-green-50 border border-green-200 rounded-lg px-3 py-2 mb-4">
                Password changed. You are signed in on this device.
              </p>
              <button onClick={endRecovery}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-lg py-2.5">
                Open the app
              </button>
              {/* Changing a password does not sign other devices out. Offered
                  here because the usual reason for resetting one is a worry
                  about who else has it. */}
              <button onClick={async () => { await signOut(); endRecovery() }}
                className="w-full mt-2 text-xs text-gray-500 hover:underline py-1">
                Sign out everywhere instead
              </button>
            </>
          ) : (
            <form onSubmit={save} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-600 mb-1.5">New password</label>
                <input type="password" value={password} onChange={e => setPassword(e.target.value)}
                  className={FIELD} placeholder={'•'.repeat(MIN_PASSWORD)} required
                  autoComplete="new-password" autoFocus />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-600 mb-1.5">Again</label>
                <input type="password" value={confirm} onChange={e => setConfirm(e.target.value)}
                  className={FIELD} placeholder={'•'.repeat(MIN_PASSWORD)} required
                  autoComplete="new-password" />
              </div>

              {verdict.message && (
                <p className={`text-sm ${verdict.ok ? 'text-green-700' : 'text-gray-500'}`}>
                  {verdict.message}
                </p>
              )}
              {error && (
                <p className="text-red-700 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
              )}

              <button type="submit" disabled={!verdict.ok || saving}
                className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold rounded-lg py-2.5 transition-colors">
                {saving ? 'Saving…' : 'Set password'}
              </button>
              <button type="button" onClick={endRecovery}
                className="w-full text-xs text-gray-500 hover:underline py-1">
                Skip — I remembered it
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
