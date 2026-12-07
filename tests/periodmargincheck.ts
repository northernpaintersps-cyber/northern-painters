// The period margin, with both sides recognised the same way.
//
// The bug this fixes was not arithmetic. Costs are recorded the day they are
// incurred; revenue was counted only once the client paid. So a full set of
// costs was divided by a subset of earnings, and every outstanding invoice
// read as a loss the size of the work that earned it. On real data that gave
// a margin of -4% for a year whose every job card showed 27% to 97%.
//
// What is protected here is that one event recognises both sides, that an
// unpaid invoice counts the same as a paid one, and that nothing undated is
// quietly swept into a period it cannot be shown to belong to.

import { periodMargin } from '@/lib/periodMargin'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

const FY = { from: '2026-07-01', to: '2027-06-30' }
const none = { invoices: [], materials: [], labour: [], expenses: [] }

// ── An unpaid invoice is earnings ───────────────────────────
// The case from real data, reduced: one job, cost logged, invoice raised and
// not yet paid.
{
  const unpaid = {
    id: 'NP-7142', date: '2026-11-02',
    agreed_ex_gst: 20546, gst: 2055, total_inc_gst: 22601, received: 0,
  }
  const r = periodMargin({
    ...none, ...FY,
    invoices: [unpaid],
    labour: [{ date: '2026-10-20', cost: 20048 }],
    materials: [{ date: '2026-10-20', cost_ex_gst: 2081 }],
  })
  eq(r.billed, 20546, 'the invoice is earnings the day it was raised, paid or not')
  eq(r.costs, 22129, 'against the cost of the work')
  eq(r.pct, -8, 'so the job reads as the small loss it is on those figures')

  // And the whole point: paying it must not change the margin, because
  // nothing about the work or its cost changed when the money moved.
  const paid = periodMargin({
    ...none, ...FY,
    invoices: [{ ...unpaid, received: 22601, date_paid: '2027-02-01' }],
    labour: [{ date: '2026-10-20', cost: 20048 }],
    materials: [{ date: '2026-10-20', cost_ex_gst: 2081 }],
  })
  eq([paid.billed, paid.pct], [r.billed, r.pct],
     'paying an invoice does not move the margin — which is the whole of the fix')
}

// Under the old rule the same figures gave a loss of the entire job: 22,129
// of cost against nothing at all.
{
  const r = periodMargin({
    ...none, ...FY,
    invoices: [],
    labour: [{ date: '2026-10-20', cost: 20048 }],
    materials: [{ date: '2026-10-20', cost_ex_gst: 2081 }],
  })
  eq([r.billed, r.costs, r.pct], [0, 22129, 0],
     'with nothing billed the margin is 0, not an infinite loss — a quiet period is quiet')
}

// ── Every cost counts, each by its own date ─────────────────
{
  const r = periodMargin({
    ...FY,
    invoices: [{ date: '2026-08-01', agreed_ex_gst: 10000 }],
    materials: [{ date: '2026-08-02', cost_ex_gst: 1000 }],
    labour: [
      { date: '2026-08-03', cost: 2000 },
      { date: '2026-08-04', hours: 10, rate: 70 },   // no stored cost
    ],
    expenses: [{ date: '2026-08-05', amount_ex_gst: 500 }],
  })
  eq([r.materials, r.labour, r.expenses], [1000, 2700, 500],
     'materials, labour and overheads each counted, hours x rate where no cost is stored')
  eq(r.costs, 4200, 'and summed')
  eq([r.profit, r.pct], [5800, 58], 'leaving a 58% margin on ten thousand billed')
}

// ── The period's edges ──────────────────────────────────────
{
  const r = periodMargin({
    ...none, ...FY,
    invoices: [
      { date: '2026-06-30', agreed_ex_gst: 9999 },   // the day before: last year
      { date: '2026-07-01', agreed_ex_gst: 1000 },   // first day: in
      { date: '2027-06-30', agreed_ex_gst: 2000 },   // last day: in
      { date: '2027-07-01', agreed_ex_gst: 9999 },   // the day after: next year
    ],
  })
  eq(r.billed, 3000, 'both ends of the financial year are inclusive, and neither leaks')
}

// ── Nothing undated is swept in ─────────────────────────────
// An undated row cannot be shown to belong to the period, and including it
// would move a figure nobody could then reconcile against anything.
{
  const r = periodMargin({
    ...FY,
    invoices: [{ agreed_ex_gst: 5000 }, { date: '', agreed_ex_gst: 5000 }, { date: null, agreed_ex_gst: 5000 }],
    materials: [{ cost_ex_gst: 400 }],
    labour: [{ cost: 400 }],
    expenses: [{ amount_ex_gst: 400 }],
  })
  eq([r.billed, r.costs, r.pct], [0, 0, 0], 'an undated row is in no period at all')
}

// ── The cash half of a split invoice is earnings too ────────
// Billed part on the invoice and part in cash: the work earned the lot, and
// all of its cost is on the cost side regardless.
{
  const r = periodMargin({
    ...none, ...FY,
    invoices: [{
      date: '2026-09-01',
      agreed_ex_gst: 5000, gst: 500, total_inc_gst: 5500,
      extra: { cash_part_ex: 3000 },
    }],
    materials: [{ date: '2026-09-01', cost_ex_gst: 4000 }],
  })
  eq(r.billed, 8000, 'both halves are billed')
  eq(r.pct, 50, 'so the margin is 50% — on the invoiced half alone it read as 20%')
}

// ── Junk cannot produce a NaN ───────────────────────────────
// A NaN reaching a tile is the worst available failure: it is not wrong in a
// direction anybody can spot.
{
  const r = periodMargin({
    ...FY,
    invoices: [{ date: '2026-08-01', agreed_ex_gst: 'nonsense' }],
    materials: [{ date: '2026-08-01', cost_ex_gst: undefined }],
    labour: [{ date: '2026-08-01', cost: null }],
    expenses: [{ date: '2026-08-01', amount_ex_gst: {} }],
  })
  ok(Number.isFinite(r.billed) && Number.isFinite(r.costs) && Number.isFinite(r.pct),
     'junk in every column reads as zero, never NaN')
  eq(r.pct, 0, 'and the margin is nothing rather than nonsense')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
