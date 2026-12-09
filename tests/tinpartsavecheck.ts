// The part a tin was assigned to, kept alive.
//
// Saving it was never the problem: captureState writes `paintRows` whole and
// restoreState reads it back whole, so `part` rides along with the product,
// the litres and the tins without anything being told about it. The source
// assertion at the bottom is what holds that — the day somebody rebuilds the
// rows field by field on the way back in is the day the assignment starts
// disappearing on reopen, and it would disappear silently.
//
// What WAS broken is everything else that happens to a row:
//
//   · regenerating the estimate replaced every row with a fresh one per
//     library product, dropping the part each had been assigned;
//   · deleting a part, or switching the split from groups to services, left
//     the assignment pointing at an id that no longer exists.
//
// The second one is worse than it looks. An assignment is what makes the
// quote price from its parts rather than from the shared percentages, so a
// stale id would flip the whole quote's pricing basis on behalf of a part
// nobody can see.

import { tinsByPart, keepTinParts } from '@/lib/paintMaths'
import fs from 'fs'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

/** A 15 L drum at $400, and a 4 L tin at $100. */
const drum = { product: 'Weathershield Low Sheen', part: 'ext', qty: { 15: 1 }, price: { 15: 400 } }
const tin = { product: 'Ceiling White', part: 'int', qty: { 4: 1 }, price: { 4: 100 } }
const loose = { product: 'Undercoat', qty: { 10: 1 }, price: { 10: 150 } }

// ── Totalling what is on each part ──────────────────────────
{
  eq(tinsByPart([drum, tin, loose], ['int', 'ext']), { ext: 400, int: 100 },
     'each part carries the tins assigned to it, and an unassigned row stays shared')
  eq(tinsByPart([drum, tin, loose]), { ext: 400, int: 100 },
     'with no split to check against, the assignments are kept as typed')
  eq(tinsByPart([]), {}, 'no rows is no assignment')
  eq(tinsByPart(null), {}, 'and neither is nothing at all')
  eq(tinsByPart([loose], ['int', 'ext']), {},
     'a quote where nothing is assigned reports nothing, so the quote keeps pricing as it did')

  // Two drums on one part add up rather than the second replacing the first.
  eq(tinsByPart([drum, { ...drum, qty: { 10: 1 }, price: { 10: 250 } }], ['ext']), { ext: 650 },
     'two rows on one part add together')
}

// ── A part that is gone ─────────────────────────────────────
{
  eq(tinsByPart([drum, tin], ['int']), { int: 100 },
     'a drum assigned to a deleted part falls back to shared rather than sitting on nothing')
  eq(tinsByPart([drum, tin], []), {},
     'and an empty split keeps none of them — which is also how the quote stops pricing from parts')

  // Switching the split basis mints new ids, so EVERY assignment dangles at
  // once. The quote has to go back to pricing the way it did before any of
  // them were made.
  eq(tinsByPart([drum, tin], ['svc-prep', 'svc-paint']), {},
     'changing the split basis drops every assignment instead of stranding the money')

  eq(tinsByPart([{ ...drum, part: '  ' }], ['ext']), {},
     'a blank part is no assignment, not an assignment to a part called blank')
}

// ── Regenerating keeps the decision ─────────────────────────
{
  const before = [drum, tin, loose]
  // What the generator produces: same products, fresh rows, no parts.
  const fresh = [
    { id: 'p1', product: 'Weathershield Low Sheen', litres: 14, qty: {}, price: {} },
    { id: 'p2', product: 'Ceiling White', litres: 3, qty: {}, price: {} },
    { id: 'p3', product: 'Undercoat', litres: 9, qty: {}, price: {} },
  ]

  const kept = keepTinParts(fresh, before)
  eq(kept.map(r => r.part), ['ext', 'int', undefined],
     'each rebuilt row comes back on the part its product was assigned to')
  eq(kept.map(r => r.litres), [14, 3, 9],
     'while the litres are for the generator to decide again')
  eq(kept.map(r => r.id), ['p1', 'p2', 'p3'], 'and the fresh rows keep their own ids')

  // Matched on the product, so a relisting that changes only case or spacing
  // does not lose the assignment.
  eq(keepTinParts([{ product: '  WEATHERSHIELD LOW SHEEN ' }], before).map(r => r.part), ['ext'],
     'case and surrounding space are ignored when matching the product')

  // A product that was not there before has no part to inherit.
  eq(keepTinParts([{ product: 'Enamel Gloss' }], before).map(r => r.part), [undefined],
     'a product new to the quote comes back unassigned')

  eq(keepTinParts(fresh, []).map(r => r.part), [undefined, undefined, undefined],
     'nothing assigned before means nothing assigned after')
  eq(keepTinParts(fresh, null).map(r => r.part), [undefined, undefined, undefined],
     'and no previous rows at all is not an error')

  // Two rows of one product, only the first assigned: the blank second must
  // not undo the first.
  eq(keepTinParts([{ product: 'Ceiling White' }],
                  [tin, { product: 'Ceiling White', qty: {}, price: {} }]).map(r => r.part),
     ['int'], 'a later unassigned row of the same product does not undo an earlier assignment')

  // The same product bought for BOTH parts, as two rows. The rebuild has one
  // row to put it on and cannot honour both, so it carries nothing over: an
  // assignment that comes back visibly empty gets made again, and one that
  // comes back quietly half right does not.
  eq(keepTinParts([{ product: 'Ceiling White' }],
                  [tin, { ...tin, part: 'ext' }]).map(r => r.part),
     [undefined], 'a product that was on two different parts comes back on neither')
  // Padding is not a disagreement. Case is: a part id is generated, never
  // typed, so two ids differing in case are two different parts.
  eq(keepTinParts([{ product: 'Ceiling White' }],
                  [tin, { ...tin, part: '  int  ' }]).map(r => r.part),
     ['int'], 'the same id padded with space on one row is still one part')

  // An unnamed product must not collect every unnamed row's part.
  eq(keepTinParts([{ product: '' }], [{ product: '', part: 'ext' }]).map(r => r.part), [undefined],
     'a row with no product name inherits nothing, since the name is the only thing matching them')
}

// ── The save itself ─────────────────────────────────────────
{
  const src = fs.readFileSync('src/pages/QuotingTool.tsx', 'utf8').replace(/\r/g, '')

  ok(/\n\s*paintRows,/.test(src) || /\bpaintRows\b/.test(src.split('function captureState')[1]?.split('}')[0] ?? ''),
     'captureState saves paintRows')

  // Whole, not field by field. A remap on the way back in is how a field
  // added to the row later goes missing on reopen without anybody noticing.
  ok(/setPaintRows\(d\.paintRows \?\? \[\]\)/.test(src),
     'restoreState reads the rows back whole, so every field on them survives — part included')
  ok(!/setPaintRows\(\s*\(d\.paintRows[^)]*\)\.map/.test(src),
     'and does not rebuild them field by field, which would silently drop part')

  // The regenerate path must go through keepTinParts rather than replacing
  // the rows outright.
  const regen = src.includes('keepTinParts(')
  ok(regen, 'regenerating the estimate carries the assignments over')
  ok(!/setPaintRows\(materials\.rows\.length/.test(src),
     'and no longer replaces the rows outright, which is what dropped them')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
