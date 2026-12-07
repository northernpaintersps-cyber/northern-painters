// What has been invoiced on a job, and what is still to bill.
//
// Two bases, chosen from the job's terms:
//   fixed   — the agreed contract sum plus approved variations
//   actuals — logged billable labour plus materials at cost + markup
//
// A fixed-price job is billed against what was agreed regardless of what the
// work actually cost. An hourly or estimate job has no contract sum, so the
// only honest answer is what has been logged so far.
//
// Everything here is ex GST internally and converted once at the edges: labour,
// materials, variations and the agreed price are all stored ex GST, and only
// invoices carry an inc-GST total.
//
// Pure — no hooks, no Supabase — so the arithmetic can be checked without
// running the app.

import {
  jobGstRate, isCashJob, invIncGST, invExGST, calcOwed,
  labBillable, labCost, isBillableLabour,
  matCost, isBillableMaterial,
  parseMilestones, type Milestone,
} from './utils'
import { billedExGST, billedIncGST, cashPartEx, cashPartTotal } from './cashSplit'
import { invoiceForMilestone, milestoneStanding, type MilestoneStatus } from './scheduled'

export type BillingBasis = 'fixed' | 'actuals'

type Row = Record<string, any>

export type { MilestoneStatus }

export interface MilestoneView extends Milestone {
  index: number
  invoice: Row | null
  status: MilestoneStatus
  /** Ticked received by hand, but the invoice that answers for it is not
   *  settled. The invoice wins; this says the two disagree. */
  mismatch: boolean
}

/** Work logged on the job that no invoice period covers yet. */
export interface UnbilledWork {
  labourCount: number
  materialCount: number
  valueExGST: number
  valueIncGST: number
  /** Earliest and latest date among those entries, '' when none. */
  fromDate: string
  toDate: string
  /** True when an entry carries no date at all, so it cannot be placed. */
  hasUndated: boolean
}

export interface JobBilling {
  basis: BillingBasis
  /** True when the job is off the books, so its figures carry no GST. */
  cash: boolean

  contractExGST: number          // fixed basis only, else 0
  variationsExGST: number
  labourBillableExGST: number    // actuals basis only, else 0
  materialsBillableExGST: number // actuals basis only, else 0 — includes markup
  materialsMarkupExGST: number   // the markup portion, shown separately

  billableToDateExGST: number
  billableToDateIncGST: number

  invoicedIncGST: number
  invoicedExGST: number
  receivedIncGST: number
  cashReceivedIncGST: number
  /** Of what has been billed, how much was taken in cash and is off the books. */
  cashPartExGST: number
  owedIncGST: number

  leftToInvoiceIncGST: number
  /** Invoiced beyond what is billable — shown rather than a negative remainder. */
  overBilledIncGST: number
  invoicePct: number
  paidPct: number

  /** Latest extra.covers_to across this job's invoices — how far the billing
   *  has been carried. Null when no invoice records a period. */
  invoicedUpTo: string | null
  unbilled: UnbilledWork

  invoices: Row[]
  milestones: MilestoneView[]
  /** False when there is nothing to measure against; suppresses tiles and bars. */
  hasValue: boolean
}

/** Matches the test the Invoices page has always used, so no job reclassifies. */
export function billingBasis(job: Row | undefined): BillingBasis {
  const terms = (job?.terms || '').toLowerCase()
  return terms.includes('hourly') || terms.includes('estimate') ? 'actuals' : 'fixed'
}

/**
 * What a job is worth, which depends on how it is being billed.
 *
 * A fixed-price job is worth the agreed sum however many hours it takes. An
 * hourly or estimate job has no agreed sum — it is worth the work logged
 * against it, at charge rates. Judging the second kind against
 * `agreed_ex_gst`, which is zero or a rough guess, reported a margin of
 * nothing or of minus everything it had cost.
 *
 * Approved add-ons count on either basis. Pending ones do not: nobody has
 * agreed to pay for them yet.
 */
