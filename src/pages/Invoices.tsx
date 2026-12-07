import JobLink from '@/components/JobLink'
import { useState, useMemo, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase, selectAll } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { Modal } from '@/components/ui/Modal'
import JobPicker from '@/components/JobPicker'
import { amountFields as amountFieldsFor } from '@/lib/derive'
import { Input, TextArea } from '@/components/ui/Field'
import {
  fmtCurrency, fmtDate, calcOwed, invStatus, genId, today,
  normaliseDate, parseMilestones, exOf, matchesJob, nextInvoiceNo, jobGstRate, addDays,
} from '@/lib/utils'
import {
  Plus, Loader2, Trash2, Check, Banknote, Edit2, FileText, Receipt,
  ArrowUpDown, List, BarChart3, Info, MapPin, Search, X,
} from 'lucide-react'
import { useBusinessSettings } from '@/pages/SettingsPage'
import {
  blankLine, lineTotal, linesTotal, toStored, fromStored, isBlank,
  jobAddOns, addOnLine, variationIdsOf, type EditLine,
} from '@/lib/invoiceLines'
import {
  computeJobBilling, billingBreakdown, unbilledSummary,
  invoiceableLines, selectedTotal, billedLinesOf, invoiceSuggestion,
  billingStage, BILLING_STAGES, type BillingStage, type JobBilling,
} from '@/lib/jobBilling'
import { invalidateTable } from '../lib/queryKeys'
import { takeHandoff } from '@/lib/handoff'
import { depositPct } from '@/lib/deposit'
import { isOffBooksInvoice } from '@/lib/cashBooks'
import { cashPartEx, billedExGST, billedIncGST, applyCash, hasCashPart } from '@/lib/cashSplit'
import { STRUCTURES, buildMS, scheduleRowFor, hasSchedule } from '@/lib/paySchedule'
import { SyncedInput } from '@/components/ui/SyncedInput'

type Invoice = Record<string, any>

const cashOf = (inv: Invoice) => inv?.extra?.cash_received ?? 0

