// An invoice settles the milestone it bills.
//
// A payment schedule and an invoice were two records of the same money with
// no agreement between them. An invoice could be linked to a milestone — the
// link has existed all along, as extra.milestone_index — and the link kept
// the milestone from being chased, but marking the invoice paid left the
// milestone's own `received` tick untouched. So the money had to be recorded
// twice, and the Payments page showed a payment as outstanding after it had
// arrived and been banked.
//
// One rule now decides, in milestoneStanding:
//
//   · linked to an invoice → the invoice answers for it. Received when the
//     invoice is paid, on the date the invoice was paid. The hand tick is
//     ignored, because two records of one payment cannot both be authority.
//   · not linked → the hand tick is the only record there is, and it stands.
//     This is the normal case on a cash job, which is never invoiced.
//
// What is protected here is that the three places this is read — the Payments
// page, the dashboard's Due tile and a job's billing panel — cannot disagree,
// and that no payment is ever counted twice.

import { milestoneStanding, invoiceForMilestone, duePayments, dueTotals } from '@/lib/scheduled'
import { computeJobBilling } from '@/lib/jobBilling'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

const TODAY = '2026-12-07'
const mk = (label: string, amount: number, dueDate = '', received = false, receivedDate = '') =>
  ({ label, amount, dueDate, received, receivedDate, pct: 0 })

/** An invoice billing milestone `index` of job `job`. */
const inv = (id: string, job: string, index: number, incGST: number, paid: boolean, datePaid = '') => ({
  id, job_id: job, date: '2026-11-01',
  agreed_ex_gst: Math.round((incGST / 1.1) * 100) / 100,
  total_inc_gst: incGST,
  received: paid ? incGST : 0,
  date_paid: paid ? (datePaid || '2026-11-20') : null,
  extra: { milestone_index: index, milestone_job_id: job },
})

// ── The link itself ─────────────────────────────────────────
{
  const invoices = [inv('INV-1', 'NP-1', 0, 2200, true), inv('INV-2', 'NP-2', 0, 1100, false)]
  ok(invoiceForMilestone(invoices, 'NP-1', 0)?.id === 'INV-1', 'an invoice is found by job and milestone')
  eq(invoiceForMilestone(invoices, 'NP-1', 1), undefined, 'a milestone with no invoice has none')
  eq(invoiceForMilestone(invoices, 'NP-3', 0), undefined, 'and index 0 of another job is not this milestone')

  // The guard that matters: the same index on a different job must not match.
  eq(invoiceForMilestone([{ ...inv('INV-X', 'NP-9', 0, 500, true), extra: { milestone_index: 0, milestone_job_id: 'NP-9' } }],
                         'NP-1', 0), undefined,
     'the job id guards the index, so two schedules cannot borrow each other’s invoices')
}

// ── Who answers for a milestone ─────────────────────────────
{
  const unlinked = milestoneStanding(mk('Deposit', 2000, '2026-11-01', true, '1 Nov 2026'), null)
  eq([unlinked.linked, unlinked.received, unlinked.status, unlinked.receivedDate],
     [false, true, 'unbilled', '1 Nov 2026'],
     'an unlinked milestone goes by its hand tick, which is the only record there is')

  const untickedUnlinked = milestoneStanding(mk('Final', 5000, '2026-12-20'), null)
  eq([untickedUnlinked.received, untickedUnlinked.status], [false, 'unbilled'],
     'and an unticked unlinked milestone has not been received')

  const paid = milestoneStanding(mk('Deposit', 2200, '2026-11-01'), inv('INV-1', 'NP-1', 0, 2200, true, '2026-11-20'))
  eq([paid.linked, paid.received, paid.status], [true, true, 'paid'],
     'a paid invoice settles its milestone with no second tick — this is the whole point')
  ok(paid.receivedDate === '20 Nov 2026',
     `the date comes from the invoice, not from a hand entry — got ${paid.receivedDate}`)

  const owing = milestoneStanding(mk('Progress', 4400, '2026-11-15'), inv('INV-2', 'NP-1', 1, 4400, false))
  eq([owing.linked, owing.received, owing.status, owing.receivedDate], [true, false, 'invoiced', ''],
     'an invoice still owed leaves its milestone invoiced but not received')
}