export function jobValue(input: {
  job: Row
  labour?: Row[]
  materials?: Row[]
  variations?: Row[]
  markupPct?: number
}): {
  basis: BillingBasis
  /** What the job is worth, ex GST. */
  revenueExGST: number
  /** What to call it on screen, since it means two different things. */
  label: string
  contractExGST: number
  labourBillableExGST: number
  materialsBillableExGST: number
  materialsMarkupExGST: number
  variationsExGST: number
} {
  const { job } = input
  const markupPct = input.markupPct ?? 0
  const basis = billingBasis(job)

  const variationsExGST = (input.variations ?? [])
    .filter(v => v.var_status === 'Approved')
    .reduce((s, v) => s + (v.amount_ex_gst || 0), 0)

  let contractExGST = 0
  let labourBillableExGST = 0
  let materialsBillableExGST = 0
  let materialsMarkupExGST = 0

  if (basis === 'fixed') {
    contractExGST = job?.agreed_ex_gst || job?.quote_ex_gst || 0
  } else {
    labourBillableExGST = (input.labour ?? [])
      .filter(isBillableLabour)
      .reduce((s, l) => s + labBillable(l), 0)
    const matCostExGST = (input.materials ?? [])
      .filter(isBillableMaterial)
      .reduce((s, m) => s + matCost(m), 0)
    materialsMarkupExGST = matCostExGST * (markupPct / 100)
    materialsBillableExGST = matCostExGST + materialsMarkupExGST
  }

  return {
    basis,
    revenueExGST: basis === 'fixed'
      ? contractExGST + variationsExGST
      : labourBillableExGST + materialsBillableExGST + variationsExGST,
    label: basis === 'fixed' ? 'Agreed price' : 'Billable to date',
    contractExGST, labourBillableExGST, materialsBillableExGST,
    materialsMarkupExGST, variationsExGST,
  }
}

/**
 * A job's profit, for the pages that list many of them.
 *
 * Revenue is what the job is worth on its own basis; cost is what the work
 * has actually taken out. The two cover the same period — logged work is in
 * both, invoiced or not — which is what makes the margin mean something
 * mid-job. Money invoiced and money received are separate questions and are
 * not this.
 *
 * `margin` is null rather than 0 when there is nothing to measure against,
 * so "no figures yet" and "made nothing" stay different on screen.
 */
export function jobProfit(input: {
  job: Row
  labour?: Row[]
  materials?: Row[]
  variations?: Row[]
  markupPct?: number
}): {
  basis: BillingBasis
  label: string
  revenueExGST: number
  labourCostExGST: number
  materialCostExGST: number
  costExGST: number
  grossProfit: number
  margin: number | null
} {
  const value = jobValue(input)
  const labourCostExGST = (input.labour ?? []).reduce((s, l) => s + labCost(l), 0)
  const materialCostExGST = (input.materials ?? []).reduce((s, m) => s + matCost(m), 0)
  const costExGST = labourCostExGST + materialCostExGST
  return {
    basis: value.basis,
    label: value.label,
    revenueExGST: value.revenueExGST,
    labourCostExGST, materialCostExGST, costExGST,
    grossProfit: value.revenueExGST - costExGST,
    margin: value.revenueExGST > 0
      ? ((value.revenueExGST - costExGST) / value.revenueExGST) * 100
      : null,
  }
}

/** Rows grouped by job, so a list page filters its tables once and not per job. */
export function byJob<T extends Row>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const r of rows) {
    const id = String(r?.job_id ?? '')
    if (!id) continue
    const list = out.get(id)
    if (list) list.push(r); else out.set(id, [r])
  }
  return out
}