// V16 ibadge()
const IBADGE: Record<string, string> = {
  'Paid':      'bg-[#dcfce7] text-[#166534]',
  'Part Paid': 'bg-[#fef3c7] text-[#92400e]',
  'Unpaid':    'bg-[#fee2e2] text-[#991b1b]',
}
function IBadge({ s }: { s: string }) {
  return <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${IBADGE[s] || 'bg-[#f1f0e8] text-[#5f5e5a]'}`}>{s || 'Unpaid'}</span>
}

function useInvoices() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['np_invoices', user?.id],
    queryFn: async () => {
      const { data, error } = await selectAll('np_invoices', user!.id, { orderBy: 'created_at' })
      if (error) throw error
      return (data ?? []) as Invoice[]
    },
    enabled: !!user,
  })
}

function useJobs() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['np_jobs', user?.id],
    queryFn: async () => {
      const { data } = await selectAll('np_jobs', user!.id, { orderBy: 'created_at' })
      return (data ?? []) as any[]
    },
    enabled: !!user,
  })
}

function usePaySchedules() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['np_pay_schedules', user?.id],
    queryFn: async () => {
      const { data } = await selectAll('np_pay_schedules', user!.id)
      return (data ?? []) as any[]
    },
    enabled: !!user,
  })
}

/** Labour, materials and variations back the actuals basis — an hourly job has
 *  no contract sum, so what has been logged is the only measure of billable work. */
function useUserTable(table: string) {
  const { user } = useAuth()
  return useQuery({
    queryKey: [table, user?.id],
    queryFn: async () => {
      const { data } = await selectAll(table, user!.id)
      return (data ?? []) as any[]
    },
    enabled: !!user,
  })
}

/** A deposit invoice that has now been settled, in full. */
function isSettledDeposit(inv: Invoice): boolean {
  if (!inv.extra?.booking_deposit || !inv.job_id) return false
  return !!inv.manual_paid || (Number(inv.received) || 0) >= (Number(inv.total_inc_gst) || 0)
}

function useUpsertInvoice() {
  const qc = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: async (inv: Invoice) => {
      const { error } = await supabase.from('np_invoices').upsert({ ...inv, user_id: user!.id, updated_at: new Date().toISOString() } as any)
      if (error) throw error
      // Paying the booking deposit is what books the job. Every path that
      // settles an invoice — Mark Paid, a cash payment, the inline received
      // box, the modal — comes through here, so this is the one place that
      // needs to know. The status stays hand-editable afterwards.
      if (isSettledDeposit(inv)) {
        await (supabase.from('np_jobs') as any)
          .update({ quote_status: 'Booked', updated_at: new Date().toISOString() })
          .eq('id', inv.job_id).eq('user_id', user!.id)
      }
    },
    onSuccess: (_d, inv) => {
      invalidateTable(qc, 'np_invoices')
      if (isSettledDeposit(inv)) invalidateTable(qc, 'np_jobs')
    },
  })
}

/** Creating a schedule for a job that has none, from the invoice modal. */
function useUpsertPaySchedule() {
  const qc = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: async (row: Record<string, any>) => {
      const { error } = await (supabase.from('np_pay_schedules') as any)
        .upsert({ ...row, user_id: user!.id, updated_at: new Date().toISOString() })
      if (error) throw error
    },
    onSuccess: () => invalidateTable(qc, 'np_pay_schedules'),
  })
}

function useDeleteInvoice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('np_invoices').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => invalidateTable(qc, 'np_invoices'),
  })
}

function emptyForm(): Invoice {
  return { date: today(), inv_status: 'Unpaid', gst: 0, total_inc_gst: 0 }
}

const II = 'border-none bg-transparent text-[12.5px] w-full focus:outline-none focus:bg-blue-50/60 rounded px-0.5'
const BTN = 'ml-1 px-1.5 py-1 rounded-md bg-white border border-black/20 hover:bg-[#f5f4f0] align-middle inline-flex items-center gap-1 text-[11px]'

function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`bg-white border border-black/[0.12] rounded-xl ${className}`}>{children}</div>
}

/** Invoice-level defaults for billing logged work, both editable per invoice. */
const DEFAULT_MARKUP_PCT = 10
const DEFAULT_HOURLY_RATE = 70

export default function Invoices() {
  const { data: invoices = [], isLoading } = useInvoices()
  const { data: jobs = [] } = useJobs()
  const { data: paySchedules = [] } = usePaySchedules()
  const { data: bizSettings } = useBusinessSettings()
  const { data: labour = [] } = useUserTable('np_labour')
  const { data: materials = [] } = useUserTable('np_materials')
  const { data: variations = [] } = useUserTable('np_variations')
  const markupPct = bizSettings?.default_markup_pct ?? 0
  const upsert = useUpsertInvoice()
  const del = useDeleteInvoice()
  const nav = useNavigate()

  const [view, setView] = useState<'list' | 'byjob'>('list')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [asc, setAsc] = useState(false)
  const [form, setForm] = useState<Invoice>(emptyForm())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  // An invoice is a typed amount, a selection of logged lines, or lines
  // written by hand — one invoice split across areas of a building, with the
  // add-ons agreed along the way on their own lines.
  const [invMode, setInvMode] = useState<'manual' | 'lines' | 'written'>('manual')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [editLines, setEditLines] = useState<EditLine[]>([])
  /** What is typed in the cash box, as typed. See the field for why. */
  const [cashText, setCashText] = useState('')
  // Kept on the invoice itself, so reopening it re-prices the same way.
  const invMarkupPct = Number(form.extra?.markup_pct ?? DEFAULT_MARKUP_PCT) || 0
  const invHourlyRate = Number(form.extra?.hourly_rate ?? DEFAULT_HOURLY_RATE) || 0

  const filtered = useMemo(() => {
    const rows = invoices.filter(inv => {
      const s = search.toLowerCase()
      if (s && !`${inv.client ?? ''}${inv.id ?? ''}${inv.job_id ?? ''}`.toLowerCase().includes(s)) return false
      if (statusFilter && invStatus(inv) !== statusFilter) return false
      return true
    })
    return rows.sort((a, b) => {
      const da = a.date || '', db = b.date || ''
      return asc ? (da < db ? -1 : da > db ? 1 : 0) : (da > db ? -1 : da < db ? 1 : 0)
    })
  }, [invoices, search, statusFilter, asc])

  // V16 KPI totals
  const totI = invoices.reduce((a, b) => a + (b.total_inc_gst || 0), 0)
  const totR = invoices.reduce((a, b) => a + (b.received || 0), 0)
  const totO = invoices.reduce((a, b) => a + calcOwed(b), 0)
  const totCash = invoices.reduce((a, b) => a + cashOf(b), 0)

  // Logged labour and materials for the job this invoice is against. Lines
  // already covered by another invoice are included but flagged, so the record
  // of what has been billed stays visible.
  const lines = useMemo(() => {
    const job = jobs.find(j => j.id === form.job_id)
    if (!job) return []
    return invoiceableLines({
      job,
      invoices: invoices.filter(i => i.id !== selectedId),
      labour, materials,
      markupPct: invMarkupPct, rateOverride: invHourlyRate,
    })
  }, [jobs, form.job_id, invoices, selectedId, labour, materials, invMarkupPct, invHourlyRate])

  const pickedTotal = selectedTotal(lines, picked)

  /** Your own deposit percentage, from Settings → Defaults. */
  const depPct = depositPct(bizSettings)

  // What the job is worth and what is left of it, so neither has to be
  // fetched from another screen and typed in. The invoice being edited is
  // excluded from "already invoiced" — otherwise editing a $5,000 invoice
  // would offer $5,000 less than it should.
  const suggest = useMemo(() => {
    const job = jobs.find(j => j.id === form.job_id)
    if (!job) return null
    return invoiceSuggestion({
      job, invoices, labour, materials, variations,
      markupPct: invMarkupPct, exceptInvoiceId: selectedId,
    })
  }, [jobs, form.job_id, invoices, labour, materials, variations, invMarkupPct, selectedId])

  // A job with no payment schedule is offered one here rather than being
  // given one: the dates on a schedule are promises to a client, and
  // generated behind your back they are fiction — and they drive the overdue
  // alerts. Inline rather than a link to the Payments page, which would lose
  // a half-written invoice.
  const [schedOpen, setSchedOpen] = useState(false)
  const [schedStruct, setSchedStruct] = useState<string>('df')
  const [schedStart, setSchedStart] = useState('')
  const [schedPct, setSchedPct] = useState<string>('')
  const [schedSaving, setSchedSaving] = useState(false)
  const upsertSchedule = useUpsertPaySchedule()

  const schedJob = jobs.find(j => j.id === form.job_id)
  const needsSchedule = !!form.job_id && !hasSchedule(paySchedules, form.job_id)
  const schedValue = Number(suggest?.jobTotalExGST) || 0
  const schedDepPct = schedPct === '' ? depPct : Number(schedPct) || 0
  const schedPreview = needsSchedule && schedValue > 0
    ? buildMS(schedValue, schedStruct, schedDepPct, schedStart, jobGstRate(schedJob) === 0)
    : []

  async function createSchedule() {
    if (!schedJob || schedValue <= 0) return
    setSchedSaving(true)
    try {
      await upsertSchedule.mutateAsync(scheduleRowFor(schedJob, {
        value: schedValue, struct: schedStruct,
        depositPct: schedDepPct, start: schedStart,
        gstFree: jobGstRate(schedJob) === 0,
      }))
      setSchedOpen(false)
    } catch (e: any) {
      alert('Could not create the schedule: ' + (e?.message ?? 'unknown error'))
    } finally { setSchedSaving(false) }
  }

  /** Put a figure in the amount box, in whichever mode makes sense for it. */
  function useAmount(ex: number) {
    setInvMode('manual')
    setPicked(new Set())
    setForm(f => ({ ...f, ...amountFields(ex, f.job_id) }))
  }

  // Lines written by hand, and what they come to.
  const writtenTotal = useMemo(() => linesTotal(editLines), [editLines])

  // Add-ons agreed on this job after the quote — np_variations. Billed ones
  // are flagged rather than hidden, so it is obvious what has been charged.
  const addOns = useMemo(
    () => form.job_id ? jobAddOns(variations, form.job_id, invoices, selectedId ?? undefined) : [],
    [variations, form.job_id, invoices, selectedId])
  const unbilledAddOns = addOns.filter(a => !a.billed && !editLines.some(l => l.variationId === a.id))

  /** The shared derivation, with this page's job lookup in front of it. */
  const amountFields = (ex: number, jobId?: string | null) =>
    amountFieldsFor(ex, jobs.find(j => j.id === (jobId ?? form.job_id)))

  /**
   * Change a pricing field and re-total the picked lines in the same update.
   * `lines` is a memo of the previous rate, so the new figures are recomputed
   * here rather than read from it.
   */
  function setRate(k: 'markup_pct' | 'hourly_rate', v: string) {
    setForm(prev => {
      const extra = { ...(prev.extra ?? {}) }
      if (v === '') delete extra[k]; else extra[k] = Number(v) || 0
      const job = jobs.find(j => j.id === prev.job_id)
      if (!job || invMode !== 'lines') return { ...prev, extra }
      const priced = invoiceableLines({
        job,
        invoices: invoices.filter(i => i.id !== selectedId),
        labour, materials,
        markupPct: Number(extra.markup_pct ?? DEFAULT_MARKUP_PCT) || 0,
        rateOverride: Number(extra.hourly_rate ?? DEFAULT_HOURLY_RATE) || 0,
      })
      return { ...prev, extra, ...amountFields(selectedTotal(priced, picked), prev.job_id) }
    })
  }

  function togglePick(id: string) {
    setPicked(p => {
      const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id)
      setForm(f => ({ ...f, ...amountFields(selectedTotal(lines, n)) }))
      return n
    })
  }

  // A new invoice opened with lines already ticked ("Bill the rest" on a job's
  // page) has no amount until something re-totals it, and the lines may still
  // be loading when it opens. Keep the amount equal to the ticked lines.
  useEffect(() => {
    if (!modalOpen || selectedId || invMode !== 'lines') return
    const ex = selectedTotal(lines, picked)
    // Against the billed figure, not the invoice alone: moving part of it to
    // cash reduces agreed_ex_gst on purpose, and comparing with that would
    // read the split as a stale total and put it straight back.
    if (Math.abs(ex - billedExGST(form)) < 0.005) return
    setForm(f => ({ ...f, ...amountFields(Math.max(0, ex - cashPartEx(f)), f.job_id) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalOpen, selectedId, invMode, lines, picked])

  // Milestones of the job this invoice is linked to, for the milestone select
  const formMilestones = useMemo(
    () => parseMilestones(paySchedules.find(s => s.id === form.job_id)),
    [paySchedules, form.job_id])

  // New invoices are numbered <job>_<n>_<concept>_<street>. Recomputed as the
  // job or description changes, but never once the user has edited it by hand
  // and never for an invoice that already exists.
  const [numberTouched, setNumberTouched] = useState(false)
  useEffect(() => {
    if (selectedId || numberTouched || !modalOpen) return
    const job = jobs.find(j => j.id === form.job_id)
    const suggested = nextInvoiceNo({
      jobId: form.job_id, notes: form.notes, address: job?.address, invoices,
    })
    if (suggested !== form.id) setForm(f => ({ ...f, id: suggested }))
  }, [form.job_id, form.notes, modalOpen, selectedId, numberTouched, jobs, invoices])

  // Arriving from a job's "new invoice" or "book job" button.
  useEffect(() => {
    // Wait for the jobs to load: whether the job is cash decides the GST, and
    // taking the handoff early would consume it against an empty list.
    if (!jobs.length) return
    const pre = takeHandoff<any>('np_prefill_invoice')
    if (!pre) return
    const job = jobs.find(j => j.id === pre.job_id)
    const rate = jobGstRate(job)
    const ex = Number(pre.depositExGST) || 0
    openNew({
      job_id: pre.job_id, client: pre.client, date: pre.date, notes: pre.notes,
      ...(ex ? {
        agreed_ex_gst: ex,
        gst: +(ex * rate).toFixed(2),
        total_inc_gst: +(ex * (1 + rate)).toFixed(2),
      } : {}),
      ...(pre.bookingDeposit ? { extra: { booking_deposit: true } } : {}),
    }, Array.isArray(pre.pick) && pre.pick.length
      // Sent from the job's own page with the unbilled lines already chosen,
      // so "bill the rest" opens an invoice that is already right.
      ? { mode: 'lines', pick: pre.pick.map(String) }
      : undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs.length])

  function set(k: string, v: any) { setForm(prev => ({ ...prev, [k]: v })) }
  function setExtra(k: string, v: any) {
    setForm(prev => {
      const extra = { ...(prev.extra ?? {}) }
      if (v === '' || v == null) delete extra[k]; else extra[k] = v
      return { ...prev, extra }
    })
  }
  const fld = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const val: any = e.target.value
    if (k === 'agreed_ex_gst') {
      // Through amountFields, so a cash job is not given GST here either.
      setForm(prev => ({ ...prev, ...amountFields(parseFloat(val) || 0) }))
      return
    }
    if (k === 'job_id') {
      const job = jobs.find(j => j.id === val)
      setForm(prev => {
        // A milestone index only means something against its own job.
        const extra = { ...(prev.extra ?? {}) }
        delete extra.milestone_index; delete extra.milestone_job_id
        // Moving to or from a cash job changes whether GST applies.
        return {
          ...prev, job_id: val, client: job?.client || prev.client, extra,
          ...amountFields(prev.agreed_ex_gst || 0, val),
        }
      })
      return
    }
    set(k, val)
  }

  /** Change one written line and re-total the invoice in the same update. */
  function patchLine(id: string, patch: Partial<EditLine>) {
    setEditLines(prev => {
      const next = prev.map(l => l.id === id ? { ...l, ...patch } : l)
      setForm(f => ({ ...f, ...amountFields(linesTotal(next)) }))
      return next
    })
  }
  function addLine(line?: EditLine) {
    setEditLines(prev => {
      const next = [...prev, line ?? blankLine()]
      setForm(f => ({ ...f, ...amountFields(linesTotal(next)) }))
      return next
    })
  }
  function removeLine(id: string) {
    setEditLines(prev => {
      const next = prev.filter(l => l.id !== id)
      setForm(f => ({ ...f, ...amountFields(linesTotal(next)) }))
      return next
    })
  }

  function openNew(prefill?: Invoice, opts?: { mode?: 'manual' | 'lines' | 'written'; pick?: string[] }) {
    setForm({ ...emptyForm(), ...(prefill ?? {}) })
    setSelectedId(null)
    setInvMode(opts?.mode ?? 'manual')
    setPicked(new Set(opts?.pick ?? []))
    setEditLines(fromStored((prefill as any)?.extra?.line_items))
    setCashText(String(cashPartEx(prefill) || ''))
    setNumberTouched(false)
    setModalOpen(true)
  }
  function openEdit(inv: Invoice) {
    setForm({ ...inv }); setSelectedId(inv.id)
    // Reopen in the mode it was built in, with its lines still ticked.
    const b = billedLinesOf(inv)
    const ids = [...b.labour, ...b.materials]
    const written = fromStored(inv.extra?.line_items)
    setEditLines(written)
    // Picked lines are recorded as billed ids; anything else with line items
    // was written by hand, and reopens in the editor rather than as a total.
    setInvMode(ids.length ? 'lines' : written.length ? 'written' : 'manual')
    setPicked(new Set(ids))
    // The box shows what was saved, so reopening a split invoice does not
    // read as having lost its cash half.
    setCashText(String(cashPartEx(inv) || ''))
    setNumberTouched(true)   // an existing number is never rewritten
    setModalOpen(true)
  }

  async function handleSave() {
    setSaving(true)
    try {
      const id = selectedId || (form.id || '').trim() || genId('INV-')
      let payload: Invoice = { ...form, id, created_at: form.created_at || new Date().toISOString() }

      if (invMode === 'lines' && form.job_id) {
        const chosen = lines.filter(l => picked.has(l.id))
        const total = selectedTotal(lines, picked)
        payload = {
          ...payload,
          ...amountFields(total),
          extra: {
            ...(payload.extra ?? {}),
            // What this invoice covers, so a line is never billed twice and the
            // job can say exactly what is left.
            billed_labour:    chosen.filter(l => l.kind === 'labour').map(l => l.id),
            billed_materials: chosen.filter(l => l.kind === 'material').map(l => l.id),
            // Itemise it on the printed invoice too.
            // kind and hours let the printed invoice collapse to totals.
            line_items: chosen.map(l => ({
              description: l.description, qty: 1, total_ex_gst: l.amountExGST,
              kind: l.kind, ...(l.hours ? { hours: l.hours } : {}),
            })),
          },
        }
      } else if (invMode === 'written') {
        const stored = toStored(editLines)
        const total = linesTotal(editLines)
        payload = {
          ...payload,
          ...amountFields(total),
          extra: {
            ...(payload.extra ?? {}),
            line_items: stored,
            // Which add-ons this invoice charges for, so the next invoice on
            // the job knows not to charge for them again.
            billed_variations: variationIdsOf(editLines),
            // These are not picked lines, so the logged work they might
            // overlap with stays available.
            billed_labour: undefined, billed_materials: undefined,
          },
        }
        delete (payload.extra as any).billed_labour
        delete (payload.extra as any).billed_materials
      } else if (selectedId) {
        // Switched back to a typed amount — drop the line record so those
        // lines become available to invoice again.
        const extra = { ...(payload.extra ?? {}) }
        delete extra.billed_labour; delete extra.billed_materials
        delete extra.line_items; delete extra.billed_variations
        payload = { ...payload, extra }
      }

      await upsert.mutateAsync(payload)
      setModalOpen(false)
    } catch (e: any) { alert('Save failed: ' + e.message) } finally { setSaving(false) }
  }

  async function handleDelete() {
    if (!selectedId || !confirm('Delete this invoice?')) return
    await del.mutateAsync(selectedId)
    setModalOpen(false)
  }

  /** Ask for the date the money actually arrived.
   *  This used to default silently to today(), which stamped the current date on
   *  invoices paid months earlier and pushed their revenue into the wrong year. */
  function askPaymentDate(inv: Invoice): string | null {
    const entered = prompt(
      'Payment date (YYYY-MM-DD) — the date the money arrived, not today:',
      inv.date_paid || today())
    if (entered === null) return null                      // cancelled
    // normaliseDate accepts the dd/mm/yyyy the rest of the app takes, not just ISO.
    const d = normaliseDate(entered.trim())
    if (!d || isNaN(Date.parse(d))) {
      alert('Enter the date as YYYY-MM-DD, for example 2026-03-09.')
      return null
    }
    if (d > today()) { alert('That date is in the future.'); return null }
    if (inv.date && d < inv.date &&
        !confirm(`That is before the invoice date (${inv.date}). Use it anyway?`)) return null
    return d
  }

  /** The unpaid→paid transition, in one place. Nothing here defaults date_paid
   *  to today(): when a payment settles an invoice we ask when the money
   *  arrived, and asking-only-once is a policy of this function, not its
   *  callers. Returns null when the user cancels. */
  function paidPatch(inv: Invoice, received: number, manualPaid = false) {
    const fullyPaid = manualPaid || !!inv.manual_paid || received >= (inv.total_inc_gst || 0)
    if (!fullyPaid) return { received, manual_paid: inv.manual_paid, date_paid: inv.date_paid }
    const datePaid = inv.date_paid || askPaymentDate(inv)
    if (!datePaid) return null
    return { received, manual_paid: true, date_paid: datePaid }
  }

  // V16 markInvPaid()
  async function markInvPaid(inv: Invoice) {
    const patch = paidPatch(inv, inv.received || inv.total_inc_gst || 0, true)
    if (!patch) return
    await upsert.mutateAsync({ ...inv, ...patch })
  }

  // V16 recordCashPayment()
  async function recordCash(inv: Invoice) {
    const amt = prompt('Cash amount received ($):', String(inv.received || inv.total_inc_gst || ''))
    if (amt === null) return
    const v = parseFloat(amt) || 0
    const received = Math.min(inv.total_inc_gst || 0, (inv.received || 0) + v)
    const patch = paidPatch(inv, received)
    if (!patch) return

    // Paying in cash and declaring the sale are different things, so this
    // asks rather than deciding. Only worth asking when the cash covers the
    // whole invoice: a part payment in cash is still a declared sale.
    let offBooks = isOffBooksInvoice(inv)
    if (!offBooks && received >= (inv.total_inc_gst || 0) && (inv.total_inc_gst || 0) > 0) {
      offBooks = confirm(
        'Take this invoice off the books as well?\n\n'
        + 'OK — not declared: out of the BAS and out of taxable income, and no GST on it. '
        + 'It still counts on the total after tax.\n\n'
        + 'Cancel — a declared sale that happened to be paid in cash. Nothing changes but '
        + 'the record of how the money arrived.',
      )
    }

    await upsert.mutateAsync({
      ...inv, ...patch,
      extra: {
        ...(inv.extra ?? {}),
        cash_received: cashOf(inv) + v,
        ...(offBooks ? { off_books: true } : {}),
      },
    })
  }

  // V16 inline received edit
  async function setReceived(inv: Invoice, raw: string) {
    const patch = paidPatch(inv, parseFloat(raw) || 0)
    if (!patch) return
    await upsert.mutateAsync({ ...inv, ...patch })
  }

  async function deleteRow(inv: Invoice) {
    if (!confirm('Delete this invoice?')) return
    await del.mutateAsync(inv.id)
  }

  function printInvoice(inv: Invoice) {
    const html = buildInvoiceHTML(inv, bizSettings)
    const w = window.open('', '_blank')
    if (w) { w.document.write(html); w.document.close(); setTimeout(() => w.print(), 400) }
  }

  function newReceiptFor(inv: Invoice) {
    try {
      sessionStorage.setItem('np_prefill_receipt', JSON.stringify({
        job_id: inv.job_id, client: inv.client,
        cost_ex_gst: inv.agreed_ex_gst, total_inc_gst: inv.total_inc_gst,
        rec_desc: inv.notes, date: today(),
      }))
    } catch {}
    nav('/receipts?new=1')
  }

  return (
    <div className="p-5">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
        <h2 className="text-[17px] font-semibold text-gray-900">Invoices</h2>
        <button onClick={() => openNew()}
          className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white font-medium text-[13px] px-3 py-1.5 rounded-lg transition-colors">
          <Plus size={14} /> New Invoice
        </button>
      </div>

      {/* KPI metrics */}
      <div className="grid gap-2.5 mb-3.5" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))' }}>
        {[
          { l: 'Total invoiced (inc GST)', v: fmtCurrency(totI), c: '#2563eb' },
          { l: 'Total received', v: fmtCurrency(totR), c: '#16a34a' },
          { l: 'Still owed', v: fmtCurrency(totO), c: '#dc2626' },
          { l: 'Cash received', v: fmtCurrency(totCash), c: '#d97706' },
        ].map(m => (
          <div key={m.l} className="bg-[#f5f4f0] rounded-lg px-4 py-3.5">
            <div className="text-[11px] text-[#666] mb-1">{m.l}</div>
            <div className="text-xl font-semibold" style={{ color: m.c }}>{m.v}</div>
          </div>
        ))}
      </div>

      {/* View toggle */}
      <div className="flex gap-[3px] bg-[#f5f4f0] border border-black/[0.12] rounded-lg p-[3px] mb-2.5 w-fit">
        <button onClick={() => setView('list')}
          className={`flex items-center gap-1 text-xs px-3.5 py-1.5 rounded-md ${view !== 'byjob' ? 'bg-blue-600 text-white' : 'text-[#666]'}`}>
          <List size={12} /> Invoices
        </button>
        <button onClick={() => setView('byjob')}
          className={`flex items-center gap-1 text-xs px-3.5 py-1.5 rounded-md ${view === 'byjob' ? 'bg-blue-600 text-white' : 'text-[#666]'}`}>
          <BarChart3 size={12} /> By Job
        </button>
      </div>

      {view === 'byjob' ? (
        <JobFinancialSummary
          jobs={jobs} invoices={invoices} paySchedules={paySchedules}
          labour={labour} materials={materials} variations={variations} markupPct={markupPct}
          onMarkPaid={markInvPaid} onCash={recordCash} onPreview={printInvoice}
          onNewInvoice={(j, b, milestoneIndex) => {
            // Invoicing a milestone bills that milestone's amount; otherwise
            // prefill what is still unbilled, not the whole contract — on a
            // progress invoice the remainder is the number actually wanted,
            // and on an hourly job agreed_ex_gst is zero or stale.
            const ms = milestoneIndex != null ? b.milestones[milestoneIndex] : undefined
            // Everything on this job not already covered by another invoice.
            const avail = invoiceableLines({ job: j, invoices, labour, materials, markupPct })
            const unbilledLines = avail.filter(l => !l.billed)
            // Invoicing a specific milestone bills that milestone's amount and
            // nothing else; otherwise start from the unbilled work itself, so
            // the amount and the ticked lines cannot disagree.
            const useLines = !ms && unbilledLines.length > 0
            const ex = ms
              ? Math.round(exOf(ms.amount) * 100) / 100
              : useLines
                ? selectedTotal(avail, new Set(unbilledLines.map(l => l.id)))
                : Math.round(Math.max(0, b.billableToDateExGST - b.invoicedExGST) * 100) / 100
            // Pick up where the last claim stopped, through to today.
            const from = b.invoicedUpTo
              ? addDays(b.invoicedUpTo, 1)
              : (b.unbilled.fromDate || '')
            openNew({
              job_id: j.id, client: j.client,
              notes: ms ? `${j.job_desc || j.client} — ${ms.label}` : (j.job_desc || ''),
              ...amountFields(ex, j.id),
              agreed_ex_gst: ex || undefined,
              extra: {
                ...(ms ? { milestone_index: milestoneIndex, milestone_job_id: j.id } : {}),
                ...(from ? { covers_from: from } : {}),
                covers_to: today(),
              },
            }, useLines
              ? { mode: 'lines', pick: unbilledLines.map(l => l.id) }
              : undefined)
          }}
        />
      ) : (
        <>
          <div className="text-[11px] text-[#666] mb-2 flex items-center gap-1">
            <Info size={12} /> Edit received amount inline. <b>Mark Paid</b> marks as fully paid regardless of amount. <b>Cash</b> records a cash payment.
          </div>

          <div className="flex gap-2 mb-3 flex-wrap items-center">
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search..."
              className="w-[200px] px-2.5 py-1.5 text-[12.5px] bg-white border border-black/20 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500" />
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 text-[12.5px] bg-white border border-black/20 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500">
              <option value="">All statuses</option>
              {['Paid', 'Part Paid', 'Unpaid'].map(s => <option key={s} value={s}>{s}</option>)}
            </select>
            <button onClick={() => setAsc(a => !a)}
              className="flex items-center gap-1 px-2.5 py-1.5 text-[12.5px] bg-white border border-black/20 rounded-lg hover:bg-[#f5f4f0] whitespace-nowrap">
              <ArrowUpDown size={13} /> {asc ? 'Oldest first' : 'Newest first'}
            </button>
          </div>

          <Card className="overflow-hidden">
            {isLoading ? (
              <div className="flex items-center justify-center py-16"><Loader2 size={20} className="animate-spin text-blue-600" /></div>
            ) : (
              <div className="overflow-auto max-h-[70vh]">
                <table className="w-full border-collapse text-[12.5px]">
                  <thead>
                    <tr>
                      {['Job','Client','Invoice #','Description','Inc GST','Received ($)','Cash','Owed','Status',''].map((h, i) => (
                        <th key={i} className="text-left px-2.5 py-[7px] border-b border-black/[0.12] text-[#666] font-medium whitespace-nowrap bg-[#fafaf8] sticky top-0 z-[2]">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map(inv => {
                      const owed = calcOwed(inv), ist = invStatus(inv), cash = cashOf(inv)
                      const offBooks = isOffBooksInvoice(inv)
                      return (
                        <tr key={inv.id} className="border-b border-black/[0.06] hover:bg-[#fafaf8]">
                          <td className="px-2.5 py-[7px] text-[#2563eb] font-medium whitespace-nowrap">
                            <JobLink id={inv.job_id} />
                          </td>
                          <td className="px-2.5 py-[7px] text-xs">{inv.client}</td>
                          <td className="px-2.5 py-[7px] text-[11px]">{inv.id || '—'}</td>
                          <td className="px-2.5 py-[7px] text-xs text-[#666] max-w-[130px] truncate">{inv.notes || ''}</td>
                          <td className="px-2.5 py-[7px] font-medium">{fmtCurrency(inv.total_inc_gst)}</td>
                          <td className="px-2.5 py-[7px]">
                            <SyncedInput type="number" step="0.01" value={inv.received || ''} placeholder="0" className={II} style={{ width: 80 }}
                              onBlur={e => { if ((parseFloat(e.target.value) || 0) !== (inv.received || 0)) setReceived(inv, e.target.value) }} />
                          </td>
                          <td className="px-2.5 py-[7px] text-[11px] text-center">
                            {cash ? (
                              <span className="bg-[#fef3c7] text-[#92400e] rounded px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap">💵 {fmtCurrency(cash)}</span>
                            ) : '—'}
                          </td>
                          <td className="px-2.5 py-[7px] font-medium" style={{ color: owed > 0 ? '#c0392b' : '#0a7c4e' }}>
                            {owed > 0 ? fmtCurrency(owed) : 'Paid'}
                          </td>
                          <td className="px-2.5 py-[7px]">
                            <IBadge s={ist} />
                            {offBooks && (
                              <div className="text-[9px] font-semibold text-[#166534] mt-0.5"
                                title="Declared cash: out of the BAS and out of taxable income, and still on the total after tax">
                                off the books
                              </div>
                            )}
                          </td>
                          <td className="px-2.5 py-[7px] whitespace-nowrap">
                            {ist !== 'Paid' && (
                              <button onClick={() => markInvPaid(inv)} title="Mark as fully paid"
                                className="ml-1 px-1.5 py-1 rounded-md bg-[#dcfce7] text-[#166534] border border-[#dcfce7] text-[11px] inline-flex items-center gap-1 align-middle hover:brightness-95">
                                <Check size={11} /> Mark Paid
                              </button>
                            )}
                            <button onClick={() => recordCash(inv)} title="Record cash payment"
                              className="ml-1 px-1.5 py-1 rounded-md bg-[#fef3c7] text-[#92400e] border border-[#fde68a] text-[11px] inline-flex items-center gap-1 align-middle hover:brightness-95">
                              <Banknote size={11} /> Cash
                            </button>
                            <button onClick={() => openEdit(inv)} title="Edit"
                              className="ml-1 px-1.5 py-1 rounded-md bg-blue-600 text-white hover:bg-blue-700 align-middle"><Edit2 size={12} /></button>
                            <button onClick={() => printInvoice(inv)} title="Preview" className={BTN}><FileText size={12} /></button>
                            <button onClick={() => newReceiptFor(inv)} title="Receipt"
                              className="ml-1 px-1.5 py-1 rounded-md bg-[#dcfce7] text-[#166534] border border-[#dcfce7] align-middle hover:brightness-95"><Receipt size={12} /></button>
                            <button onClick={() => deleteRow(inv)} title="Delete" className={BTN} style={{ color: '#c0392b' }}><Trash2 size={12} /></button>
                          </td>
                        </tr>
                      )
                    })}
                    {filtered.length === 0 && (
                      <tr><td colSpan={10} className="text-center py-16 text-[#666]">No invoices found</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} size="lg"
        title={selectedId ? `Edit invoice ${selectedId}` : 'New Invoice'}>
        <div className="grid grid-cols-2 gap-3">
          <JobPicker jobs={jobs} value={form.job_id} label="Linked job" className="col-span-2"
            onChange={id => fld('job_id')({ target: { value: id } } as any)} />
          <div className="col-span-2">
            <label className="block text-xs font-medium text-gray-500 mb-1">
              Invoice number{' '}
              <span className="font-normal text-[#999]">
                {selectedId ? '(fixed once saved)' : 'job_number_concept_street — edit if you need to'}
              </span>
            </label>
            <div className="flex gap-2">
              <input value={form.id || ''} readOnly={!!selectedId}
                onChange={e => { setNumberTouched(true); set('id', e.target.value) }}
                className={`flex-1 min-w-0 bg-white border border-black/20 rounded-lg px-3 py-2 text-[13px] font-mono focus:outline-none focus:ring-1 focus:ring-blue-500 ${selectedId ? 'opacity-60 cursor-not-allowed' : ''}`} />
              {!selectedId && numberTouched && (
                <button type="button" onClick={() => setNumberTouched(false)}
                  className="px-2.5 py-1.5 text-[11px] bg-white border border-black/20 rounded-lg hover:bg-[#f5f4f0] whitespace-nowrap">
                  Rebuild
                </button>
              )}
            </div>
          </div>
          {formMilestones.length > 0 && (
            <div className="col-span-2">
              <label className="block text-xs font-medium text-gray-500 mb-1">
                Payment milestone <span className="font-normal text-[#999]">(optional — links this invoice to the schedule)</span>
              </label>
              <select
                value={form.extra?.milestone_index ?? ''}
                onChange={e => {
                  const v = e.target.value
                  setForm(prev => {
                    const extra = { ...(prev.extra ?? {}) }
                    if (v === '') { delete extra.milestone_index; delete extra.milestone_job_id }
                    else { extra.milestone_index = Number(v); extra.milestone_job_id = prev.job_id }
                    return { ...prev, extra }
                  })
                }}
                className="w-full bg-white border border-black/20 rounded-lg px-3 py-2 text-[13px] text-gray-900 focus:outline-none focus:ring-1 focus:ring-blue-500">
                <option value="">— Not linked —</option>
                {formMilestones.map((m, i) => (
                  <option key={i} value={i}>{m.label} — {fmtCurrency(m.amount)}</option>
                ))}
              </select>
            </div>
          )}
          <Input label="Client" value={form.client || ''} onChange={fld('client')} />
          <Input label="Invoice date" type="date" value={form.date || ''} onChange={fld('date')} />
          <Input label="Due date" type="date" value={form.due_date || ''} onChange={fld('due_date')} />
          {/* A progress claim covers a period, which is not the same as the date
              it was raised. Recording it is what lets the job say how far the
              billing has been carried. */}
          <Input label="Covers work from" type="date" value={form.extra?.covers_from || ''}
            onChange={e => setExtra('covers_from', e.target.value)} />
          <Input label="Covers work to" type="date" value={form.extra?.covers_to || ''}
            onChange={e => setExtra('covers_to', e.target.value)} />
          {suggest && suggest.hasValue && (
            <div className="col-span-2 rounded-lg border border-black/[0.12] bg-[#fafaf8] px-3 py-2.5">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#666]">
                  {suggest.basis === 'fixed' ? 'This job' : 'This job — logged so far'}
                </span>
                {suggest.overBilledIncGST > 0 && (
                  <span className="text-[10px] font-semibold text-[#c0392b] bg-[#fee2e2] px-1.5 py-0.5 rounded-full">
                    {fmtCurrency(suggest.overBilledIncGST)} over the job total
                  </span>
                )}
              </div>

              <div className="text-[12px] leading-[1.7]">
                <div className="flex justify-between">
                  <span className="text-[#666]">
                    {suggest.basis === 'fixed' ? 'Agreed price' : 'Billable labour and materials'}
                  </span>
                  <span className="tabular-nums">{fmtCurrency(suggest.baseExGST)} ex GST</span>
                </div>
                {suggest.addOnsExGST > 0 && (
                  <div className="flex justify-between">
                    <span className="text-[#6b21a8]">+ approved add-ons</span>
                    <span className="tabular-nums text-[#6b21a8]">{fmtCurrency(suggest.addOnsExGST)} ex GST</span>
                  </div>
                )}
                <div className="flex justify-between font-semibold border-t border-black/[0.08] mt-1 pt-1">
                  <span>Job total</span>
                  <span className="tabular-nums">
                    {fmtCurrency(suggest.jobTotalIncGST)}
                    <span className="text-[10px] font-normal text-[#666]">
                      {suggest.gstRate ? ' inc GST' : ' (cash, no GST)'}
                    </span>
                  </span>
                </div>
                {suggest.invoiceCount > 0 && (
                  <>
                    <div className="flex justify-between">
                      <span className="text-[#666]">
                        &minus; already invoiced ({suggest.invoiceCount})
                      </span>
                      <span className="tabular-nums text-[#666]">{fmtCurrency(suggest.invoicedIncGST)}</span>
                    </div>
                    {suggest.depositIncGST > 0 && (
                      // Inside "already invoiced" above, never a second deduction.
                      <div className="flex justify-between text-[11px] pl-3">
                        <span className="text-[#666]">
                          of which deposit{suggest.depositReceivedIncGST >= suggest.depositIncGST ? ' (paid)' : ''}
                        </span>
                        <span className="tabular-nums text-[#666]">{fmtCurrency(suggest.depositIncGST)}</span>
                      </div>
                    )}
                    <div className="flex justify-between font-semibold border-t border-black/[0.08] mt-1 pt-1">
                      <span>Left to invoice</span>
                      <span className="tabular-nums text-[#2563eb]">{fmtCurrency(suggest.leftToInvoiceIncGST)}</span>
                    </div>
                  </>
                )}
                {suggest.receivedIncGST > 0 && (
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[#666]">received to date</span>
                    <span className="tabular-nums text-[#16a34a]">{fmtCurrency(suggest.receivedIncGST)}</span>
                  </div>
                )}
              </div>

              <div className="flex gap-2 flex-wrap mt-2 pt-2 border-t border-black/[0.08]">
                <button type="button" onClick={() => useAmount(suggest.leftToInvoiceExGST)}
                  disabled={suggest.leftToInvoiceExGST <= 0}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-40">
                  Bill the rest · {fmtCurrency(suggest.leftToInvoiceIncGST)}
                </button>
                <button type="button" onClick={() => useAmount(suggest.jobTotalExGST)}
                  className="px-2.5 py-1 text-[11px] rounded-lg bg-white border border-black/20 hover:bg-[#f5f4f0]">
                  Full job total · {fmtCurrency(suggest.jobTotalIncGST)}
                </button>
                <button type="button" onClick={() => useAmount(Math.round(suggest.jobTotalExGST * depPct) / 100)}
                  title="Your default deposit — change it in Settings → Defaults"
                  className="px-2.5 py-1 text-[11px] rounded-lg bg-white border border-black/20 hover:bg-[#f5f4f0]">
                  Deposit {depPct}% · {fmtCurrency(Math.round(suggest.jobTotalIncGST * depPct) / 100)}
                </button>
              </div>
            </div>
          )}

          {needsSchedule && schedValue > 0 && (
            <div className="col-span-2 rounded-lg border border-dashed border-black/20 px-3 py-2">
              {!schedOpen ? (
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] text-[#666]">
                    This job has no payment schedule, so nothing tracks what is still to come.
                  </span>
                  <button type="button" onClick={() => setSchedOpen(true)}
                    className="text-[11px] font-semibold text-[#2563eb] hover:underline whitespace-nowrap">
                    Set one up
                  </button>
                </div>
              ) : (
                <>
                  <div className="text-[11px] font-bold uppercase tracking-wide text-[#666] mb-1.5">
                    Payment schedule · {fmtCurrency(schedValue)} ex GST
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] text-[#666] mb-0.5">Structure</label>
                      <select value={schedStruct} onChange={e => setSchedStruct(e.target.value)}
                        className="w-full bg-white border border-black/20 rounded px-1.5 py-1 text-[12px]">
                        {STRUCTURES.map(st => <option key={st.id} value={st.id}>{st.label}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#666] mb-0.5">Deposit %</label>
                      <input type="number" min={0} max={100} value={schedPct} placeholder={String(depPct)}
                        onChange={e => setSchedPct(e.target.value)}
                        className="w-full bg-white border border-black/20 rounded px-1.5 py-1 text-[12px] text-right" />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#666] mb-0.5">First due</label>
                      <input type="date" value={schedStart} onChange={e => setSchedStart(e.target.value)}
                        className="w-full bg-white border border-black/20 rounded px-1.5 py-1 text-[12px]" />
                    </div>
                  </div>

                  <div className="mt-2 text-[11px]">
                    {schedPreview.map((m, i) => (
                      <div key={i} className="flex justify-between border-b border-black/[0.05] py-0.5">
                        <span>{m.label} <span className="text-[#666]">{m.dueDate || 'no date yet'}</span></span>
                        <span className="tabular-nums">{fmtCurrency(m.amount)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="text-[10px] text-[#666] mt-1">
                    Dates are a promise to the client — a milestone past its due date raises an
                    alert. Leave &ldquo;first due&rdquo; empty if you have not agreed one yet.
                  </div>

                  <div className="flex justify-end gap-2 mt-2">
                    <button type="button" onClick={() => setSchedOpen(false)}
                      className="px-2.5 py-1 text-[11px] rounded-lg border border-black/20 hover:bg-[#f5f4f0]">
                      Not now
                    </button>
                    <button type="button" onClick={createSchedule} disabled={schedSaving}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50">
                      {schedSaving ? 'Creating…' : 'Create schedule'}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="col-span-2">
              {/* Writing lines needs no job — a one-off invoice can be split
                  across areas too. Picking logged work does need one. */}
              <div className="flex gap-1 mb-2 bg-gray-50 p-1 rounded-lg w-fit">
                {([['manual', 'Enter an amount'], ['written', 'Write lines'], ['lines', 'Pick logged work']] as const)
                  .filter(([id]) => id !== 'lines' || !!form.job_id)
                  .map(([id, label]) => (
                  <button key={id} type="button" onClick={() => {
                    setInvMode(id)
                    // Starting to write with nothing there gets a first row, so
                    // the editor is never an empty box with no way into it.
                    if (id === 'written' && editLines.length === 0) addLine()
                    if (id === 'written') setForm(f => ({ ...f, ...amountFields(linesTotal(editLines)) }))
                  }}
                    className={`text-xs px-3 py-1.5 rounded-md font-medium ${invMode === id ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500'}`}>
                    {label}
                  </button>
                ))}
              </div>

              {invMode === 'written' && (
                <div className="border border-black/[0.12] rounded-lg overflow-hidden mb-3">
                  <table className="w-full border-collapse text-[12px]">
                    <thead>
                      <tr>
                        {['Description', 'Qty', 'Unit', 'Unit price', 'Line total', ''].map((h, i) => (
                          <th key={h} className={`px-2 py-1.5 bg-[#f5f4f0] border-b border-black/[0.12] text-[11px] text-[#666] font-medium ${[1, 3, 4].includes(i) ? 'text-right' : 'text-left'}`}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {editLines.map(l => (
                        <tr key={l.id} className="border-b border-black/[0.06]">
                          <td className="px-1.5 py-1">
                            <input value={l.description}
                              onChange={e => patchLine(l.id, { description: e.target.value })}
                              placeholder="Interior — ground floor"
                              className="w-full px-1.5 py-1 bg-transparent border border-transparent hover:border-black/10 focus:border-blue-500 rounded outline-none" />
                            {l.variationId && (
                              <span className="ml-1.5 text-[9px] font-semibold text-[#6b21a8] bg-[#f3e8ff] px-1.5 py-0.5 rounded-full">add-on</span>
                            )}
                          </td>
                          <td className="px-1.5 py-1 w-[62px]">
                            <input type="number" step="0.01" value={l.qty}
                              onChange={e => patchLine(l.id, { qty: parseFloat(e.target.value) || 0 })}
                              className="w-full px-1.5 py-1 text-right tabular-nums bg-transparent border border-transparent hover:border-black/10 focus:border-blue-500 rounded outline-none" />
                          </td>
                          <td className="px-1.5 py-1 w-[70px]">
                            <input value={l.unit} onChange={e => patchLine(l.id, { unit: e.target.value })}
                              placeholder="lot"
                              className="w-full px-1.5 py-1 bg-transparent border border-transparent hover:border-black/10 focus:border-blue-500 rounded outline-none" />
                          </td>
                          <td className="px-1.5 py-1 w-[110px]">
                            <input type="number" step="0.01" value={l.unitPrice}
                              onChange={e => patchLine(l.id, { unitPrice: parseFloat(e.target.value) || 0 })}
                              className="w-full px-1.5 py-1 text-right tabular-nums bg-transparent border border-transparent hover:border-black/10 focus:border-blue-500 rounded outline-none" />
                          </td>
                          <td className="px-2 py-1 w-[100px] text-right tabular-nums font-semibold">{fmtCurrency(lineTotal(l))}</td>
                          <td className="px-1.5 py-1 w-[30px]">
                            <button type="button" onClick={() => removeLine(l.id)}
                              className="text-[#c0392b] hover:bg-[#f5f4f0] rounded p-1" title="Remove line">
                              <X size={12} />
                            </button>
                          </td>
                        </tr>
                      ))}
                      {editLines.length === 0 && (
                        <tr><td colSpan={6} className="px-2.5 py-3 text-center text-[11px] text-[#666]">
                          No lines yet — add one for each area or add-on this invoice covers.
                        </td></tr>
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="bg-[#f5f4f0]">
                        <td colSpan={4} className="px-2 py-1.5 text-right text-[11px] font-semibold text-[#666]">
                          {editLines.filter(l => !isBlank(l)).length} line{editLines.filter(l => !isBlank(l)).length !== 1 ? 's' : ''} · total ex GST
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums font-bold text-[#2563eb]">{fmtCurrency(writtenTotal)}</td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                  <div className="flex gap-2 flex-wrap items-center px-2.5 py-2 border-t border-black/[0.12] bg-[#fafaf8]">
                    <button type="button" onClick={() => addLine()}
                      className="flex items-center gap-1 text-[11px] font-semibold text-[#2563eb] hover:underline">
                      <Plus size={12} /> Add line
                    </button>
                    {unbilledAddOns.length > 0 && (
                      <>
                        <span className="text-black/15">|</span>
                        <span className="text-[11px] text-[#666]">Add-ons on this job:</span>
                        {unbilledAddOns.map(a => (
                          <button key={a.id} type="button" onClick={() => addLine(addOnLine(a))}
                            title={a.approved ? 'Approved add-on' : 'Not approved yet — worth checking before you bill it'}
                            className={`flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full border ${
                              a.approved
                                ? 'border-[#c4b5fd] bg-[#f3e8ff] text-[#6b21a8] hover:bg-[#ede9fe]'
                                : 'border-[#fde68a] bg-[#fffbeb] text-[#92400e] hover:bg-[#fef3c7]'}`}>
                            <Plus size={10} /> {a.description} · {fmtCurrency(a.amountExGST)}{!a.approved && ' · pending'}
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                  {addOns.some(a => a.billed) && (
                    <div className="px-2.5 py-1.5 text-[10px] text-[#666] border-t border-black/[0.06]">
                      {addOns.filter(a => a.billed).length} add-on{addOns.filter(a => a.billed).length !== 1 ? 's' : ''} on this
                      job {addOns.filter(a => a.billed).length !== 1 ? 'have' : 'has'} already been billed on another invoice.
                    </div>
                  )}
                </div>
              )}

              {invMode === 'lines' && (
                <div className="grid grid-cols-2 gap-3 mb-3">
                  <Input label="Materials mark-up (%)" type="number" min={0}
                    value={form.extra?.markup_pct ?? DEFAULT_MARKUP_PCT}
                    onChange={e => setRate('markup_pct', e.target.value)} />
                  <Input label="Billable hourly rate ($)" type="number" min={0}
                    value={form.extra?.hourly_rate ?? DEFAULT_HOURLY_RATE}
                    onChange={e => setRate('hourly_rate', e.target.value)} />
                </div>
              )}

              {invMode === 'lines' && (lines.length === 0 ? (
                <div className="text-[11px] text-[#666] bg-[#f5f4f0] rounded-lg px-3 py-2.5">
                  No billable labour or materials logged against this job yet. Lines marked
                  <b> Fixed Quote</b> are excluded, since a fixed price already covers them.
                </div>
              ) : (
                <div className="border border-black/[0.12] rounded-lg overflow-hidden">
                  <div className="flex items-center justify-between px-2.5 py-1.5 bg-[#f5f4f0] text-[11px]">
                    <div className="flex gap-2">
                      <button type="button" className="text-[#2563eb] font-semibold"
                        onClick={() => { const n = new Set(lines.filter(l => !l.billed).map(l => l.id)); setPicked(n)
                          setForm(f => ({ ...f, ...amountFields(selectedTotal(lines, n)) })) }}>
                        Select all unbilled
                      </button>
                      <button type="button" className="text-[#666]"
                        onClick={() => { setPicked(new Set())
                          setForm(f => ({ ...f, ...amountFields(0) })) }}>
                        Clear
                      </button>
                    </div>
                    <span className="text-[#666]">
                      {picked.size} selected · <b className="text-[#2563eb]">{fmtCurrency(pickedTotal)}</b> ex GST
                    </span>
                  </div>
                  <div className="max-h-56 overflow-y-auto">
                    {lines.map(l => (
                      <label key={l.id}
                        className={`flex items-center gap-2 px-2.5 py-1.5 text-[11px] border-t border-black/[0.06] cursor-pointer ${l.billed ? 'bg-[#fafaf8]' : 'hover:bg-[#f8f8f6]'}`}>
                        <input type="checkbox" checked={picked.has(l.id)} onChange={() => togglePick(l.id)}
                          className="w-4 h-4 accent-blue-600 shrink-0" />
                        <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-semibold shrink-0 ${
                          l.kind === 'labour' ? 'bg-[#dbeafe] text-[#1e40af]' : 'bg-[#f3e8ff] text-[#6b21a8]'}`}>
                          {l.kind === 'labour' ? 'Labour' : 'Material'}
                        </span>
                        <span className="text-[#666] whitespace-nowrap">{fmtDate(l.date)}</span>
                        <span className="flex-1 truncate">{l.description}</span>
                        {l.billed && (
                          <span className="text-[9px] text-[#b45309] whitespace-nowrap"
                            title={`Already on invoice ${l.billedOn ?? ''}`}>
                            invoiced {l.billedOn ? `· ${l.billedOn}` : ''}
                          </span>
                        )}
                        <span className="font-mono whitespace-nowrap">{fmtCurrency(l.amountExGST)}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">Detail on the invoice</label>
            <select value={form.extra?.pdf_detail ?? 'itemised'}
              onChange={e => setExtra('pdf_detail', e.target.value === 'itemised' ? '' : e.target.value)}
              className="w-full bg-white border border-black/20 rounded-lg px-3 py-2 text-[13px] focus:outline-none focus:ring-1 focus:ring-blue-500">
              {INVOICE_DETAIL.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
          </div>
          <Input label="Amount ex GST ($)" type="number" value={form.agreed_ex_gst || ''}
            onChange={fld('agreed_ex_gst')} min={0}
            readOnly={invMode === 'written' || (invMode === 'lines' && !!form.job_id)}
            className={invMode === 'written' || (invMode === 'lines' && !!form.job_id) ? 'opacity-60 cursor-not-allowed' : undefined} />
          <Input label="GST ($)" type="number" value={form.gst || ''} readOnly className="opacity-60 cursor-not-allowed" />
          <Input label="Total inc GST ($)" type="number" value={form.total_inc_gst || ''} readOnly className="opacity-60 cursor-not-allowed" />
          <Input label="Amount received ($)" type="number" value={form.received || ''} onChange={e => {
            const received = parseFloat(e.target.value) || 0
            const paid = received >= (form.total_inc_gst || 0)
            // No today() default here either — the "Date paid" field below is
            // the entry point, and this fires on every keystroke so it must not prompt.
            setForm(prev => ({ ...prev, received, manual_paid: paid, date_paid: prev.date_paid }))
          }} min={0} />
          <Input label="Date paid" type="date" value={form.date_paid || ''} onChange={fld('date_paid')} />
          <Input label="Deposit ($)" type="number" value={form.deposit || ''} onChange={e => set('deposit', parseFloat(e.target.value) || 0)} />
          <Input label="Deposit date" type="date" value={form.deposit_date || ''} onChange={fld('deposit_date')} />
          <div className="col-span-2 flex items-center gap-2">
            <input type="checkbox" id="manual-paid" checked={!!form.manual_paid} onChange={e => set('manual_paid', e.target.checked)}
              className="w-4 h-4 accent-blue-600" />
            <label htmlFor="manual-paid" className="text-[13px] text-gray-600">Mark as paid (override)</label>
          </div>

          {/* Part on the books, part in cash.
              The invoice keeps its own three columns — those are what every
              tax figure in the app reads — and the cash sits beside them as
              an ex-GST figure with no GST, because there is no tax invoice
              for it to appear on. The job counts both halves as billed. */}
          {!form.extra?.off_books && (
            <div className="col-span-2 rounded-lg border px-3 py-2"
              style={cashPartEx(form) > 0
                ? { borderColor: '#fbbf24', background: '#fffbeb' }
                : { borderColor: 'rgba(0,0,0,.12)' }}>
              <div className="flex items-end gap-2 flex-wrap">
                <div className="flex-1 min-w-[140px]">
                  {/* Its own string state while being typed. Rendering the
                      parsed number back into the box fights the typing: "0."
                      and a half-typed "3" both parse to something that is not
                      what is on screen, and the caret jumps. */}
                  <Input label="Of this, in cash — ex GST ($)" type="number" min={0}
                    value={cashText}
                    onChange={e => {
                      const raw = e.target.value
                      setCashText(raw)
                      // The total being billed stays put: cash comes out of
                      // the invoice rather than being added on top of it.
                      setForm(prev => {
                        const split = applyCash(
                          Number(prev.agreed_ex_gst) || 0, cashPartEx(prev), parseFloat(raw) || 0)
                        const extra = { ...(prev.extra ?? {}) }
                        if (split.cashEx > 0) extra.cash_part_ex = split.cashEx
                        else delete extra.cash_part_ex
                        return { ...prev, ...amountFields(split.invoiceEx, prev.job_id), extra }
                      })
                    }} />
                </div>
                <div className="text-[11px] text-[#666] pb-2">
                  Billed on this job:{' '}
                  <strong className="text-gray-900">{fmtCurrency(billedIncGST(form))}</strong>
                </div>
              </div>
              {hasCashPart(form) ? (
                <div className="text-[11px] text-[#92400e] mt-1 leading-snug">
                  The client is invoiced {fmtCurrency(form.total_inc_gst || 0)} and that is all the
                  invoice document shows. {fmtCurrency(cashPartEx(form))} is recorded as cash: no GST,
                  off the BAS and out of taxable income, and counted as taken rather than owing.
                  Raising the cash takes it out of the invoice, not off the job.
                  The document prints as a single line for the invoiced amount, since itemised
                  lines would add back to the whole and put the cash on a tax invoice.
                </div>
              ) : (
                <div className="text-[11px] text-[#666] mt-1">
                  Leave at nothing for an ordinary invoice. Enter a figure to bill part of this
                  amount on the books and take the rest in cash.
                </div>
              )}
            </div>
          )}

          {/* Declared cash: out of the BAS, out of taxable income, and still
              on the after-tax total, because the money arrived. Ticked by
              hand and never inferred from a payment — somebody paying $500
              cash towards a $5,000 invoice must not take the whole $5,000
              out of the BAS. */}
          <div className="col-span-2 rounded-lg border px-3 py-2"
            style={form.extra?.off_books
              ? { borderColor: '#86efac', background: '#f0fdf4' }
              : { borderColor: 'rgba(0,0,0,.12)' }}>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={!!form.extra?.off_books}
                onChange={e => {
                  // The whole invoice being cash and part of it being cash are
                  // two answers to one question. Ticking this puts the split
                  // back into the amount, so the figure is whole again.
                  if (e.target.checked && cashPartEx(form) > 0) {
                    const total = (Number(form.agreed_ex_gst) || 0) + cashPartEx(form)
                    setCashText('')
                    setForm(prev => {
                      const extra = { ...(prev.extra ?? {}) }
                      delete extra.cash_part_ex
                      return { ...prev, ...amountFields(total, prev.job_id), extra: { ...extra, off_books: true } }
                    })
                    return
                  }
                  setExtra('off_books', e.target.checked ? true : '')
                }}
                className="w-4 h-4 accent-green-600" />
              <span className="text-[13px] font-medium text-gray-900">Cash — off the books</span>
            </label>
            {form.extra?.off_books ? (
              <div className="text-[11px] text-[#166534] mt-1">
                Not on the BAS, not in taxable income, and no GST collected on it. It still counts
                on the Tax page&rsquo;s total after tax, because the money arrived.
                {(form.gst || 0) > 0 && (
                  <div className="text-[#92400e] mt-1">
                    This invoice records {fmtCurrency(form.gst)} of GST. An off-the-books sale should
                    carry none — clear the GST, or untick this if you did give the client a tax invoice.
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[11px] text-[#666] mt-1">
                Leave this alone for an ordinary invoice. A cash PAYMENT on a declared invoice does
                not make the sale disappear; this is for work that was never declared at all.
              </div>
            )}
          </div>
          <TextArea label="Description / notes" value={form.notes || ''} onChange={fld('notes')} wrapperClassName="col-span-2" />
        </div>

        <div className="flex justify-between mt-5 pt-4 border-t border-black/10">
          <div>{selectedId && <button onClick={handleDelete} className="flex items-center gap-1.5 text-[13px] text-red-500 hover:text-red-700"><Trash2 size={14} /> Delete</button>}</div>
          <div className="flex gap-2">
            <button onClick={() => setModalOpen(false)} className="text-[13px] px-4 py-2 rounded-lg bg-[#f5f4f0] text-gray-600 hover:bg-gray-200 border border-black/10">Cancel</button>
            <button onClick={handleSave} disabled={saving}
              className="flex items-center gap-1.5 text-[13px] px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50">
              {saving && <Loader2 size={13} className="animate-spin" />} Save
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}

// ── V16 _renderJobFinancialSummary() ─────────────────────────
function JobFinancialSummary({
  jobs, invoices, paySchedules, labour, materials, variations, markupPct,
  onMarkPaid, onCash, onPreview, onNewInvoice,
}: {
  jobs: any[]; invoices: Invoice[]; paySchedules: any[]
  labour: any[]; materials: any[]; variations: any[]; markupPct: number
  onMarkPaid: (inv: Invoice) => void; onCash: (inv: Invoice) => void
  onPreview: (inv: Invoice) => void
  onNewInvoice: (j: any, b: JobBilling, milestoneIndex?: number) => void
}) {
  const [q, setQ] = useState('')
  const [stage, setStage] = useState<BillingStage | 'all'>('all')

  const active = jobs.filter(j =>
    invoices.some(i => i.job_id === j.id) ||
    ['Accepted', 'Booked'].includes(j.quote_status) ||
    ['In Progress', 'Scheduled', 'Not Started', 'Hourly Rate Accepted'].includes(j.status)
  ).sort((a, b) => (a.id || '').localeCompare(b.id || ''))

  // Worked out once per job so the filter and the cards agree, and so the
  // arithmetic is not repeated for every render of every card.
  const billingByJob = useMemo(() => {
    const m = new Map<string, JobBilling>()
    active.forEach(j => m.set(j.id, computeJobBilling({
      job: j, invoices, labour, materials, variations, markupPct,
      paySchedule: paySchedules.find(s => s.id === j.id),
    })))
    return m
  }, [active, invoices, labour, materials, variations, markupPct, paySchedules])

  // Same matcher as the job picker, so a number, client or street finds it.
  const jobsToShow = active.filter(j => {
    if (!matchesJob(j, q)) return false
    if (stage === 'all') return true
    const b = billingByJob.get(j.id)
    return !!b && billingStage(b) === stage
  })

  if (!active.length) return (
    <Card className="text-center py-8 text-[#666]">No active or invoiced jobs yet.</Card>
  )

  const Tile = ({ label, value, valueColor, sub, subColor, borderColor }: {
    label: string; value: string; valueColor: string; sub?: string; subColor?: string; borderColor?: string
  }) => (
    <div className="bg-[#f5f4f0] rounded-[7px] px-2.5 py-2 text-center"
      style={{ border: `1px solid ${borderColor ?? 'rgba(0,0,0,.12)'}` }}>
      <div className="text-[9px] font-bold uppercase text-[#666] tracking-wider mb-1">{label}</div>
      <div className="font-mono text-[15px] font-bold" style={{ color: valueColor }}>{value}</div>
      {sub && <div className="text-[9px]" style={{ color: subColor ?? '#999' }}>{sub}</div>}
    </div>
  )

  return (
    <>
      <div className="flex items-center gap-2 mb-2.5 flex-wrap">
        <div className="relative">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#999]" />
          <input value={q} onChange={e => setQ(e.target.value)}
            placeholder="Search job number, client or address…"
            className="w-72 max-w-full pl-8 pr-7 py-2 text-[13px] bg-white border border-black/20 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500" />
          {q && (
            <button onClick={() => setQ('')} title="Clear"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#999] hover:text-[#c0392b]">
              <X size={13} />
            </button>
          )}
        </div>
        <div className="flex gap-1 bg-gray-50 p-1 rounded-lg">
          {BILLING_STAGES.map(st => {
            const n = st.id === 'all'
              ? active.length
              : active.filter(j => { const b = billingByJob.get(j.id); return !!b && billingStage(b) === st.id }).length
            return (
              <button key={st.id} onClick={() => setStage(st.id)}
                className={`text-xs px-2.5 py-1.5 rounded-md font-medium whitespace-nowrap ${
                  stage === st.id ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-900'}`}>
                {st.label} <span className="text-[#999]">{n}</span>
              </button>
            )
          })}
        </div>
        <span className="text-[11px] text-[#666]">
          {jobsToShow.length === active.length
            ? `${active.length} job${active.length !== 1 ? 's' : ''}`
            : `${jobsToShow.length} of ${active.length} jobs`}
        </span>
      </div>

      {jobsToShow.length === 0 && (
        <Card className="text-center py-8 text-[#666]">
          {q ? <>No job matches “{q}”{stage !== 'all' ? ' in this filter' : ''}.</>
             : <>No jobs are {BILLING_STAGES.find(x => x.id === stage)?.label.toLowerCase()}.</>}
        </Card>
      )}

      <div className="text-[11px] text-[#666] mb-2.5 flex items-center gap-1">
        <Info size={12} /> Shows all active, accepted, and invoiced jobs. Fixed-price jobs are measured
        against the agreed price plus approved variations; hourly and estimate jobs against the labour
        and materials logged so far. Left to invoice = that figure minus what you have already invoiced.
      </div>
      {jobsToShow.map(j => {
        const b = billingByJob.get(j.id)!
        const invs = b.invoices
        const isEstimate = b.basis === 'actuals'
        const jobValueIncGST = b.billableToDateIncGST
        const totalInvoiced = b.invoicedIncGST
        const totalReceived = b.receivedIncGST
        const cashReceived = b.cashReceivedIncGST
        const totalOwed = b.owedIncGST
        const leftToInvoice = b.leftToInvoiceIncGST
        const invoicePct = b.invoicePct
        const paidPct = b.paidPct
        // The deposit used to have its own tile; it is the first milestone chip now.

        return (
          <Card key={j.id} className="px-4 py-3.5 mb-2.5">
            <div className="flex justify-between items-start flex-wrap gap-2 mb-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <JobLink id={j.id} className="text-[13px] font-bold text-[#2563eb]" />
                  <span className="text-sm font-bold">{j.client}</span>
                  {j.address && (
                    <span className="text-[11px] text-[#666] inline-flex items-center gap-0.5">
                      <MapPin size={10} /> {j.address.split(',')[0]}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[#666] mt-1">
                  {j.job_desc || j.type || ''} ·{' '}
                  {isEstimate
                    ? <span className="text-[#d97706] font-semibold">Estimate / Hourly</span>
                    : <span className="text-[#0369a1] font-semibold">Fixed price</span>}
                </div>
              </div>
              <button onClick={() => onNewInvoice(j, b)}
                className="flex items-center gap-1 px-2.5 py-1 text-[11px] bg-blue-600 text-white rounded-lg hover:bg-blue-700">
                <Plus size={11} /> New Invoice
              </button>
            </div>

            <div className="grid gap-2 mb-3" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(130px,1fr))' }}>
              <Tile label={isEstimate ? 'Billable to Date' : 'Job Value'}
                value={jobValueIncGST ? fmtCurrency(jobValueIncGST) : '—'} valueColor="#2563eb" sub="inc GST" />
              <Tile label="Invoiced" value={fmtCurrency(totalInvoiced)} valueColor="#1d4ed8" sub={`${invs.length} invoice${invs.length !== 1 ? 's' : ''}`} />
              <Tile label="Received" value={fmtCurrency(totalReceived)} valueColor="#16a34a"
                sub={cashReceived ? `💵 ${fmtCurrency(cashReceived)} cash` : undefined} subColor="#92400e" />
              <Tile label="Outstanding" value={totalOwed > 0 ? fmtCurrency(totalOwed) : 'Paid ✓'}
                valueColor={totalOwed > 0 ? '#dc2626' : '#16a34a'} sub="left to pay"
                borderColor={totalOwed > 0 ? '#fca5a5' : undefined} />
              {b.hasValue && (
                <Tile label="Left to Invoice"
                  value={leftToInvoice > 0 ? fmtCurrency(leftToInvoice) : 'Done ✓'}
                  valueColor={leftToInvoice > 0 ? '#d97706' : '#16a34a'}
                  sub={`of ${fmtCurrency(jobValueIncGST)}`}
                  borderColor={leftToInvoice > 0 ? '#fde68a' : undefined} />
              )}
              {b.overBilledIncGST > 0 && (
                <Tile label="Over-billed" value={fmtCurrency(b.overBilledIncGST)} valueColor="#dc2626"
                  sub="invoiced beyond billable" subColor="#dc2626" borderColor="#fca5a5" />
              )}
            </div>

            {isEstimate && b.billableToDateExGST > 0 && (
              <div className="text-[10px] text-[#666] mb-2">{billingBreakdown(b)}</div>
            )}

            <div className="text-[10px] mb-2">
              {b.invoicedUpTo
                ? <span className="text-[#666]">Invoiced up to <b>{fmtDate(b.invoicedUpTo)}</b></span>
                : <span className="text-[#999]">No invoice records the period it covers yet</span>}
              {unbilledSummary(b) && (
                <span className="text-[#b45309]"> · {unbilledSummary(b)}</span>
              )}
            </div>

            {b.milestones.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2">
                {b.milestones.map(m => (
                  <div key={m.index}
                    className={`flex items-center gap-1.5 text-[10px] rounded-full pl-2 pr-1 py-0.5 border ${
                      m.status === 'paid' ? 'bg-[#dcfce7] border-[#86efac] text-[#166534]'
                      : m.status === 'invoiced' ? 'bg-[#dbeafe] border-[#93c5fd] text-[#1e40af]'
                      : 'bg-[#f5f4f0] border-black/[0.12] text-[#5f5e5a]'}`}>
                    <span className="font-semibold">{m.label}</span>
                    <span className="font-mono">{fmtCurrency(m.amount)}</span>
                    {m.mismatch && (
                      <span className="text-[#b45309]"
                        title="Ticked received on the Payments page, but no settled invoice is linked">check</span>
                    )}
                    {m.status === 'unbilled' && (
                      <button
                        onClick={() => onNewInvoice(j, b, m.index)}
                        className="px-1.5 py-0.5 rounded-full bg-blue-600 text-white hover:bg-blue-700">
                        Invoice
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {jobValueIncGST > 0 && (
              <>
                <div className="mb-2">
                  <div className="flex justify-between text-[10px] text-[#666] mb-1">
                    <span>Invoiced ({invoicePct.toFixed(0)}%)</span>
                    <span>{fmtCurrency(totalInvoiced)} of {fmtCurrency(jobValueIncGST)}</span>
                  </div>
                  <div className="h-1.5 bg-black/[0.12] rounded-[3px] overflow-hidden">
                    <div className="h-full bg-[#1d4ed8] rounded-[3px] transition-all" style={{ width: `${invoicePct}%` }} />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-[10px] text-[#666] mb-1">
                    <span>Paid ({paidPct.toFixed(0)}%)</span>
                    <span>{fmtCurrency(totalReceived)} of {fmtCurrency(totalInvoiced)}</span>
                  </div>
                  <div className="h-1.5 bg-black/[0.12] rounded-[3px] overflow-hidden">
                    <div className="h-full bg-[#16a34a] rounded-[3px] transition-all" style={{ width: `${paidPct}%` }} />
                  </div>
                </div>
              </>
            )}

            {invs.length ? (
              <div className="mt-2.5 border-t border-black/[0.12] pt-2">
                <div className="text-[10px] font-bold uppercase text-[#666] mb-1.5 tracking-wider">Invoices</div>
                {invs.map((inv, idx) => {
                  const ist = invStatus(inv), cash = cashOf(inv)
                  return (
                    <div key={inv.id} className="flex items-center gap-2 py-1.5 border-b border-black/[0.05] flex-wrap">
                      <span className="text-[11px] font-mono text-[#666] min-w-[60px]">{inv.id || `INV-${idx}`}</span>
                      <span className="flex-1 text-xs min-w-[100px]">{inv.notes || ''}</span>
                      <span className="text-xs font-mono font-semibold">{fmtCurrency(inv.total_inc_gst)}</span>
                      {cash > 0 && <span className="text-[10px] bg-[#fef3c7] text-[#92400e] rounded px-1.5 py-px">💵 {fmtCurrency(cash)}</span>}
                      <IBadge s={ist} />
                      {ist !== 'Paid' && (
                        <button onClick={() => onMarkPaid(inv)}
                          className="text-[10px] px-1.5 py-1 rounded-md bg-[#dcfce7] text-[#166534] border border-[#dcfce7] hover:brightness-95">✓ Paid</button>
                      )}
                      <button onClick={() => onCash(inv)}
                        className="text-[10px] px-1.5 py-1 rounded-md bg-[#fef3c7] text-[#92400e] border border-[#fde68a] hover:brightness-95">💵 Cash</button>
                      <button onClick={() => onPreview(inv)}
                        className="text-[10px] px-1.5 py-1 rounded-md bg-white border border-black/20 hover:bg-[#f5f4f0]"><FileText size={11} /></button>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="mt-2.5 text-xs text-[#666] text-center py-2">No invoices yet for this job.</div>
            )}
          </Card>
        )
      })}
    </>
  )
}

// ── Invoice print HTML — V16 _renderInvPreview() ─────────────
const money0 = (v: any) => '$' + Number(v || 0).toLocaleString('en-AU', { maximumFractionDigits: 0 })
const money2 = (v: any) => '$' + Number(v || 0).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const esc = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// V16 _buildInvTable()
/** How much detail the printed invoice shows. */
export type InvoiceDetail = 'itemised' | 'totals' | 'single'
export const INVOICE_DETAIL: { id: InvoiceDetail; label: string }[] = [
  { id: 'itemised', label: 'Every line' },
  { id: 'totals',   label: 'Labour and materials totals' },
  { id: 'single',   label: 'One line' },
]

type PdfLine = { qty: number | string; description: string; unit: string; unitPrice: number; amount: number }

function buildInvTable(inv: Invoice, collapsed: boolean) {
  const stored = inv.extra?.line_items
  const rawItems: any[] = Array.isArray(stored) && stored.length
    ? stored
    : [{ qty: 1, description: inv.notes || 'Painting services', unitPrice: inv.agreed_ex_gst || 0, amount: inv.agreed_ex_gst || 0 }]

  // total_ex_gst is what the line picker and the AI scanner both write;
  // totalExGST and total are the V16 spellings. Missing it here silently
  // printed every picked line as $0 while the invoice total stayed correct.
  const amountOf = (li: any) =>
    Number(li.amount ?? li.total_ex_gst ?? li.totalExGST ?? li.total ?? 0) || 0

  const normItems: PdfLine[] = rawItems.map(li => ({
    qty: li.qty || 1,
    description: li.description || li.desc || 'Painting services',
    unit: li.unit && isNaN(Number(li.unit)) ? li.unit : 'lot',
    unitPrice: li.unitPrice !== undefined ? li.unitPrice : amountOf(li) / (Number(li.qty) || 1),
    amount: amountOf(li),
  }))

  const sum = (rows: any[]) => Math.round(rows.reduce((s, l) => s + amountOf(l), 0) * 100) / 100
  const detail: InvoiceDetail = collapsed ? 'single' : (inv.extra?.pdf_detail ?? 'itemised')

  let lineItems: PdfLine[]
  // A split invoice prints as one line for the invoiced amount, whatever
  // detail was chosen. The stored lines total the whole job including the
  // cash half: itemised on a tax invoice, they would put the cash on the
  // document and leave the lines disagreeing with the total.
  if (cashPartEx(inv) > 0) {
    const ex = Number(inv.agreed_ex_gst) || 0
    lineItems = [{ qty: 1, description: inv.notes || 'Painting services', unit: 'lot', unitPrice: ex, amount: ex }]
  } else if (detail === 'single') {
    const total = sum(rawItems)
    lineItems = [{ qty: 1, description: inv.notes || 'Painting services', unit: 'lot', unitPrice: total, amount: total }]
  } else if (detail === 'totals') {
    // Group by the kind recorded when the lines were picked. Anything without
    // one — a manual invoice, or a scan — keeps its own row rather than being
    // lumped somewhere it does not belong.
    const labour = rawItems.filter(l => l.kind === 'labour')
    const mats   = rawItems.filter(l => l.kind === 'material')
    const rest   = rawItems.filter(l => l.kind !== 'labour' && l.kind !== 'material')
    lineItems = []
    if (labour.length) {
      const hrs = Math.round(labour.reduce((s, l) => s + (Number(l.hours) || 0), 0) * 100) / 100
      const amt = sum(labour)
      lineItems.push({
        qty: hrs || 1,
        description: 'Labour — painting services',
        unit: hrs ? 'hrs' : 'lot',
        unitPrice: hrs ? Math.round((amt / hrs) * 100) / 100 : amt,
        amount: amt,
      })
    }
    if (mats.length) {
      const amt = sum(mats)
      lineItems.push({ qty: 1, description: 'Materials and consumables', unit: 'lot', unitPrice: amt, amount: amt })
    }
    rest.forEach(l => lineItems.push(normItems[rawItems.indexOf(l)]))
  } else {
    lineItems = normItems
  }

  return {
    lineItems,
    emptyRows: Math.max(0, 5 - lineItems.length),
    ex: Number(inv.agreed_ex_gst || 0),
    inc: Number(inv.total_inc_gst || 0),
    owed: calcOwed(inv),
  }
}

function buildInvoiceHTML(inv: Invoice, biz?: any, collapsed = false): string {
  const dateStr = new Date(inv.date || Date.now())
    .toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: '2-digit' })
    .replace(/ /g, '-')
  const { lineItems, emptyRows, ex, inc, owed } = buildInvTable(inv, collapsed)
  const origin = window.location.origin

  const cell = 'border:1.5px solid #111;padding:3px 8px'
  const rowsHtml = lineItems.map((li: any) => `<tr>
    <td style="height:24px;${cell};text-align:center">${esc(li.qty || 1)}</td>
    <td style="height:24px;${cell}">${esc(li.description)}</td>
    <td style="height:24px;${cell};text-align:center;color:#555;font-size:12px">${esc(li.unit)}</td>
    <td style="height:24px;${cell};text-align:right">${money0(li.unitPrice)}</td>
    <td style="height:24px;${cell};text-align:right;background:#efefef">${money0(li.amount)}</td>
  </tr>`).join('')

  const emptyHtml = Array(emptyRows).fill(
    `<tr>${Array(4).fill(`<td style="height:28px;${cell}">&nbsp;</td>`).join('')}<td style="height:28px;${cell};background:#efefef"></td></tr>`
  ).join('')

  const th = 'background:#f0f0f0;border:1.5px solid #111;padding:4px 8px;text-align:center;font-weight:700'
  const tf = 'border:1.5px solid #111;background:#f0f0f0;padding:5px 8px;font-weight:700'
  const totalRow = (label: string, value: string) =>
    `<tr><td colspan="3" style="border:none"></td><td style="${tf};text-align:center">${label}</td><td style="${tf};text-align:right">${value}</td></tr>`

  const bsb = biz?.bsb || '067 873'
  const acc = biz?.account_no || '2252 1951'

  const page = `<div id="inv-prev" class="np-invoice-sample" style="background:#fff;width:794px;min-height:1123px;margin:0 auto;padding:92px 78px 50px;font-family:Arial,Helvetica,sans-serif;color:#111;font-size:14px;line-height:1.25">
  <div style="display:grid;grid-template-columns:1fr 1fr;align-items:end;border-bottom:2px solid #111;padding-bottom:8px">
    <div><img src="${origin}/np-logo.png" alt="Northern Painters" style="width:300px;height:auto;display:block"></div>
    <div style="text-align:right;font-size:38px;font-weight:400;letter-spacing:1.5px;line-height:1;padding-bottom:4px">TAX INVOICE</div>
  </div>
  <div style="display:grid;grid-template-columns:70px 1fr 70px 130px;align-items:center;margin:4px 0 30px;font-size:16px">
    <div style="font-weight:700">To:</div><div>${esc(inv.client)}</div>
    <div style="font-weight:700;text-align:left">Date:</div><div style="text-align:right">${dateStr}</div>
  </div>
  <table style="width:100%;border-collapse:collapse;font-size:15px;margin-bottom:62px;table-layout:fixed">
    <thead><tr>
      <th style="width:60px;${th}">Qty</th>
      <th style="${th}">Description</th>
      <th style="width:70px;${th}">Unit</th>
      <th style="width:140px;${th}">Unit Price</th>
      <th style="width:130px;${th}">Line Total</th>
    </tr></thead>
    <tbody>${rowsHtml}${emptyHtml}</tbody>
    <tfoot>
      ${totalRow('Total (exc GST)', money2(ex))}
      ${totalRow('Total (inc GST)', money2(inc))}
      ${(inv.received || 0) > 0 && owed > 0 ? totalRow('Balance owing', money2(owed)) : ''}
    </tfoot>
  </table>
  <div style="display:grid;grid-template-columns:1fr 260px;align-items:start;margin-top:14px">
    <div style="font-size:16px;line-height:1.7;padding-top:26px">
      <div style="font-size:17px;margin-bottom:8px">Payment Details</div>
      <div style="padding-left:54px;color:#555">BSB&nbsp; ${esc(bsb)}</div>
      <div style="padding-left:54px;color:#555">Acc&nbsp; ${esc(acc)}</div>
    </div>
    <div style="text-align:center"><img src="${origin}/ft-logo.png" alt="NSW Fair Trading Licensed Contractor" style="width:220px;height:auto;display:inline-block"></div>
  </div>
  <div style="text-align:center;font-size:17px;line-height:1.3;margin-top:34px">
    This is a payment claim made under the Building and<br>
    construction Industry Security of Payment Act 1999 NSW
  </div>
</div>`

  const safe = (v: string) => (v || '').replace(/[\/:*?"<>|]/g, '').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '')
  const title = 'Invoice' + (inv.id ? '_' + safe(inv.id) : '') + (inv.client ? '_' + safe(inv.client) : '')

  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${title}</title><style>
*{box-sizing:border-box;margin:0;padding:0}
@page{size:A4 portrait;margin:0}
body{font-family:Arial,Helvetica,sans-serif;background:#fff;color:#111}
@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}button{display:none}}
</style></head><body>${page}</body></html>`
}