// ── The invoice wins ────────────────────────────────────────
// Both records existing and disagreeing is the case that caused the double
// entry. The invoice is the record of money; the tick is a note.
{
  const tickedButOwing = milestoneStanding(
    mk('Deposit', 2200, '2026-11-01', true, '1 Nov 2026'),
    inv('INV-1', 'NP-1', 0, 2200, false))
  eq([tickedButOwing.received, tickedButOwing.status], [false, 'invoiced'],
     'a hand tick cannot settle a milestone whose invoice is unpaid')

  const untickedButPaid = milestoneStanding(mk('Deposit', 2200, '2026-11-01'), inv('INV-1', 'NP-1', 0, 2200, true))
  ok(untickedButPaid.received, 'and a paid invoice settles one that was never ticked')

  // Manually marked paid, with no money recorded against it and no date.
  const manual = milestoneStanding(
    mk('Deposit', 2200, '2026-11-01', true, '1 Nov 2026'),
    { ...inv('INV-1', 'NP-1', 0, 2200, false), manual_paid: true, date_paid: null })
  ok(manual.received, 'an invoice marked paid by hand still settles its milestone')
  ok(manual.receivedDate === '1 Nov 2026',
     `and with no date on the invoice the milestone’s own date is the fallback — got ${manual.receivedDate}`)
}

// ── Nothing is counted twice ────────────────────────────────
{
  const JOBS = [{ id: 'NP-1', client: 'Smith', on_books: 'Invoiced' }]
  const SCHED = [{
    id: 'NP-1', worker: 'Smith', amount: 10000,
    notes: JSON.stringify([
      mk('Deposit', 2200, '2026-10-01'),      // invoiced and paid
      mk('Progress', 4400, '2026-11-01'),     // invoiced, still owed
      mk('Final', 3300, '2026-12-20'),        // not invoiced at all
    ]),
  }]
  const INVS = [inv('INV-1', 'NP-1', 0, 2200, true), inv('INV-2', 'NP-1', 1, 4400, false)]

  const rows = duePayments(SCHED, JOBS, TODAY, INVS)
  eq(rows.map(r => [r.label, r.status]),
     [['Final', 'due'], ['Progress', 'invoiced']],
     'the paid milestone drops out entirely; only the unbilled one is still to chase')

  const t = dueTotals(SCHED, JOBS, TODAY, INVS)
  eq([t.total, t.count], [3300, 1], 'what is due is the uninvoiced milestone alone')
  eq(t.invoicedIncGST, 4400,
     'and the invoiced figure is what an invoice is still owed — a paid one is not waiting on anything')
  eq(t.overdue, 0, 'an overdue date on an invoiced milestone is the invoice’s problem, not the schedule’s')

  // Without the link, the same money would be chased twice over: once as a
  // milestone and again as an unpaid invoice.
  const unlinked = INVS.map(i => ({ ...i, extra: {} }))
  const t2 = dueTotals(SCHED, JOBS, TODAY, unlinked)
  eq(t2.total, 9900, 'unlinked, every milestone is outstanding again — which is the double count the link removes')
}

// ── A job's billing panel reads the same rule ───────────────
{
  const job = { id: 'NP-1', client: 'Smith', terms: 'Fixed price', quote_ex_gst: 9000, on_books: 'Invoiced' }
  const paySchedule = {
    id: 'NP-1', amount: 10000,
    notes: JSON.stringify([
      mk('Deposit', 2200, '2026-10-01'),
      mk('Progress', 4400, '2026-11-01', true, '1 Nov 2026'),  // ticked by hand, invoice unpaid
      mk('Final', 3300, '2026-12-20'),
    ]),
  }
  const invoices = [inv('INV-1', 'NP-1', 0, 2200, true), inv('INV-2', 'NP-1', 1, 4400, false)]
  const b = computeJobBilling({ job, invoices, paySchedule })

  eq(b.milestones.map(m => m.status), ['paid', 'invoiced', 'unbilled'],
     'the billing panel agrees with the Payments page, milestone for milestone')
  eq(b.milestones.map(m => m.received), [true, false, false],
     'and so does whether the money has arrived')
  eq(b.milestones.map(m => m.mismatch), [false, true, false],
     'the one that was ticked while its invoice sits unpaid is flagged, not silently corrected')
  ok(b.milestones[0].receivedDate === '20 Nov 2026',
     `the paid one carries the invoice’s date — got ${b.milestones[0].receivedDate}`)
}

// ── A cash job is untouched ─────────────────────────────────
// The schedule is the only record cash work has. Nothing above may take that
// away: with no invoices in sight, the hand tick is still the authority.
{
  const JOBS = [{ id: 'NP-2', client: 'Jones', on_books: 'Cash' }]
  const SCHED = [{
    id: 'NP-2', worker: 'Jones', amount: 6000,
    notes: JSON.stringify([
      mk('Deposit', 1500, '2026-11-01', true, '1 Nov 2026'),
      mk('Final', 4500, '2026-11-30'),
    ]),
  }]
  const t = dueTotals(SCHED, JOBS, TODAY, [])
  eq([t.total, t.cash, t.overdue], [4500, 4500, 4500],
     'the ticked half is received, the rest is overdue cash, exactly as before')
  eq(t.invoicedIncGST, 0, 'and none of it is invoiced, because cash work never is')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