export function computeJobBilling(input: {
  job: Row
  invoices: Row[]
  labour?: Row[]
  materials?: Row[]
  variations?: Row[]
  paySchedule?: Row | null
  markupPct?: number
}): JobBilling {
  const { job, paySchedule } = input
  const markupPct = input.markupPct ?? 0
  const jobId = job?.id

  const invoices = (input.invoices ?? []).filter(i => i.job_id === jobId)
  const labour = (input.labour ?? []).filter(l => l.job_id === jobId)
  const materials = (input.materials ?? []).filter(m => m.job_id === jobId)
  const variations = (input.variations ?? []).filter(v => v.job_id === jobId)

  // What the job is worth, on its own basis. Approved variations are extra
  // agreed work either way — on an hourly job the hours land in labour, but
  // a fixed-price variation is its own sum.
  const {
    basis, contractExGST, labourBillableExGST, materialsBillableExGST,
    materialsMarkupExGST, variationsExGST, revenueExGST: billableToDateExGST,
  } = jobValue({ job, labour, materials, variations, markupPct })
  // A cash job is not invoiced, so no GST is added on top of what was agreed.
  const gstRate = jobGstRate(job)
  const billableToDateIncGST = Math.round(billableToDateExGST * (1 + gstRate) * 100) / 100

  // Billed, not declared: an invoice split part cash has been billed for the
  // whole of it, and the job is not waiting to bill the cash half. The taxable
  // figure is invExGST and stays separate — see cashSplit.
  const invoicedIncGST = invoices.reduce((s, i) => s + billedIncGST(i), 0)
  const invoicedExGST = invoices.reduce((s, i) => s + billedExGST(i), 0)
  // Cash is taken rather than invoiced, so it is in hand the moment it is
  // recorded. Leaving it out would show a settled job as part paid forever.
  const receivedIncGST = invoices.reduce((s, i) => s + (i.received || 0) + cashPartEx(i), 0)
  /** Of what has been billed on this job, how much was taken in cash. */
  const cashPartExGST = cashPartTotal(invoices)
  const cashReceivedIncGST = invoices.reduce((s, i) => s + (i.extra?.cash_received || 0), 0)
  const owedIncGST = invoices.reduce((s, i) => s + calcOwed(i), 0)

  const remainder = billableToDateIncGST - invoicedIncGST
  const leftToInvoiceIncGST = Math.max(0, remainder)
  const overBilledIncGST = Math.max(0, -remainder)

  const hasValue = billableToDateIncGST > 0
  const invoicePct = hasValue ? Math.min(100, (invoicedIncGST / billableToDateIncGST) * 100) : 0
  const paidPct = invoicedIncGST > 0 ? Math.min(100, (receivedIncGST / invoicedIncGST) * 100) : 0

  // How far billing has been carried. Progress claims cover a period, and
  // extra.covers_to is where the last one stopped — the invoice's own date is
  // not the same thing, since a claim raised on the 12th may only cover work to
  // the 5th. Without a recorded period nothing can be said about the cutoff.
  const periods = invoices
    .map(i => i.extra?.covers_to)
    .filter((d): d is string => typeof d === 'string' && !!d)
  const invoicedUpTo = periods.length ? periods.reduce((a, b) => (a > b ? a : b)) : null

  // Two ways a line can already be covered: an invoice names it outright, or it
  // falls inside a period an invoice claims. Lines named on an invoice are the
  // precise record; the period is the fallback for invoices raised before line
  // picking existed. Undated entries count as uncovered — better surfaced than
  // silently assumed billed.
  const alreadyBilled = billedIds(invoices)
  const uncovered = (row: Row, set: Set<string>) =>
    !set.has(String(row.id)) && (!invoicedUpTo || !row.date || row.date > invoicedUpTo)
  const unbilledLabour = labour.filter(l => isBillableLabour(l) && uncovered(l, alreadyBilled.labour))
  const unbilledMaterials = materials.filter(m => isBillableMaterial(m) && uncovered(m, alreadyBilled.materials))
  const unbilledDates = [...unbilledLabour, ...unbilledMaterials]
    .map(r => r.date).filter((d): d is string => typeof d === 'string' && !!d).sort()
  const unbilledMatCost = unbilledMaterials.reduce((s, m) => s + matCost(m), 0)
  const unbilledExGST =
    unbilledLabour.reduce((s, l) => s + labBillable(l), 0)
    + unbilledMatCost * (1 + markupPct / 100)
  const unbilled: UnbilledWork = {
    labourCount: unbilledLabour.length,
    materialCount: unbilledMaterials.length,
    valueExGST: unbilledExGST,
    valueIncGST: Math.round(unbilledExGST * (1 + gstRate) * 100) / 100,
    fromDate: unbilledDates[0] ?? '',
    toDate: unbilledDates[unbilledDates.length - 1] ?? '',
    hasUndated: [...unbilledLabour, ...unbilledMaterials].some(r => !r.date),
  }

  // Where each milestone stands, by the one rule the Payments page and the
  // dashboard also use: a linked invoice decides, an unlinked milestone goes
  // by its hand tick. So a mismatch is only possible on an unlinked one — a
  // linked milestone cannot contradict the invoice that answers for it.
  const milestones: MilestoneView[] = parseMilestones(paySchedule).map((m, index) => {
    const invoice = invoiceForMilestone(invoices, String(jobId ?? ''), index) ?? null
    const standing = milestoneStanding(m, invoice)
    return {
      ...m, index, invoice, status: standing.status,
      received: standing.received, receivedDate: standing.receivedDate,
      mismatch: standing.linked && !!m.received && !standing.received,
    }
  })

  return {
    basis,
    cash: isCashJob(job),
    contractExGST, variationsExGST,
    labourBillableExGST, materialsBillableExGST, materialsMarkupExGST,
    billableToDateExGST, billableToDateIncGST,
    invoicedIncGST, invoicedExGST, receivedIncGST, cashReceivedIncGST, cashPartExGST, owedIncGST,
    leftToInvoiceIncGST, overBilledIncGST, invoicePct, paidPct,
    invoicedUpTo, unbilled,
    invoices, milestones, hasValue,
  }
}

