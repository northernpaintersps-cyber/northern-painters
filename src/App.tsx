import { Routes, Route, Navigate } from 'react-router-dom'
import { useState, useEffect } from 'react'
import { useAuth } from '@/lib/auth'
import { shouldLock } from '@/lib/pin'
import Layout from '@/components/Layout'
import Login from '@/pages/Login'
import ResetPassword from '@/pages/ResetPassword'
import PinLock from '@/pages/PinLock'
import Dashboard from '@/pages/Dashboard'
import Jobs from '@/pages/Jobs'
import Invoices from '@/pages/Invoices'
import Crew from '@/pages/Crew'
import CalendarPage from '@/pages/CalendarPage'
import Enquiries from '@/pages/Enquiries'
import Todos from '@/pages/Todos'
import Reports from '@/pages/Reports'
import SettingsPage from '@/pages/SettingsPage'
import SiteVisits from '@/pages/SiteVisits'
import Receipts from '@/pages/Receipts'
import AdsSpend from '@/pages/AdsSpend'
import QuotingTool from '@/pages/QuotingTool'
import Quotes from '@/pages/Quotes'
import Materials from '@/pages/Materials'
import Assets from '@/pages/Assets'
import JobDashboard from '@/pages/JobDashboard'
import Pipeline from '@/pages/Pipeline'
import Clients from '@/pages/Clients'
import LegalDocs from '@/pages/LegalDocs'
import Costs from '@/pages/Costs'
import Profitability from '@/pages/Profitability'
import Rates from '@/pages/Rates'
import Assistant from '@/pages/Assistant'
import PaintCalc from '@/pages/PaintCalc'
import Payments from '@/pages/Payments'
import Tax from '@/pages/Tax'
import Labour from '@/pages/Labour'
import Expenses from '@/pages/Expenses'
import Schedule from '@/pages/Schedule'

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { session, loading, user } = useAuth()
  // The PIN stands in front of a session that already exists — it is not a
  // way of signing in, so it is checked after the session, never instead of
  // it. Re-checked whenever the user changes, so signing in as somebody else
  // on a shared tablet gets their lock and not the last person's.
  const [locked, setLocked] = useState(false)
  useEffect(() => { setLocked(shouldLock(user?.id ?? '')) }, [user?.id])

  if (loading) return (
    <div className="min-h-screen bg-[#f5f4f0] flex items-center justify-center">
      <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
    </div>
  )
  if (!session) return <Navigate to="/login" replace />
  if (locked) return <PinLock onUnlock={() => setLocked(false)} />
  return <>{children}</>
}

export default function App() {
  // A recovery link is answered before anything else. It carries a real
  // session, so without this the app would open on the dashboard and the
  // person who clicked "set a new password" would never be asked for one.
  const { recovery } = useAuth()
  if (recovery) return <ResetPassword />

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<RequireAuth><Layout /></RequireAuth>}>
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/jobs/*" element={<Jobs />} />
        <Route path="/invoices/*" element={<Invoices />} />
        <Route path="/crew/*" element={<Crew />} />
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/enquiries/*" element={<Enquiries />} />
        <Route path="/todos" element={<Todos />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/visits" element={<SiteVisits />} />
        <Route path="/receipts" element={<Receipts />} />
        <Route path="/ads" element={<AdsSpend />} />
        <Route path="/quotes" element={<Quotes />} />
        <Route path="/quotes/build" element={<QuotingTool />} />
        <Route path="/materials" element={<Materials />} />
        <Route path="/pipeline" element={<Pipeline />} />
        <Route path="/clients" element={<Clients />} />
        <Route path="/legal" element={<LegalDocs />} />
        <Route path="/costs" element={<Costs />} />
        <Route path="/profitability" element={<Profitability />} />
        <Route path="/rates" element={<Rates />} />
        <Route path="/assistant" element={<Assistant />} />
        {/* The AI chat lived here. It is the assistant now, which does the
            same job properly, so the old link still lands somewhere. */}
        <Route path="/insights" element={<Navigate to="/assistant" replace />} />
        <Route path="/paintcalc" element={<PaintCalc />} />
        <Route path="/payments" element={<Payments />} />
        <Route path="/tax" element={<Tax />} />
        <Route path="/labour" element={<Labour />} />
        <Route path="/expenses" element={<Expenses />} />
        <Route path="/assets" element={<Assets />} />
        {/* One job, everything about it. The modal stays for editing. */}
        <Route path="/jobs/:id" element={<JobDashboard />} />
        <Route path="/schedule" element={<Schedule />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  )
}
