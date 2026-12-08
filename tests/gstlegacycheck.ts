// The GST-free flag is written when the row is BUILT, so older rows lack it.
//
// The first pass at this read one flag per row: `extra.off_books` on an
// invoice, `gstFree` on a pay schedule. Both are written at the moment the
// row is created, which leaves two gaps that no amount of care at the call
// site closes:
//
//   · an invoice raised BEFORE its job was marked Cash carries no flag, so
//     the reminder called a GST-free amount "inc GST" — to the client;
//   · a pay schedule built before its job was marked Cash likewise, so the
//     crew reminder claimed GST on a milestone that never charged any.
//
// Neither row is wrong in the database. The flag records what was known when
// it was written. The fix is that the TEST has to consult the job as well,
// which is what `gstFreeInvoice` and `gstFreeSchedule` do — the same rule
// `offBooksInvoice` already applied to the tax figures, now applied to the
// text that goes out.
//
// So the cases below are deliberately the awkward ones: a row with no flag
// at all, on a job that says Cash.

import { gstFreeInvoice, gstFreeSchedule, isOffBooksInvoice } from '@/lib/cashBooks'
import { invoiceReminder, crewPaymentReminder } from '@/lib/messages'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }

const cashJob = { id: 'NP-1', on_books: 'Cash' }
const booksJob = { id: 'NP-2', on_books: 'Invoiced' }

// ── An invoice with no flag of its own ──────────────────────
{
  const bare = { id: 'INV-9', client: 'Mr Rossi' }          // raised before the job said Cash
  const flagged = { id: 'INV-8', client: 'Mr Rossi', extra: { off_books: true } }

  ok(!isOffBooksInvoice(bare), 'the bare invoice really does carry no flag')

  ok(gstFreeInvoice(bare, cashJob), 'a bare invoice on a cash job is GST-free')
  ok(gstFreeInvoice(flagged, undefined), 'its own flag still decides when no job is passed')
  ok(gstFreeInvoice(flagged, booksJob), 'and the flag wins over an on-books job')
  ok(!gstFreeInvoice(bare, booksJob), 'a bare invoice on an invoiced job carries GST')
  ok(!gstFreeInvoice(bare, undefined), 'and with no job to consult, so does it')

  // The message is the point of the exercise.
  ok(!invoiceReminder(bare, 4400, null, cashJob).includes('inc GST'),
     'the reminder for a bare invoice on a cash job does not claim GST')
  ok(invoiceReminder(bare, 4400, null, booksJob).includes('$4,400 inc GST'),
     'and on an invoiced job it reads exactly as before')
  ok(invoiceReminder(bare, 4400, null).includes('inc GST'),
     'a caller with no job to give still gets the old behaviour, not silence')
}

// ── A pay schedule with no flag of its own ──────────────────
{
  const bare = { id: 'PS-9', worker: 'Sam' }
  const ms = { label: 'Deposit', amount: 2000, dueDate: '2026-12-20' }

  ok(gstFreeSchedule(bare, [ms], cashJob), 'a bare schedule on a cash job is GST-free')
  ok(gstFreeSchedule({ ...bare, gstFree: true }, [ms]), 'the schedule row flag still decides')
  ok(gstFreeSchedule(bare, [{ ...ms, gstFree: true }]), 'so does a flag on any milestone')
  ok(gstFreeSchedule(bare, [ms, { ...ms, gstFree: true }]),
     'including one milestone among several — buildMS wrote them per row')
  ok(!gstFreeSchedule(bare, [ms], booksJob), 'and an unflagged schedule on an invoiced job charges GST')
  ok(!gstFreeSchedule(bare, undefined, undefined), 'nothing to go on means the ordinary path')

  ok(!crewPaymentReminder(bare, ms as any, null, cashJob).includes('inc GST'),
     'the crew reminder for a bare schedule on a cash job does not claim GST')
  ok(crewPaymentReminder(bare, ms as any, null, booksJob).includes('$2,000 inc GST'),
     'and on an invoiced job it reads exactly as before')
}

// ── A cash job is recognised however the field is written ───
{
  for (const v of ['Cash', 'cash', ' CASH ']) {
    ok(gstFreeInvoice({}, { on_books: v }), `on_books ${JSON.stringify(v)} is a cash job`)
  }
  for (const v of ['Invoiced', '', null, undefined]) {
    ok(!gstFreeInvoice({}, { on_books: v as any }),
       `on_books ${JSON.stringify(v)} is not — an unset field must not make a job cash`)
  }
  ok(!gstFreeInvoice({}, null), 'and neither does a missing job')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