/** One-line audit trail for the actuals basis, e.g. under the headline tile. */
export function billingBreakdown(b: JobBilling): string {
  if (b.basis !== 'actuals') return ''
  const parts = [`${money(b.labourBillableExGST)} labour`]
  if (b.materialsBillableExGST > 0) {
    parts.push(b.materialsMarkupExGST > 0
      ? `${money(b.materialsBillableExGST)} materials (incl. ${money(b.materialsMarkupExGST)} markup)`
      : `${money(b.materialsBillableExGST)} materials`)
  }
  if (b.variationsExGST > 0) parts.push(`${money(b.variationsExGST)} variations`)
  return parts.join(' + ') + ' ex GST'
}

const money = (n: number) => '$' + Math.round(n).toLocaleString('en-AU')

/** "3 labour entries and 2 material purchases since 18 Sep — $640 ex GST". */
export function unbilledSummary(b: JobBilling): string {
  const u = b.unbilled
  const bits: string[] = []
  if (u.labourCount) bits.push(`${u.labourCount} labour ${u.labourCount === 1 ? 'entry' : 'entries'}`)
  if (u.materialCount) bits.push(`${u.materialCount} material ${u.materialCount === 1 ? 'purchase' : 'purchases'}`)
  if (!bits.length) return ''
  const range = u.fromDate && u.toDate
    ? (u.fromDate === u.toDate ? ` on ${shortDate(u.fromDate)}` : ` from ${shortDate(u.fromDate)} to ${shortDate(u.toDate)}`)
    : ''
  return `${bits.join(' and ')}${range} — ${money(u.valueExGST)} ex GST not yet covered`
    + (u.hasUndated ? ' (some entries undated)' : '')
}

const shortDate = (d: string) => {
  const dt = new Date(d)
  return isNaN(dt.getTime()) ? d : dt.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })
}

// ── Invoicing logged work line by line ───────────────────────
// An invoice can be a manually typed amount, or built from the labour and
// materials actually logged against the job. When built that way it records
// which rows it covers in extra.billed_labour / extra.billed_materials, so a
// line is never billed twice and the job can say exactly what is left.

export type BilledLines = { labour: string[]; materials: string[] }

export function billedLinesOf(inv: Row): BilledLines {
  const arr = (v: any) => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : [])
  return { labour: arr(inv?.extra?.billed_labour), materials: arr(inv?.extra?.billed_materials) }
}

/** Every labour and material row already covered by an invoice on this job. */
export function billedIds(invoices: Row[]): { labour: Set<string>; materials: Set<string> } {
  const labour = new Set<string>()
  const materials = new Set<string>()
  invoices.forEach(i => {
    const b = billedLinesOf(i)
    b.labour.forEach(id => labour.add(id))
    b.materials.forEach(id => materials.add(id))
  })
  return { labour, materials }
}

export type InvoiceableLine = {
  kind: 'labour' | 'material'
  id: string
  date: string
  description: string
  /** Labour only — lets the invoice summarise as "Labour — 24 hrs". */
  hours?: number
  /** What the client is charged for this line, ex GST. Nil when the work is
   *  not billable: a defect you came back to fix costs you, not them. */
  amountExGST: number
  /** Already covered by another invoice on this job. */
  billed: boolean
  billedOn: string | null
  /** Logged, costing you money, and never going on an invoice. */
  notBillable?: boolean
}

