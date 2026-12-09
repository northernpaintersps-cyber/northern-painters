// Pinning a shared cost to one part: hire, extra materials, consumables.
//
// Paint can be attributed from the surfaces it went on. A scaffold cannot:
// there is no surface that says "scaffold", so a hire line is either pinned
// to a part by hand or shared across the parts by cost. Same for the extra
// materials and the consumables.
//
// The rule that matters, and the one this file is here to hold: a figure
// pinned to one part is that part's own, and the parts that said nothing
// share what is LEFT of the job's figure. Not nothing. The consumables box
// used to replace the job's total with the sum of the parts that had been
// typed into, so pinning $300 of masking to the exterior quietly took the
// interior's masking off the quote and lowered the price.

import { priceGroups, directCosts } from '@/lib/quoteSplit'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)
const r2 = (n: number) => Math.round(n * 100) / 100

const defs = [
  { id: 'in', label: 'Interior', keys: ['walls'] },
  { id: 'ex', label: 'Exterior', keys: ['weatherboards'] },
]
/** Equal direct cost either side, so a shared cost splits 50/50 when shared. */
const direct = directCosts({
  keys: ['walls', 'weatherboards'],
  labourByKey: { walls: 1000, weatherboards: 1000 },
  materialsByKey: { walls: 500, weatherboards: 500 },
})

const base = {
  labourCost: 2000, materialsTotal: 1000,
  adjLab: 2000, adjMat: 1000,
  contingency: 0, waste: 0, overheadPct: 0, travelCost: 0,
  consTotal: 0, extraMatTotal: 0, equipTotal: 0,
}
const price = (over: Record<string, unknown>) => priceGroups(defs, direct, { ...base, ...over } as any)
const totals = (ps: ReturnType<typeof priceGroups>) => ps.map(p => r2(p.total))
const sum = (ps: ReturnType<typeof priceGroups>) => r2(ps.reduce((t, p) => t + p.total, 0))

// ── Shared by default ───────────────────────────────────────
{
  const ps = price({ equipTotal: 800 })
  eq(totals(ps), [1900, 1900], 'an unpinned scaffold is shared across the parts by cost')
  eq(sum(ps), 3800, 'and the parts still sum to the job')
}

// ── Pinned whole ────────────────────────────────────────────
{
  const ps = price({ equipTotal: 800, equipByPart: { ex: 800 } })
  eq(totals(ps), [1500, 2300], 'pinned to the exterior, the exterior carries all of it')
  eq(sum(ps), 3800, 'pinning moves money between parts and never into or out of the job')
}

// ── Pinned in part: the rest share the remainder ────────────
{
  // The case the consumables box got wrong. $800 of hire, $300 of it the
  // exterior's own: the interior must still carry the other $500, not zero.
  const ps = price({ equipTotal: 800, equipByPart: { ex: 300 } })
  eq(totals(ps), [2000, 1800],
     'a part that said nothing shares what is left — not nothing, and not the whole again')
  eq(sum(ps), 3800, 'and the job is unchanged')
}

// ── Consumables, hire and extras all follow one rule ────────
{
  for (const [field, byField] of [
    ['consTotal', 'consByPart'], ['equipTotal', 'equipByPart'], ['extraMatTotal', 'extraMatByPart'],
  ] as const) {
    const ps = price({ [field]: 600, [byField]: { in: 600 } })
    eq(totals(ps), [2100, 1500], `${field} pinned whole to the interior`)
    eq(sum(ps), 3600, `${field} pinned does not change the job`)
    const part = price({ [field]: 600, [byField]: { in: 200 } })
    eq(sum(part), 3600, `${field} pinned in part does not change the job either`)
    eq(totals(part), [1700, 1900], `${field}: the interior's 200, the exterior the other 400`)
  }
}

// ── A pin bigger than the job's own figure ──────────────────
{
  // Nothing is left to share, and the pinned figure is still honoured — the
  // quote builder raises its own total to the sum in that case, which is the
  // only way the parts can sum to the headline.
  const ps = price({ equipTotal: 800, equipByPart: { ex: 1000 } })
  eq(totals(ps), [1500, 2500], 'the pin is honoured and there is nothing left to share')
  eq(sum(ps), 4000, 'so the job carries the larger figure, which is what was typed per part')
}

// ── Percentages apply to a pinned cost like any other ───────
{
  // Overhead is charged on the subtotal, so a part carrying the scaffold
  // carries the overhead on it too. Otherwise pinning it would quietly
  // discount it.
  const ps = price({ equipTotal: 800, equipByPart: { ex: 800 }, overheadPct: 10, adjusted: true })
  ok(ps[1].total > ps[0].total + 800, 'the part holding the hire carries the overhead on it')
  eq(sum(ps), r2(3000 * 1.1 + 800 * 1.1), 'and the job is its own total plus overhead, as before')
}

// ── A pin left behind by a deleted part ───────────────
// A part deleted, or the split basis changed from groups to services, leaves
// every pin behind it pointing at an id that no longer exists. The money has
// to come back to the parts that do exist rather than sitting on nothing —
// the same answer allocateMaterials gives a stale material pin and tinsByPart
// gives a stale paint row.
//
// This held already. It is pinned here because it held by accident: `assigned`
// sums over the LIVE parts, so an unknown id contributes nothing to it and
// falls into the spare by itself. Someone summing over Object.values of the
// pin map instead — which reads as the more obvious way to total it — would
// take the ghost's money out of the quote without changing a visible figure.
{
  for (const [field, byField] of [
    ['consTotal', 'consByPart'], ['equipTotal', 'equipByPart'],
    ['extraMatTotal', 'extraMatByPart'],
  ] as const) {
    const ghost = price({ [field]: 800, [byField]: { 'grp-deleted': 300 } })
    const none = price({ [field]: 800 })
    eq(totals(ghost), totals(none),
       `${field}: a pin on a deleted part prices exactly as no pin at all`)
    eq(sum(ghost), 3800, `${field}: and the job still carries its whole figure`)

    // One live pin and one ghost: the live one is honoured, the ghost's money
    // goes back into what the rest share.
    const mixed = price({ [field]: 800, [byField]: { ex: 500, 'grp-deleted': 300 } })
    eq(sum(mixed), 3800, `${field}: a live pin beside a ghost leaves the job whole`)
    eq(totals(mixed), totals(price({ [field]: 800, [byField]: { ex: 500 } })),
       `${field}: and prices as though the ghost were not there`)
  }
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
