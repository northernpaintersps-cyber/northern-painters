// Two separate builds, one document.
//
// The interior and the exterior were quoted apart: different substrates, a
// different programme, a price each arrived at on its own. What is protected
// here is the join — that the client gets one line per build and one total,
// that the coating schedule reads as one schedule rather than the same
// surface listed twice, and that two quotes which were never for the same
// job cannot be joined by accident.

import {
  combinePieces, mergeCoatRows, coatRowsFor, piecePrice, newSection,
  unpricedSections, combineProblems, type QuotePiece,
} from '@/lib/quoteSections'
import { emptySubstrates, newSubLine, type SubEntry } from '@/lib/substrates'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

const subs = (q: Record<string, number>): Record<string, SubEntry> => {
  const b = emptySubstrates()
  for (const [k, v] of Object.entries(q)) b[k] = { ...b[k], inc: true, lines: [{ ...newSubLine(), qty: v }] }
  return b
}

const piece = (label: string, price: number, days: number, substrates: Record<string, SubEntry>): QuotePiece =>
  ({ label, price, days, coatRows: coatRowsFor(substrates) })

// ── The join ────────────────────────────────────────────────
{
  const inside = piece('Interior', 11500, 6, subs({ ceilings: 120, walls: 310 }))
  const outside = piece('Exterior', 8200, 3, subs({ weatherboards: 180, eaves: 45 }))
  const out = combinePieces([inside, outside])

  eq(out.lines, [
    { desc: 'Interior (labour & materials)', total: 11500 },
    { desc: 'Exterior (labour & materials)', total: 8200 },
  ], 'one priced line per build, named as the client agreed them')
  eq(out.total, 19700, 'and one total across both')
  eq(out.days, 9, 'with the durations added, because the crew is on site for both')

  // The rest of the document is one document, not two stapled together.
  eq(out.coatRows.map(r => r.sub),
     ['Ceilings', 'Walls', 'Weatherboards (ext)', 'Eaves and soffits (ext)'],
     'the coating schedule is merged into one set, in substrate order')
  ok(out.coatRows.every(r => !r.part),
     'with no section column, because no surface is in two of them')
}

// ── The same surface in both builds ─────────────────────────
{
  // Specified identically, it is one row. Printing it twice invites the
  // question of what the difference is when there is none.
  const a = piece('Stage 1', 5000, 2, subs({ ceilings: 60 }))
  const b = piece('Stage 2', 4000, 2, subs({ ceilings: 40 }))
  const out = combinePieces([a, b])
  eq(out.coatRows.length, 1, 'the same surface coated the same way is one row')
  ok(!out.coatRows[0].part, 'and needs no section name against it')
  eq(out.total, 9000, 'while both prices still stand on their own line')
}
{
  // Coated differently, both rows stay — and now the section name earns its
  // place, so the difference reads as deliberate rather than as a mistake.
  const s1 = subs({ ceilings: 60 })
  const s2 = subs({ ceilings: 40 })
  s2.ceilings = { ...s2.ceilings, coat: { ...s2.ceilings.coat!, topCoats: 3 } }
  const out = combinePieces([
    { label: 'Main house', price: 5000, days: 2, coatRows: coatRowsFor(s1) },
    { label: 'Granny flat', price: 4000, days: 2, coatRows: coatRowsFor(s2) },
  ])
  eq(out.coatRows.length, 2, 'the same surface coated differently keeps both rows')
  eq(out.coatRows.map(r => r.part), ['Main house', 'Granny flat'],
     'each named, so the client can see which price covers which specification')
}

// ── Nothing to join ─────────────────────────────────────────
{
  const only = combinePieces([piece('Interior', 11500, 6, subs({ ceilings: 120 }))])
  eq(only.lines.length, 1, 'one build prints one line, as it always did')
  eq(only.total, 11500, 'at its own price')
}
eq(combinePieces([]), { lines: [], coatRows: [], total: 0, days: 0 },
   'nothing to combine produces nothing rather than an empty priced line')
{
  // A section started and abandoned must not print a $0 line the client
  // reads as free work.
  const out = combinePieces([
    piece('Interior', 11500, 6, subs({ ceilings: 120 })),
    { label: 'Exterior', price: 0, days: 0, coatRows: [] },
  ])
  eq(out.lines.length, 1, 'an empty section is left out of the document entirely')
  eq(out.total, 11500, 'and adds nothing to the total')
}