/**
 * The logged work on a job that could go on an invoice, with anything already
 * invoiced marked rather than hidden — so the record of what has been billed
 * stays visible instead of silently disappearing.
 */
export function invoiceableLines(input: {
  job: Row; invoices: Row[]; labour?: Row[]; materials?: Row[]
  markupPct?: number
  /**
   * Charge every labour line at this rate per hour instead of the rate it was
   * logged at. Used when a whole invoice is billed at one agreed rate. Ignored
   * for a line with no hours recorded, which keeps its own billable figure.
   */
  rateOverride?: number
  /**
   * Include work that will never be invoiced — fixed-price entries on a
   * fixed job, and anything marked Not billable.
   *
   * The invoice picker must not see these: a line you cannot charge for has
   * no business being tickable. The job's own page does, because it is
   * showing what the job cost, and a cost that vanished from the list while
   * still counting in the total would be the page contradicting itself.
   */
  includeUnbillable?: boolean
}): InvoiceableLine[] {
  const jobId = input.job?.id
  const markupPct = input.markupPct ?? 0
  const rate = Number(input.rateOverride) || 0
  const invoices = (input.invoices ?? []).filter(i => i.job_id === jobId)
  const billed = billedIds(invoices)
  const whichInvoice = (kind: 'labour' | 'materials', id: string) =>
    invoices.find(i => billedLinesOf(i)[kind].includes(id))?.id ?? null

  const out: InvoiceableLine[] = []

  const all = !!input.includeUnbillable

  ;(input.labour ?? [])
    .filter(l => l.job_id === jobId && (all || isBillableLabour(l)))
    .forEach(l => {
      const chargeable = isBillableLabour(l)
      out.push({
        kind: 'labour',
        id: String(l.id),
        date: l.date ?? '',
        description: [l.sub, l.labour_desc].filter(Boolean).join(' — ')
          || `${l.hours ?? 0} hrs labour`,
        hours: Number(l.hours) || 0,
        // Nothing to charge for work nobody is being charged for. The hours
        // and their cost are untouched: they happened and they were paid.
        amountExGST: !chargeable ? 0
          : rate > 0 && Number(l.hours)
            ? Math.round(Number(l.hours) * rate * 100) / 100
            : labBillable(l),
        billed: billed.labour.has(String(l.id)),
        billedOn: whichInvoice('labour', String(l.id)),
        ...(chargeable ? {} : { notBillable: true }),
      })
    })

  ;(input.materials ?? [])
    .filter(m => m.job_id === jobId && (all || isBillableMaterial(m)))
    .forEach(m => {
      const chargeable = isBillableMaterial(m)
      out.push({
        kind: 'material',
        id: String(m.id),
        date: m.date ?? '',
        description: [m.supplier, m.mat_desc].filter(Boolean).join(' — ') || 'Materials',
        amountExGST: chargeable
          ? Math.round(matCost(m) * (1 + markupPct / 100) * 100) / 100
          : 0,
        billed: billed.materials.has(String(m.id)),
        billedOn: whichInvoice('materials', String(m.id)),
        ...(chargeable ? {} : { notBillable: true }),
      })
    })

  return out.sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.kind.localeCompare(b.kind))
}

/** Total of the ticked lines, ex GST. */
export const selectedTotal = (lines: InvoiceableLine[], picked: Set<string>) =>
  Math.round(lines.filter(l => picked.has(l.id)).reduce((s, l) => s + l.amountExGST, 0) * 100) / 100

// ── Where a job sits in the billing cycle ────────────────────
export type BillingStage = 'to-invoice' | 'awaiting-payment' | 'paid' | 'nothing'

export const BILLING_STAGES: { id: BillingStage | 'all'; label: string }[] = [
  { id: 'all',               label: 'All' },
  { id: 'to-invoice',        label: 'To invoice' },
  { id: 'awaiting-payment',  label: 'Awaiting payment' },
  { id: 'paid',              label: 'Fully paid' },
]

/**
 * A job is 'to-invoice' while billable work is still unbilled,
 * 'awaiting-payment' once everything is invoiced but money is outstanding,
 * 'paid' when both are settled, and 'nothing' when there is neither a value to
 * bill against nor an invoice — a job that has not started costing anything.
 */
