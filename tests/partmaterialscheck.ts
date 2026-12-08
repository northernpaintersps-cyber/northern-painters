// What each priced part's materials money buys.
//
// A split quote already charged materials per part — every product's cost is
// spread across the substrates that called for it, and each part carries its
// own surfaces' share. What it could not say was what that money buys, so an
// interior-and-exterior quote showed one combined shopping list and left the
// estimator to work out by eye which half of 100 L belonged to which price.
//
// The thing that must hold, and the reason this is arithmetic and not a
// guess: the parts' lists and the quote's own materials figure are two views
// of the same litres, so they sum. If they ever stop summing, a part is being
// charged for paint it is not listed as buying.

import { partMaterials, partPaintTotal, paintLine } from '@/lib/partMaterials'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b),
     `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

// An interior and an exterior on one quote. Wash & Wear is interior only;
// Weathershield is exterior only; the undercoat is used on both.
const rows = [
  { product: 'Wash & Wear', size: '10L', litres: 40, cost: 400 },
  { product: 'Weathershield', size: '10L', litres: 60, cost: 720 },
  { product: 'Acrylic Undercoat', size: '10L', litres: 20, cost: 160 },
]
const litresFor = {
  'Wash & Wear': { walls: 30, ceilings: 10 },
  'Weathershield': { weatherboards: 50, fascia: 10 },
  'Acrylic Undercoat': { walls: 5, weatherboards: 15 },
}
const defs = [
  { id: 'int', keys: ['walls', 'ceilings'] },
  { id: 'ext', keys: ['weatherboards', 'fascia'] },
]

// ── Each part gets its own list ─────────────────────────────
{
  const r = partMaterials(rows, litresFor, defs)

  eq(r.byPart.int.map(p => p.product), ['Wash & Wear', 'Acrylic Undercoat'],
     'the interior buys its own paint, biggest cost first — and no Weathershield')
  eq(r.byPart.ext.map(p => p.product), ['Weathershield', 'Acrylic Undercoat'],
     'and the exterior buys its own')

  eq(r.byPart.int[0].litres, 40,
     'a part painting two substrates with one product gets one line, not two')
  eq(r.byPart.int[0].cost, 400, 'carrying the whole of that product, which only it uses')

  // The shared undercoat is the case the combined list could not answer.
  eq(r.byPart.int[1].litres, 5, 'five litres of the shared undercoat are the interior’s')
  eq(r.byPart.ext[1].litres, 15, 'and fifteen the exterior’s')
  eq([r.byPart.int[1].cost, r.byPart.ext[1].cost], [40, 120],
     'its cost follows its litres — a quarter and three quarters, part-tin included')

  eq(r.unassigned, [], 'with every surface in a part, nothing is left over')
}

// ── The lists sum to the quote ──────────────────────────────
{
  const r = partMaterials(rows, litresFor, defs)
  const whole = rows.reduce((s, x) => s + x.cost, 0)
  eq(partPaintTotal(r.byPart.int) + partPaintTotal(r.byPart.ext), whole,
     'the parts together buy exactly the quote’s materials — nothing lost, nothing counted twice')
  eq(partPaintTotal(r.byPart.int), 440, 'the interior at four hundred and forty')
  eq(partPaintTotal(r.byPart.ext), 840, 'the exterior at eight hundred and forty')

  const litres = (list: ReturnType<typeof partPaintTotal> extends never ? never : any[]) =>
    list.reduce((s: number, p: any) => s + p.litres, 0)
  eq(litres(r.byPart.int) + litres(r.byPart.ext), 120,
     'and the litres likewise — a litre is needed for one surface, which is in one part')
}

// ── Surfaces in no part ─────────────────────────────────────
{
  // The exterior part exists but nothing has been dragged into it yet. That
  // paint is in the quote's materials figure and in nobody's price, which is
  // the one thing the estimator has to be told.
  const r = partMaterials(rows, litresFor, [{ id: 'int', keys: ['walls', 'ceilings'] }])
  eq(r.byPart.int.map(p => p.litres), [40, 5], 'the interior takes what is its own')
  eq(r.unassigned.map(p => p.product), ['Weathershield', 'Acrylic Undercoat'],
     'and everything on an unassigned surface is reported, not silently dropped')
  eq(partPaintTotal(r.unassigned), 840, 'at what it costs, so the gap is a figure and not a feeling')
  eq(partPaintTotal(r.byPart.int) + partPaintTotal(r.unassigned),
     rows.reduce((s, x) => s + x.cost, 0),
     'the two still account for every dollar of the quote’s materials')
}

// ── Edges ───────────────────────────────────────────────────
{
  eq(partMaterials([], {}, defs).byPart, { int: [], ext: [] },
     'no products gives every part an empty list rather than no list')
  eq(partMaterials(rows, litresFor, []).unassigned.length, 3,
     'no parts at all leaves every product unassigned')

  // A product priced but attributed to nothing — it cannot be split, and
  // inventing a part for it would put it on a price at random.
  eq(partMaterials([{ product: 'Mystery', size: '4L', litres: 4, cost: 50 }], {}, defs),
     { byPart: { int: [], ext: [] }, unassigned: [] },
     'a product no surface asked for reaches no part — it stays in the quote total alone')

  // A key in two parts. The builder cannot produce this; a hand-edited saved
  // quote can, and a litre billed to both parts is worse than one billed to
  // the wrong one.
  const dupe = partMaterials(rows, litresFor,
    [{ id: 'a', keys: ['walls'] }, { id: 'b', keys: ['walls', 'weatherboards'] }])
  eq(dupe.byPart.a.map(p => p.litres), [30, 5],
     'a surface in two parts is counted in the first — thirty litres of walls and its undercoat')
  eq(dupe.byPart.b.map(p => p.product), ['Weathershield', 'Acrylic Undercoat'],
     'and not again in the second')

  eq(partPaintTotal(undefined), 0, 'a part with no list comes to nothing, not to NaN')
  eq(paintLine({ product: 'Wash & Wear', size: '10L', litres: 40, cost: 400 }),
     'Wash & Wear (10L): 40.0L', 'a line reads as what to order')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
