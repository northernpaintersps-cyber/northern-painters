// An amount billed part on the books, part in cash.
//
// Eight thousand agreed, five on an invoice and three in cash. Before this
// the job had to be recorded as one or the other, so one half of it was
// always wrong — either three thousand of cash was declared, or five thousand
// of invoiced work vanished from the job.
//
// Two things are protected here, and the second matters more than the first:
//
//   · the job counts both halves as billed, so it does not read as work
//     still to invoice, and
//   · the cash half never reaches a figure the tax return is built from.
//
// The second is why the split lives in `extra` and the three stored money
// columns are left alone: every BAS and P&L figure in the app reads those
// columns, so the cash can only get there if somebody writes it there.

import {
  cashPartEx, hasCashPart, billedExGST, billedIncGST, splitOf, cashPartTotal,
  applyCash,
} from '@/lib/cashSplit'
import { invExGST, invIncGST, calcOwed } from '@/lib/utils'
import { splitBooks } from '@/lib/cashBooks'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

/** $8,000 agreed: $5,000 + GST on the invoice, $3,000 in cash. */
const split = {
  id: 'inv1', job_id: 'job1',
  agreed_ex_gst: 5000, gst: 500, total_inc_gst: 5500,
  received: 5500,
  extra: { cash_part_ex: 3000 },
}
const plain = {
  id: 'inv2', job_id: 'job1',
  agreed_ex_gst: 5000, gst: 500, total_inc_gst: 5500, received: 0,
}

// ── Which figure is which ───────────────────────────────────
{
  eq(cashPartEx(split), 3000, 'the cash half is read off the invoice')
  eq(cashPartEx(plain), 0, 'an ordinary invoice has none')
  eq(cashPartEx(null), 0, 'and neither does nothing at all')
  ok(hasCashPart(split) && !hasCashPart(plain), 'and one can be told from the other')

  eq(invExGST(split), 5000, 'the invoiced figure is untouched by the split')
  eq(invIncGST(split), 5500, 'and so is what the client is asked for')
  eq(billedExGST(split), 8000, 'while the job was billed the whole eight thousand')
  eq(billedIncGST(split), 8500, 'inc the GST on the invoiced half only')

  // The cash half carries no GST, because there is no invoice for it to
  // appear on. Adding GST to it would be charging the client tax off the books.
  eq(billedIncGST(split) - billedExGST(split), 500,
     'the only GST anywhere is the invoice’s own')
}

// ── Splitting a total ───────────────────────────────────────
{
  eq(splitOf(8000, 3000), { invoiceEx: 5000, cashEx: 3000 }, 'the cash comes out of the total')
  eq(splitOf(8000, 0), { invoiceEx: 8000, cashEx: 0 }, 'no cash leaves an ordinary invoice')
  eq(splitOf(8000, 8000), { invoiceEx: 0, cashEx: 8000 }, 'all of it in cash leaves no invoice')
  eq(splitOf(8000, 9999), { invoiceEx: 0, cashEx: 8000 },
     'more cash than there is to bill is capped — an invoice for a negative amount is a credit note')
  eq(splitOf(8000, -500), { invoiceEx: 8000, cashEx: 0 }, 'and a negative cash part is none')
  eq(splitOf(0, 500), { invoiceEx: 0, cashEx: 0 }, 'nothing to bill splits into nothing')
  eq(splitOf(100.555, 50.111), { invoiceEx: 50.44, cashEx: 50.11 }, 'rounded to the cent, both halves')

  // The round trip the form relies on: raising the cash moves money across
  // rather than changing what the job was billed.
  const a = splitOf(8000, 2000), b = splitOf(a.invoiceEx + a.cashEx, 3500)
  eq(b.invoiceEx + b.cashEx, 8000, 'changing the cash part leaves the total billed where it was')
}

// ── Typing into the cash box ────────────────────────────────
{
  // The bug this replaced: splitOf caps the cash at the total, so on an
  // invoice with no amount yet every keystroke capped to nothing and the
  // field looked like it refused digits.
  eq(splitOf(0, 3000).cashEx, 0, 'splitOf caps cash at the total it is splitting')
  eq(applyCash(0, 0, 3000), { invoiceEx: 0, cashEx: 3000 },
     'but typing into an empty invoice records the cash — the amount simply has none to give')

  eq(applyCash(8000, 0, 3000), { invoiceEx: 5000, cashEx: 3000 },
     'on an amount already typed, the cash comes out of the invoice')
  eq(applyCash(5000, 3000, 2000), { invoiceEx: 6000, cashEx: 2000 },
     'lowering the cash puts it back, leaving the eight thousand billed where it was')
  eq(applyCash(5000, 3000, 0), { invoiceEx: 8000, cashEx: 0 },
     'and clearing the box returns the whole amount to the invoice')

  // Typing "3000" one digit at a time, as it actually happens.
  let inv = 8000, cash = 0
  for (const typed of [3, 30, 300, 3000]) {
    const step = applyCash(inv, cash, typed)
    inv = step.invoiceEx; cash = step.cashEx
    eq(inv + cash, 8000, `after typing ${typed} the total billed is still 8000`)
  }
  eq(cash, 3000, 'and the cash is what was typed, not what survived a cap')

  eq(applyCash(8000, 0, 9000), { invoiceEx: 0, cashEx: 9000 },
     'more cash than there is to bill empties the invoice and raises what was billed, '
     + 'rather than silently discarding the digits')
  eq(applyCash(8000, 0, -5), { invoiceEx: 8000, cashEx: 0 }, 'a negative is none')
  eq(applyCash(8000, 0, NaN), { invoiceEx: 8000, cashEx: 0 }, 'and so is a half-typed nothing')
}