export function billingStage(b: JobBilling): BillingStage {
  if (!b.hasValue && b.invoicedIncGST === 0) return 'nothing'
  if (b.leftToInvoiceIncGST > 0) return 'to-invoice'
  if (b.owedIncGST > 0) return 'awaiting-payment'
  return b.invoicedIncGST > 0 ? 'paid' : 'nothing'
}


// ── What to put on the next invoice ─────────────────────────
//
// Raising an invoice meant going and finding what the job was worth, then
// subtracting whatever had already been billed, in your head or in another
// tab. Both numbers are already known here.
//
// Deposits need saying carefully, because the obvious handling double-counts
// them. A booking deposit is itself an invoice, so it is already inside
// `invoicedIncGST` and must NOT be subtracted a second time. It is reported
// separately so you can see it came off, not so it can come off twice.

export interface InvoiceSuggestion {
  basis: BillingBasis
  /** True when the job has a figure worth measuring against. */
  hasValue: boolean
  gstRate: number

  /** The agreed price (fixed) or what has been logged (hourly), ex GST. */
  baseExGST: number
  /** Approved add-ons, ex GST. */
  addOnsExGST: number
  /** base + add-ons: the whole job as it stands today. */
  jobTotalExGST: number
  jobTotalIncGST: number

  /** Already invoiced on this job's OTHER invoices, inc GST. */
  invoicedIncGST: number
  invoiceCount: number
  /** Of that, deposit invoices — already inside invoicedIncGST, never again. */
  depositIncGST: number
  depositReceivedIncGST: number
  /** Money in, inc GST, across those invoices. */
  receivedIncGST: number

  /** jobTotal − invoiced, floored at nothing. The figure to bill now. */
  leftToInvoiceExGST: number
  leftToInvoiceIncGST: number
  /** Invoiced beyond the job total — shown rather than a negative remainder. */
  overBilledIncGST: number
}

/**
 * The figures the invoice modal offers, for a job.
 *
 * `exceptInvoiceId` is the invoice being edited: its own amount must not
 * count as already billed, or editing a $5,000 invoice would offer $5,000
 * less than it should.
 */
export function invoiceSuggestion(input: {
  job: Row
  invoices: Row[]
  labour?: Row[]
  materials?: Row[]
  variations?: Row[]
  markupPct?: number
  exceptInvoiceId?: string | null
}): InvoiceSuggestion {
  const { job, exceptInvoiceId } = input
  const others = (input.invoices ?? []).filter(i =>
    i.job_id === job?.id && String(i.id) !== String(exceptInvoiceId ?? ''))

  const b = computeJobBilling({ ...input, invoices: others })
  const rate = jobGstRate(job)
  const inc = (ex: number) => Math.round(ex * (1 + rate) * 100) / 100

  const baseExGST = b.basis === 'fixed'
    ? b.contractExGST
    : b.labourBillableExGST + b.materialsBillableExGST
  const jobTotalExGST = Math.round((baseExGST + b.variationsExGST) * 100) / 100
  const jobTotalIncGST = inc(jobTotalExGST)

  const deposits = others.filter(i => i.extra?.booking_deposit === true)
  const remainder = Math.round((jobTotalIncGST - b.invoicedIncGST) * 100) / 100

  return {
    basis: b.basis,
    hasValue: jobTotalExGST > 0,
    gstRate: rate,
    baseExGST: Math.round(baseExGST * 100) / 100,
    addOnsExGST: b.variationsExGST,
    jobTotalExGST,
    jobTotalIncGST,
    invoicedIncGST: b.invoicedIncGST,
    invoiceCount: others.length,
    depositIncGST: Math.round(deposits.reduce((s, i) => s + invIncGST(i), 0) * 100) / 100,
    depositReceivedIncGST: Math.round(deposits.reduce((s, i) => s + (i.received || 0), 0) * 100) / 100,
    receivedIncGST: b.receivedIncGST,
    leftToInvoiceIncGST: Math.max(0, remainder),
    leftToInvoiceExGST: Math.round((Math.max(0, remainder) / (1 + rate)) * 100) / 100,
    overBilledIncGST: Math.max(0, -remainder),
  }
}
