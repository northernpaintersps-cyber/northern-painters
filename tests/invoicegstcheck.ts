// The stored GST trio on an invoice, and the two paths that write it.
//
// np_invoices stores agreed_ex_gst, gst and total_inc_gst. They are written
// once, when the invoice is raised, and then roughly sixty read sites in the
// app believe them — the invoice list, client totals, the BAS, the P&L, the
// reminder text, the receipt. A cash job's invoice written with tax in it is
// therefore not one wrong figure on one screen; it is wrong everywhere at
// once, and no amount of care at the read sites fixes it.
//
// So the trio has exactly one builder, `amountFields`, and this checks it
// holds on both paths that produce an invoice:
//
//   · raising one in the app — the quote-deposit prefill used to rebuild
//     amountFields' three lines inline from a local rate;
//   · restoring a backup — mapInvoice's fallback added 10% to the ex-GST
//     figure regardless of the job, so a restore RE-CREATED the bad rows
//     this is all about.
//
// Rows already in the database are not reachable from here. They are repaired
// by docs/cash-invoice-gst-repair.sql, which is run by hand.

import { amountFields, restoredAmountFields } from '@/lib/derive'
import { gstFreeInvoice } from '@/lib/cashBooks'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) => {
  const same = JSON.stringify(a) === JSON.stringify(b)
  if (!same) { fail++; console.log('FAIL', m, '— got', JSON.stringify(a), 'want', JSON.stringify(b)) }
  else console.log('ok  ', m)
}

const cashJob = { id: 'NP-1', on_books: 'Cash' }
const booksJob = { id: 'NP-2', on_books: 'Invoiced' }

// ── The one builder ─────────────────────────────────────────
{
  eq(amountFields(4000, cashJob), { agreed_ex_gst: 4000, gst: 0, total_inc_gst: 4000 },
     'a cash job stores no tax and a total equal to the agreed figure')
  eq(amountFields(4000, booksJob), { agreed_ex_gst: 4000, gst: 400, total_inc_gst: 4400 },
     'an invoiced job is unchanged')
  eq(amountFields(4000, undefined), { agreed_ex_gst: 4000, gst: 400, total_inc_gst: 4400 },
     'and with no job to consult it charges GST — the conservative answer')

  // A figure that does not divide cleanly, to the cent, both ways.
  const awkward = amountFields(1234.57, booksJob)
  eq(awkward.gst, 123.46, 'GST on 1234.57 is 123.46')
  eq(awkward.total_inc_gst, 1358.03, 'and the total is 1358.03, not a long float')
  eq(amountFields(1234.57, cashJob).total_inc_gst, 1234.57, 'the cash total is the ex figure itself')

  eq(amountFields(0, cashJob), { agreed_ex_gst: 0, gst: 0, total_inc_gst: 0 },
     'zero stays zero rather than becoming NaN')

  // Internally consistent, which is what every read site assumes.
  for (const job of [cashJob, booksJob, null]) {
    for (const ex of [0, 1, 999.99, 4000, 146660.55]) {
      const f = amountFields(ex, job)
      eq(Math.round((f.agreed_ex_gst + f.gst) * 100) / 100, f.total_inc_gst,
         `ex + gst equals the total at ${ex} on ${job?.on_books ?? 'no job'}`)
    }
  }
}

// ── Restoring a backup must not re-create the bad rows ──
// This is the real function importData calls, which is why it lives in
// derive.ts: a test that re-implemented the rule would only check itself.
{
  eq(restoredAmountFields(4000, true, null, null),
     { agreed_ex_gst: 4000, gst: 0, total_inc_gst: 4000 },
     'a cash job invoice with nothing stored falls back to the ex figure')
  eq(restoredAmountFields(4000, false, null, null),
     { agreed_ex_gst: 4000, gst: 400, total_inc_gst: 4400 },
     'and an on-books one still falls back to ex + GST')

  // A restore records what was there. Second-guessing a stored figure would
  // silently rewrite history, which is the opposite of what a restore is.
  eq(restoredAmountFields(4000, true, 400, 4400),
     { agreed_ex_gst: 4000, gst: 400, total_inc_gst: 4400 },
     'figures actually written in the backup are kept, even on a cash job')
  eq(restoredAmountFields(4000, true, null, 4400).gst, 0,
     'a stored total with no stored GST keeps the total and derives the tax')
  eq(restoredAmountFields(4000, true, 0, null).total_inc_gst, 4000,
     'and a stored zero is a figure, not a missing one')

  // The two builders have to agree wherever nothing is stored, or an invoice
  // raised in the app and the same invoice restored would differ.
  for (const ex of [0, 999.99, 4000, 1234.57]) {
    eq(restoredAmountFields(ex, true, null, null), amountFields(ex, cashJob),
       `restore and amountFields agree on a cash job at ${ex}`)
    eq(restoredAmountFields(ex, false, null, null), amountFields(ex, booksJob),
       `and on an invoiced job at ${ex}`)
  }
}

// ── The flag and the job are both consulted ─────────────────
{
  ok(gstFreeInvoice({ extra: { off_books: true } }, booksJob),
     'an invoice flagged off books is GST-free even on an on-books job')
  ok(gstFreeInvoice({}, cashJob), 'and an unflagged one is GST-free on a cash job')
  ok(!gstFreeInvoice({}, booksJob), 'while an ordinary invoice carries GST')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
