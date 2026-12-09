// Allocating a whole product to one part by hand.
//
// By default a product's cost follows its litres onto the surfaces that asked
// for it, and each part carries its own surfaces' share. That is right for
// paint on a wall and wrong for a tin bought for one part of the job: the
// exterior sealer that happened to touch an interior feature wall was split
// across both parts, so neither part's materials figure matched what would
// actually be bought for it on the day.
//
// Pinning a product moves money between parts. It must never move money into
// or out of the job, which is what most of this file is about.

import { partMaterials, partPaintTotal, allocateMaterials } from '@/lib/partMaterials'
import { directCosts, priceGroups } from '@/lib/quoteSplit'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

/** 20 L of undercoat over an interior wall (5 L) and the weatherboards (15 L). */
const rows = [
  { product: 'Undercoat', size: '10L', litres: 20, cost: 160 },
  { product: 'Wash & Wear', size: '10L', litres: 30, cost: 300 },
]
const litresFor = {
  'Undercoat': { walls: 5, weatherboards: 15 },
  'Wash & Wear': { walls: 30 },
}
const defs = [
  { id: 'in', keys: ['walls'] },
  { id: 'ex', keys: ['weatherboards'] },
]
const ids = defs.map(d => d.id)

// ── Nothing pinned is exactly what it always was ────────────
{
  const a = allocateMaterials(rows, litresFor, {}, ids)
  eq(a.byPart, {}, 'with no pins no part carries materials of its own')
  eq(a.byKey, { walls: 340, weatherboards: 120 },
     'and every dollar reaches a surface by the litres rule, as before any of this existed')
  eq(allocateMaterials(rows, litresFor).byKey, a.byKey,
     'passing no pins at all is the same thing')
}

// ── Pinned: the whole tin, one part ─────────────────────────
{
  const pins = { 'Undercoat': 'ex' }
  const a = allocateMaterials(rows, litresFor, pins, ids)
  eq(a.byPart, { ex: 160 }, 'the exterior carries the whole undercoat, not its 15 of 20 litres')
  eq(a.byKey, { walls: 300 },
     'and the undercoat is out of the surface pool entirely — no part counts it twice')

  const sum = Object.values(a.byPart).reduce((x, y) => x + y, 0)
    + Object.values(a.byKey).reduce((x, y) => x + y, 0)
  eq(sum, 460, 'pinning moves money between parts and never into or out of the job')

  const m = partMaterials(rows, litresFor, defs, pins)
  eq(m.byPart.ex.map(l => [l.product, l.litres, l.cost, !!l.pinned]),
     [['Undercoat', 20, 160, true]], 'the list says all 20 litres, marked as placed by hand')
  eq(m.byPart.in.map(l => l.product), ['Wash & Wear'],
     'and the interior has only what is still its own')
  eq(partPaintTotal(m.byPart.ex) + partPaintTotal(m.byPart.in), 460,
     'the two lists still sum to the whole job')
}

// ── A pin cannot leak money out of the parts ────────────────
{
  // The part was deleted after the pin was set. Falling back to the surfaces
  // is the only safe answer: a pin to a part that does not exist would take
  // the money out of every part's price while leaving it in the quote total.
  const a = allocateMaterials(rows, litresFor, { 'Undercoat': 'gone' }, ids)
  eq(a.byPart, {}, 'a pin to a deleted part is not honoured')
  eq(a.byKey, { walls: 340, weatherboards: 120 }, 'the surfaces carry it again')

  const m = partMaterials(rows, litresFor, defs, { 'Undercoat': 'gone' })
  eq(m.byPart.ex.map(l => l.litres), [15], 'and the lists go back to the litres rule too')

  eq(allocateMaterials(rows, litresFor, { 'Undercoat': 'ex' }).byPart, { ex: 160 },
     'with no part list given the pin is taken at its word')
  eq(allocateMaterials(rows, litresFor, { 'Undercoat': '  ' }, ids).byPart, {},
     'and blank is no pin')
}