// ── Which price a build is quoted at ────────────────────────
eq(piecePrice(12000, 11500), 12000, 'a locked price is what the client is charged')
eq(piecePrice(null, 11500), 11500, 'with the computed figure standing in until one is locked')
eq(piecePrice(0, 11500), 11500, 'a zero lock is no lock')
eq(piecePrice(null, null), 0, 'and an unpriced build is zero, not NaN')

// ── Sections still being built ──────────────────────────────
{
  const a = { ...newSection('Interior'), summary: { price: 11500, days: 6, coatRows: [] } }
  const b = newSection('Exterior')
  eq(unpricedSections([a, b], a.id), ['Exterior'],
     'a section with no price yet is named, so the gap is actionable')
  eq(unpricedSections([a, b], b.id), [],
     'except the one being edited, whose price is live in the builder')
  ok(newSection('Interior').id !== newSection('Interior').id,
     'two sections named the same are still two sections')
}

// ── Refusing to join what was never one job ─────────────────
{
  const q = (client: string, address: string, price: number | null) =>
    ({ client, address, locked_price: price, quote_ex_gst: price ?? 0 })

  eq(combineProblems([q('Whelan', '12 Esmonde St', 11500), q('Whelan', '12 Esmonde St', 8200)]), [],
     'two priced quotes for one client at one site combine cleanly')

  ok(combineProblems([q('Whelan', '12 Esmonde St', 11500)])[0].includes('at least two'),
     'one quote is not a combination')

  const twoClients = combineProblems([q('Whelan', '12 Esmonde St', 1), q('Ngata', '12 Esmonde St', 1)])
  ok(twoClients.some(p => p.includes('different clients')),
     'two clients is refused — one name would print over work that is not theirs')

  const twoSites = combineProblems([q('Whelan', '12 Esmonde St', 1), q('Whelan', '3 Kenzi Rise', 1)])
  ok(twoSites.some(p => p.includes('different sites')), 'and so is two sites')

  const unpriced = combineProblems([q('Whelan', '12 Esmonde St', 11500), q('Whelan', '12 Esmonde St', null)])
  ok(unpriced.some(p => p.includes('no price yet')), 'an unpriced quote is named rather than printed as $0')

  // A blank field is missing, not a disagreement — refusing on it would
  // block a perfectly ordinary pair.
  eq(combineProblems([q('Whelan', '', 1), q('Whelan', '12 Esmonde St', 1)]).length, 0,
     'a blank site on one of them is not a conflict')
}

// ── A cash quote and an invoiced one are not one document ──
// The combined document has ONE price table, one total and one GST note. So
// a mixed pair either prints the note over work that carries no GST, or drops
// it from work that does and under-quotes that work by 10%. Neither is
// visible on the page afterwards, which is why this refuses rather than
// choosing.
{
  const g = (noGst: boolean | undefined) => ({
    client: 'Whelan', address: '12 Esmonde St', locked_price: 5000, quote_ex_gst: 5000,
    state: noGst === undefined ? {} : { noGst },
  })

  const mixed = combineProblems([g(true), g(false)])
  ok(mixed.some(p => p.includes('cash quote')), 'a cash quote and an invoiced one is refused')

  eq(combineProblems([g(true), g(true)]), [], 'two cash quotes combine cleanly')
  eq(combineProblems([g(false), g(false)]), [], 'and so do two invoiced ones')

  // An older quote has no flag at all. That has to read as on the books — the
  // default everywhere else — or every quote saved before today would stop
  // combining with every quote saved after it.
  eq(combineProblems([g(undefined), g(undefined)]), [],
     'two quotes saved before the flag existed still combine')
  eq(combineProblems([g(undefined), g(false)]), [],
     'and a quote with no flag combines with an invoiced one')
  ok(combineProblems([g(undefined), g(true)]).some(p => p.includes('cash quote')),
     'while no flag against an explicit cash quote is the conflict it looks like')
}

// ── The schedule a build produces ───────────────────────────
{
  const rows = coatRowsFor(subs({ ceilings: 120, eaves: 45 }), { ceilings: { product: 'Dulux Ceiling White', colour: 'Vivid White' } })
  eq(rows.length, 2, 'one row per measured substrate')
  ok(rows[0].mat.includes('Vivid White'), 'carrying the specified colour, so the client sees their own schedule back')
  ok(rows[1].sub.includes('(ext)'), 'and exterior work is marked as such')
  eq(coatRowsFor(subs({})), [], 'a build with nothing measured has no schedule')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
