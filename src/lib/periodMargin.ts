// The margin for a period, with both sides recognised the same way.
//
// A period margin divides what the business earned in a span of dates by
// what it spent in the same span. The trap is that the two sides can be
// recognised on different events, and then the figure is not a margin at
// all:
//
//   · A cost is recorded the day it is incurred. There is no wait on
//     anybody — a tin of paint bought in October is an October cost.
//   · Revenue has two candidate days: the day the work was billed, and the
//     day the client paid. They can be months apart.
//
// Measuring this year's costs against only the revenue that has been PAID
// compares a full set of costs with a subset of earnings, so every invoice
// still outstanding reads as a loss the size of the work that earned it.
// That is not a judgement about the business; it is a question asked wrong.
// Here it produced a margin of -4% on a year whose every job card showed
// between 27% and 97%, because one job carried $22,128 of cost against a
// $22,601 invoice the client had not yet paid.
//
// So revenue is recognised when billed, which matches how costs are already
// recognised. "What has actually landed" is a real and separate question —
// it is about cash, not margin — and the Revenue received figure answers it.
//
// Pure — no hooks, no Supabase.

import { billedExGST } from './cashSplit'
import { labCost } from './utils'

type Row = Record<string, any>

const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }

export interface PeriodMargin {
  /** Billed in the period, ex GST, cash halves included. */
  billed: number
  materials: number
  labour: number
  expenses: number
  costs: number
  profit: number
  /** Whole percent. 0 when nothing was billed, so a quiet period reads as
   *  nothing rather than as a loss of infinite size. */
  pct: number
}

export interface PeriodMarginInput {
  invoices: Row[]
  materials: Row[]
  labour: Row[]
  expenses: Row[]
  /** 'YYYY-MM-DD', inclusive at both ends. */
  from: string
  to: string
}

/**
 * Both sides of the period, and the margin between them.
 *
 * Every row is placed by its own `date`: an invoice by the day it was
 * raised, a cost by the day it was incurred. A row with no date at all is
 * left out rather than swept into the period, because an undated row cannot
 * be shown to belong to it — and quietly including it would move a figure
 * nobody could then reconcile.
 */
export function periodMargin(input: PeriodMarginInput): PeriodMargin {
  const { from, to } = input
  const inRange = (d: unknown) => {
    const s = String(d ?? '')
    return !!s && s >= from && s <= to
  }

  // n() around billedExGST on purpose: invExGST returns the stored
  // agreed_ex_gst as it is, so a junk value in that column arrives here as a
  // NaN. A NaN reaching a tile is the worst failure available, because it is
  // not wrong in a direction anybody can spot.
  const billed = (input.invoices ?? [])
    .filter(i => inRange(i.date))
    .reduce((a, i) => a + n(billedExGST(i)), 0)

  const materials = (input.materials ?? [])
    .filter(m => inRange(m.date))
    .reduce((a, m) => a + n(m.cost_ex_gst), 0)

  // labCost is the app's own answer for what a shift cost: the stored figure
  // where there is one, hours times rate where there is not.
  const labour = (input.labour ?? [])
    .filter(l => inRange(l.date))
    .reduce((a, l) => a + labCost(l), 0)

  const expenses = (input.expenses ?? [])
    .filter(e => inRange(e.date))
    .reduce((a, e) => a + n(e.amount_ex_gst), 0)

  const costs = materials + labour + expenses
  const profit = billed - costs
  return {
    billed, materials, labour, expenses, costs, profit,
    pct: billed > 0 ? Math.round((profit / billed) * 100) : 0,
  }
}
