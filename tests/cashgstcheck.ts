// GST on a cash job, in the figures the client actually reads.
//
// `jobGstRate` returns 0.1 on an invoiced job and ZERO on a cash one, and it
// has existed for a while. The arithmetic that ignores it was written out by
// hand — twenty sites of `* 1.1` and `* 0.1` — and three of them are text
// that leaves the business:
//
//   · the quote chase message quoted the client a GST-inclusive figure that
//     does not exist on a cash job, 10% above what was agreed,
//   · the invoice reminder called an off-books amount "inc GST", and
//   · the crew payment reminder did the same to a GST-free milestone.
//
// The job form's "Agreed inc GST" tile had it too, which is the one you would
// have caught, because it sits next to the agreed figure on screen.
//
// The rule these settle on: where there is no GST, the message says the
// amount and nothing about tax. Not "cash — no GST" — that is for your own
// screens, and a client reading "cash job" in writing is a different
// conversation from the one the message is having.

import { quoteFollowUp, invoiceReminder, crewPaymentReminder } from '@/lib/messages'
import { jobTotal, jobGstRate, isCashJob, incOf, exToGST } from '@/lib/utils'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

const invoiced = { client: 'Mrs Patel', quote_ex_gst: 8000, on_books: 'Invoiced' }
const cash = { client: 'Mr Rossi', quote_ex_gst: 8000, on_books: 'Cash' }

// ── The helpers that were going unused ──────────────────────
{
  eq(jobGstRate(invoiced), 0.1, 'an invoiced job carries GST')
  eq(jobGstRate(cash), 0, 'a cash job carries none')
  eq(jobTotal(invoiced, 8000), 8800, 'so the client-facing total is 8,800')
  eq(jobTotal(cash, 8000), 8000, 'and on cash it is the agreed figure itself')
  ok(isCashJob({ on_books: 'cash' }) && isCashJob({ on_books: ' Cash ' }),
     'the test is not fussy about case or stray spaces')
  ok(!isCashJob({}) && !isCashJob(null), 'and a job that has not said reads as invoiced')

  // The named helpers the hand-written arithmetic should have been using.
  eq(incOf(8000), 8800, 'incOf is the same 1.1 that was written out by hand')
  eq(exToGST(8000), 800, 'and exToGST the same 0.1')
}

// ── The quote chase, which goes to the client ───────────────
{
  const inv = quoteFollowUp(invoiced)
  ok(inv.includes('$8,000 ex GST ($8,800 inc GST)'),
     'an invoiced job still reads exactly as it did')

  const c = quoteFollowUp(cash)
  ok(c.includes('Quote: $8,000'), 'a cash job quotes the agreed figure')
  ok(!c.includes('8,800'), 'and never the 10% that was being added to it')
  ok(!/GST/i.test(c), 'with no mention of tax at all, because there is none')
}

// ── The invoice reminder ────────────────────────────────────
{
  const onBooks = invoiceReminder({ id: 'INV-1', client: 'Mrs Patel' }, 5500)
  ok(onBooks.includes('Outstanding: $5,500 inc GST'), 'an ordinary invoice is unchanged')

  const off = invoiceReminder({ id: 'INV-2', client: 'Mr Rossi', extra: { off_books: true } }, 5500)
  ok(off.includes('Outstanding: $5,500'), 'an off-books one still says what is owed')
  ok(!off.includes('inc GST'), 'and does not call it a GST-inclusive figure')
}

// ── The crew reminder ───────────────────────────────────────
{
  const ms = { label: 'Deposit', amount: 2000, dueDate: '2026-12-20' }
  ok(crewPaymentReminder({ worker: 'Sam', id: 'PS-1' }, ms).includes('$2,000 inc GST'),
     'a milestone on an invoiced job is unchanged')
  ok(!crewPaymentReminder({ worker: 'Sam', id: 'PS-1', gstFree: true }, ms).includes('inc GST'),
     'and a GST-free schedule does not claim GST it never charged')
}

// ── Nothing was broken on the ordinary path ─────────────────
{
  // The whole risk of this change: every figure on an invoiced job has to
  // come out exactly where it was, because that is almost every job.
  for (const ex of [0, 1, 999.99, 8000, 146660]) {
    eq(jobTotal(invoiced, ex), Math.round(ex * 1.1 * 100) / 100,
       `an invoiced job's total at ${ex} is the old arithmetic to the cent`)
    eq(jobTotal(cash, ex), ex, `and a cash job's is ${ex} itself`)
  }
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