// ── Pinning a product off the unassigned pile ───────────────
{
  // Weatherboards in no part: by the litres rule 120 of the 160 is priced
  // nowhere. Pinned, the part buys the tin — which is what happens in reality.
  const loose = [{ id: 'in', keys: ['walls'] }]
  const bare = partMaterials(rows, litresFor, loose)
  eq(partPaintTotal(bare.unassigned), 120, 'unpinned, the exterior litres are in nobody’s list')

  const m = partMaterials(rows, litresFor, loose, { 'Undercoat': 'in' })
  eq(m.unassigned, [], 'pinned, nothing is left over')
  eq(partPaintTotal(m.byPart.in), 460, 'and the one part holds the whole job')
}

// ── Two parts cannot both claim a product ───────────────────
{
  // The map is product -> part, so the last word wins and the product appears
  // once. A product in two parts would be a tin billed twice.
  const m = partMaterials(rows, litresFor, defs, { 'Wash & Wear': 'ex' })
  eq(m.byPart.in.map(l => l.product), ['Undercoat'],
     'the interior loses the product pinned away from it, and keeps what is still split')
  eq(partPaintTotal(m.byPart.ex), 420,
     'the exterior has the whole Wash & Wear plus its own 15 litres of undercoat')
  eq(partPaintTotal(m.byPart.in) + partPaintTotal(m.byPart.ex), 460, 'still the whole job, once')
}

// ── Edges ───────────────────────────────────────────────────
{
  eq(allocateMaterials([], {}, { x: 'in' }, ids), { byKey: {}, byPart: {} }, 'no rows, no money')
  // A product nothing asked for: unpinned it reaches nobody, because there is
  // no surface to carry it. Pinned, it is somebody's.
  const odd = [{ product: 'Odd', size: '4L', litres: 4, cost: 40 }]
  eq(allocateMaterials(odd, {}, {}, ids), { byKey: {}, byPart: {} },
     'a product on no surface reaches no part on its own')
  eq(allocateMaterials(odd, {}, { Odd: 'in' }, ids).byPart, { in: 40 },
     'but it can be allocated to one by hand')
}

// ── A pin carries no junk into the price ──────────────
//
// Everything above checks the allocation. This checks what the PRICE does
// with it, which is where a bad figure actually hurts.
//
// A pinned figure reaches priceGroups straight from the caller, where the
// by-surface figures have been through directCosts and come out sanitised.
// So a junk cost — a price field someone typed a stray character into — used
// to price the pinned part at NaN while the very same product unpinned
// priced at zero. A NaN spreads to the part total and from there to the
// quote, and a NaN on a quote in front of a client is the worst failure
// this code has.
{
  const parts = [{ id: 'in', label: 'Interior', keys: ['walls'] },
                 { id: 'ex', label: 'Exterior', keys: ['weatherboards'] }]
  const priceWith = (pins: Record<string, string> | undefined, cost: number) => {
    const alloc = allocateMaterials(
      [{ product: 'Odd', size: '10L', litres: 10, cost }],
      { Odd: { walls: 10 } }, pins, parts.map(x => x.id))
    const direct = directCosts({
      keys: ['walls', 'weatherboards'],
      labourByKey: { walls: 1000, weatherboards: 1000 },
      materialsByKey: alloc.byKey, materialsByPart: alloc.byPart,
    })
    return priceGroups(parts, direct, {
      labourCost: 2000, materialsTotal: 500, adjLab: 2000, adjMat: 500,
      contingency: 0, waste: 0, overheadPct: 0, travelCost: 0,
      consTotal: 0, equipTotal: 0, extraMatTotal: 0, adjusted: true,
    } as any)
  }

  for (const [label, junk] of [['NaN', NaN], ['Infinity', Infinity]] as const) {
    for (const [how, pins] of [['unpinned', undefined],
                               ['pinned', { Odd: 'ex' }]] as Array<[string, any]>) {
      const ps = priceWith(pins, junk as number)
      ok(ps.every(x => Number.isFinite(x.total)),
         `a ${label} cost ${how} leaves every part total a real number`)
      ok(ps.every(x => Number.isFinite(x.materials)),
         `a ${label} cost ${how} leaves every materials figure a real number`)
    }
  }

  // A good figure still prices, so the coercion has not flattened the real case.
  const good = priceWith({ Odd: 'ex' }, 500)
  ok(good[1].materials > good[0].materials,
     'and a real pinned cost still lands on the part it was pinned to')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
