import { createContext, useContext, useEffect, useState } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { recoveryFromUrl } from './authHelp'
import { clearPin } from './pin'

interface AuthCtx {
  session: Session | null
  user: User | null
  loading: boolean
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>
  signOut: () => Promise<void>
  /** Email a one-time sign-in link, for when the password is gone. */
  sendMagicLink: (email: string) => Promise<{ error: Error | null }>
  /** Email a link that lands on the set-a-new-password screen. */
  sendReset: (email: string) => Promise<{ error: Error | null }>
  /** Set a new password for whoever is signed in. */
  updatePassword: (password: string) => Promise<{ error: Error | null }>
  /**
   * True while this visit came from a recovery link.
   *
   * A recovery link creates a real session, so without this the app would
   * open the dashboard and the person who came to set a password would never
   * be asked for one. It stays true until the password is set or the screen
   * is left, and `recoveryError` carries the reason when the link itself was
   * no good — an expired link produces no session at all, and a form waiting
   * for one that is never coming is the worst thing to show somebody locked
   * out.
   */
  recovery: boolean
  recoveryError: string
  endRecovery: () => void
}

const Ctx = createContext<AuthCtx | null>(null)

/**
 * Where auth emails come back to.
 *
 * Always this app's own origin, never a configured constant: the reason a
 * sign-in link once landed on a dead localhost page is that the address was
 * written down somewhere and went stale. The origin is whatever the person is
 * actually using, so it cannot drift from reality.
 *
 * The Supabase project still has to allow it — Authentication → URL
 * Configuration — and authHelp says so when it does not.
 */
const redirectTo = () =>
  typeof window === 'undefined' ? undefined : `${window.location.origin}/login`

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  // Read before Supabase clears the fragment: supabase-js strips the hash
  // once it has consumed the tokens, so asking later finds nothing.
  const [{ recovery: fromUrl, error: urlError }] = useState(() =>
    typeof window === 'undefined'
      ? { recovery: false, error: '' }
      : recoveryFromUrl(window.location.hash, window.location.search))
  const [recovery, setRecovery] = useState(fromUrl)
  const [recoveryError, setRecoveryError] = useState(urlError)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s)
      // Supabase fires this when a recovery link is opened. Catching the
      // event as well as reading the URL covers both the first load and a
      // link opened into an app that is already running.
      if (event === 'PASSWORD_RECOVERY') { setRecovery(true); setRecoveryError('') }
    })
    return () => subscription.unsubscribe()
  }, [])

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    return { error }
  }

  const signOut = async () => {
    // The PIN unlocks a device that is signed in, so signing out deliberately
    // ends it. Leaving it behind would mean a PIN sitting on the device for
    // an account nobody is signed into — asked for at the next sign-in and
    // belonging to nothing.
    clearPin(session?.user?.id ?? '')
    await supabase.auth.signOut()
  }

  const sendMagicLink = async (email: string) => {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      // No account is created from the login screen. A typo would otherwise
      // make a new empty account and send a link to it, which looks like
      // success and opens an app with none of your work in it.
      options: { emailRedirectTo: redirectTo(), shouldCreateUser: false },
    })
    return { error }
  }

  const sendReset = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: redirectTo(),
    })
    return { error }
  }

  const updatePassword = async (password: string) => {
    const { error } = await supabase.auth.updateUser({ password })
    return { error }
  }

  const endRecovery = () => { setRecovery(false); setRecoveryError('') }

  return (
    <Ctx.Provider value={{
      session, user: session?.user ?? null, loading,
      signIn, signOut, sendMagicLink, sendReset, updatePassword,
      recovery, recoveryError, endRecovery,
    }}>
      {children}
    </Ctx.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useAuth must be inside AuthProvider')
  return ctx
}
