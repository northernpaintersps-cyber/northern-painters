// The GST note on the quote document.
//
// A quote PRECEDES the job, so nothing on the quote side can look up whether
// the job will be cash — there is no job yet to ask. That is why every quote
// carried "Note: 10% GST to be added on top of the quoted price" regardless,
// and why the fix is a flag on the quote rather than a lookup: it is the one
// thing about a cash job that has to be known before the work is won.
//
// Nothing else in the document moves. That matters more than usual here,
// because this is the page the client signs, and until now no test called
// buildQuoteHTML at all — the comment at the top of quoteDoc.ts claims a test
// pins its output and there wasn't one. So the ordinary quote is asserted
// character for character against the cash one, and the only permitted
// difference is the two places GST is named.

import { buildQuoteHTML } from '@/lib/quoteDoc'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) => {
  const same = JSON.stringify(a) === JSON.stringify(b)
  if (!same) { fail++; console.log('FAIL', m, '— got', JSON.stringify(a), 'want', JSON.stringify(b)) }
  else console.log('ok  ', m)
}

const base = {
  docType: 'Quotation', to: 'Jenny Dew', proj: 'Interior Painting',
  site: '56 Leycester St', jobType: 'Interior Painting',
  qno: '091226', dur: '3.0 days',
  coatRows: [{ sub: 'Walls', sys: 'Low Sheen Acrylic', coats: '2', app: 'Roller', mat: 'Wash & Wear' }],
  lines: [{ desc: 'Interior Painting (labour & materials)', total: 535 }],
  origin: 'https://paint-smart.netlify.app',
}

const booksDoc = buildQuoteHTML(base)
const cashDoc = buildQuoteHTML({ ...base, noGst: true })

// ── The ordinary quote is untouched ─────────────────────────
{
  ok(booksDoc.includes('Total ex GST'), 'an ordinary quote still labels the total "Total ex GST"')
  ok(booksDoc.includes('Note: 10% GST to be added on top of the quoted price'),
     'and still carries the GST note word for word')
  ok(booksDoc.includes('$588.50'), 'with the GST-inclusive figure worked out — 535 + 10%')
  ok(booksDoc.includes('$535.00'), 'and the ex-GST total itself')
  ok(booksDoc.includes('class="gst-note"'), 'in the note box it has always used')

  // Omitting the flag entirely must behave exactly as before it existed.
  eq(buildQuoteHTML({ ...base, noGst: false }), booksDoc,
     'noGst: false is identical to not passing it at all')
}

// ── The cash quote says the amount and nothing about tax ────
{
  ok(!cashDoc.includes('<div class="gst-note">'), 'the cash quote has no GST note box')
  ok(!cashDoc.includes('$588.50'), 'and nowhere states a figure 10% above the quoted price')
  ok(cashDoc.includes('$535.00'), 'while the quoted price itself is still there')

  // The strongest form of "nothing about tax": the word does not appear in
  // anything the client reads. The <style> block is excluded because the
  // shared stylesheet still defines .gst-note, which nobody sees and which is
  // not worth making conditional.
  const visible = cashDoc.replace(/<style>[\s\S]*?<\/style>/, '')
  const mentions = (visible.match(/GST/gi) ?? []).length
  eq(mentions, 0, 'the word GST does not appear anywhere a client reads it')
  // Named as the three phrases rather than a count: a count also matches the
  // `gst-note` class on the div, which is how the first draft of this came to
  // expect three and find four.
  for (const phrase of ['Total ex GST', '10% GST', 'Total inc. GST']) {
    ok(booksDoc.includes(phrase), `an ordinary quote still says "${phrase}"`)
    ok(!cashDoc.includes(phrase), `and a cash quote does not`)
  }
  ok(cashDoc.includes('>Total<'), 'the total is labelled simply "Total"')

  // Not replaced by a note of its own. A client reading "cash job" on a
  // document they keep is a different conversation from the one a quote is
  // having — the same rule the messages settled on.
  ok(!/cash/i.test(visible), 'and the document does not announce that it is a cash job')
}

// ── Nothing else differs ────────────────────────────────────
{
  // Put the two documents back into one shape and they must be identical.
  // Anything else that moved would show up here, which is the point.
  const normalise = (s: string) => s
    .replace(/\n<div class="gst-note">[\s\S]*?<\/div>/, '')
    .replace(/>Total ex GST</, '>Total<')
  eq(normalise(cashDoc), normalise(booksDoc),
     'outside the two places GST is named, the documents are character for character the same')

  // And the price table itself adds up the same way either way.
  for (const lines of [
    [{ desc: 'One', total: 535 }],
    [{ desc: 'Interior', total: 4000 }, { desc: 'Exterior', total: 2999.99 }],
    [{ desc: 'Nothing', total: 0 }],
  ]) {
    const want = lines.reduce((s, l) => s + l.total, 0)
    const money = '$' + want.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    ok(buildQuoteHTML({ ...base, lines, noGst: true }).includes(money),
       `a cash quote totalling ${money} prints that figure`)
    ok(buildQuoteHTML({ ...base, lines }).includes(money),
       `and so does the invoiced one`)
  }
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
