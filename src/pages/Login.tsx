import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '@/lib/auth'
import { authMessage, sentMessage } from '@/lib/authHelp'

export default function Login() {
  const { signIn, sendMagicLink, sendReset, session, loading: authLoading } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [sent, setSent] = useState('')
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState<'link' | 'reset' | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(''); setSent('')
    setLoading(true)
    const { error } = await signIn(email, password)
    setLoading(false)
    // authMessage turns "Invalid login credentials" into something that says
    // what to do next, which is the whole difference when you are locked out.
    if (error) setError(authMessage(error))
  }

  /**
   * Email a way back in.
   *
   * Both buttons need an address and nothing else, so they work when the
   * password is the thing that is gone. Supabase answers the same way whether
   * or not the address has an account, and that is left alone: saying "no
   * account uses that email" to anybody who asks turns a login page into a
   * way of discovering who has one.
   */
  const emailMeA = async (kind: 'link' | 'reset') => {
    if (!email.trim()) { setError('Enter your email address first.'); return }
    setError(''); setSent('')
    setSending(kind)
    const { error } = kind === 'link' ? await sendMagicLink(email) : await sendReset(email)
    setSending(null)
    if (error) setError(authMessage(error))
    else setSent(sentMessage(email, kind))
  }

  // Signing in leaves the browser on /login, which has no session check of
  // its own, so the form sat there having worked — and the app appeared to
  // open only when it was closed and started again, because a fresh load
  // begins at / and redirects. It matters most straight after a password
  // reset, which is exactly when somebody is least sure it worked.
  if (!authLoading && session) return <Navigate to="/dashboard" replace />

  return (
    <div className="min-h-screen bg-[#f5f4f0] flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-blue-600 mb-4">
            <span className="text-2xl">🎨</span>
          </div>
          <h1 className="text-2xl font-bold text-gray-900">Northern Painters</h1>
          <p className="text-gray-500 text-sm mt-1">Business Management</p>
        </div>

        <form onSubmit={handleSubmit} className="bg-white rounded-2xl p-6 space-y-4 border border-gray-200">
          <div>
            <label className="block text-sm font-medium text-gray-600 mb-1.5">Email</label>
            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 text-gray-900 placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              placeholder="you@example.com"
              required
              autoComplete="email"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-600 mb-1.5">Password</label>
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 text-gray-900 placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              placeholder="••••••••"
              required
              autoComplete="current-password"
            />
          </div>
          {error && (
            <p className="text-red-700 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
          )}
          {sent && (
            <p className="text-green-800 text-sm bg-green-50 border border-green-200 rounded-lg px-3 py-2">{sent}</p>
          )}
          <button
            type="submit"
            disabled={loading}
            className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-gray-900 font-semibold rounded-lg py-2.5 transition-colors"
          >
            {loading ? 'Signing in…' : 'Sign in'}
          </button>

          {/* The way back in when the password is gone. Both need only the
              email address, which is the point: everything else about this
              account lives behind the password. */}
          <div className="pt-1 border-t border-gray-100 flex flex-col gap-1.5">
            <button type="button" onClick={() => emailMeA('link')} disabled={!!sending || loading}
              className="text-sm text-blue-700 hover:underline disabled:opacity-50 text-center">
              {sending === 'link' ? 'Sending…' : 'Email me a sign-in link'}
            </button>
            <button type="button" onClick={() => emailMeA('reset')} disabled={!!sending || loading}
              className="text-xs text-gray-500 hover:underline disabled:opacity-50 text-center">
              {sending === 'reset' ? 'Sending…' : 'Forgot your password?'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