// ── What the return sees ────────────────────────────────────
{
  // The whole point. taxSides is what the BAS and the P&L are built from.
  const r = splitBooks({
    invoices: [split], materials: [], labour: [], expenses: [],
    cashJobIds: new Set<string>(), taxRate: 0.25,
  })
  eq(r.books.income, 5000,
     'the declared income is the invoiced half ex GST — the cash is not in it')
  // This used to assert 0, on the reasoning that an invoice on a live job is
  // a live sale. That is true of the invoiced half and not of the other one:
  // the cash half is money that arrived and is not declared, which is the
  // definition of off-books income. Asserting 0 left it in no figure at all,
  // so the work's costs were counted while the money that paid for them was
  // not.
  eq(r.offBooks.income, 3000,
     'the cash half is off-books income, because that is what it is')
  eq(r.gstCollected, 500, 'the BAS collects GST on the invoiced half and on nothing else')

  ok(billedIncGST(split) > r.books.income,
     'the job knows about more money than the return does, which is the arrangement being recorded')
}

// ── What is still owed ──────────────────────────────────────
{
  eq(calcOwed(split), 0, 'the invoiced half paid in full leaves nothing owing')
  eq(calcOwed({ ...split, received: 0 }), 5500,
     'and an unpaid split invoice owes the invoiced amount, not the whole eight thousand — '
     + 'cash is taken, not chased')
}

// ── Across a job ────────────────────────────────────────────
{
  eq(cashPartTotal([split, plain, { extra: { cash_part_ex: 450 } }]), 3450, 'cash adds up across invoices')
  eq(cashPartTotal([]), 0, 'a job with no invoices has no cash')
  eq(cashPartTotal([{ extra: { cash_part_ex: 'nonsense' } }]), 0, 'and junk in the column reads as none')
  eq(cashPartTotal([{ extra: { cash_part_ex: -200 } }]), 0,
     'a negative cash part cannot reduce what a job was billed')
}

// ── The cash half reaches the figures it should ─────────────
// Two halves of one job, and both were wrong in the same direction: the cash
// half appeared in no business figure, while every cost of the work it paid
// for appeared in full. So a split job dragged the margin down and gave
// nothing to the revenue the margin divides by.
{
  // $8,000 of work: $5,000 invoiced, $3,000 cash. $4,000 of cost against it.
  const r = splitBooks({
    invoices: [split],
    materials: [{ job_id: 'NP-1', cost_ex_gst: 2500, gst: 250 }],
    labour: [{ job_id: 'NP-1', cost: 1500 }],
    expenses: [],
    cashJobIds: new Set<string>(),
    taxRate: 0.25,
  })

  eq(r.books.income, 5000, 'the declared side is the invoice, exactly as the client received it')
  eq(r.gstCollected, 500, 'and the GST is the invoice’s own, untouched by the cash half')
  eq(r.offBooks.income, 3000, 'the cash half lands on the cash line')
  eq(r.tax, 250,
     'the tax is assessed on the declared half less the deductible costs — 1,000 of taxable '
     + 'profit, not the 4,000 the job actually made')
  ok(r.books.income + r.offBooks.income === 8000,
     'the two sides never overlap: every dollar is on exactly one of them')

  // The business margin on the whole job, which is what the dashboard shows.
  const billed = billedExGST(split)
  eq(billed, 8000, 'the job was billed eight thousand')
  eq(Math.round(((billed - 4000) / billed) * 100), 50,
     'so the margin is 50% — reading the invoiced half alone it was 20%, and a job at a '
     + 'perfectly good margin read like a bad one')
}

// An off-books invoice that also carries a cash part: both halves are cash,
// and neither may be dropped or counted twice.
{
  const r = splitBooks({
    invoices: [{ ...split, extra: { ...split.extra, off_books: true } }],
    materials: [], labour: [], expenses: [],
    cashJobIds: new Set<string>(), taxRate: 0.25,
  })
  eq(r.books.income, 0, 'an off-books invoice declares nothing')
  eq(r.gstCollected, 0, 'and collects no GST')
  eq(r.offBooks.income, 8000, 'both halves are cash, counted once each')
}

// A plain invoice is untouched by any of this.
{
  const r = splitBooks({
    invoices: [plain], materials: [], labour: [], expenses: [],
    cashJobIds: new Set<string>(), taxRate: 0.25,
  })
  eq([r.books.income, r.offBooks.income], [invExGST(plain), 0],
     'an invoice with no cash part puts nothing on the cash line')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
