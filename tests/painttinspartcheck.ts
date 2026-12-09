// Tins bought for one part, charged to that part.
//
// The Paint Quantity Adjuster is where what the shop will actually charge
// enters the quote: you type the tin sizes, how many, and what each costs,
// and the total replaces the per-litre estimate. It pushes that total into
// the quote's materials override, `adjMat`.
//
// `adjMat` is not an amount, though. It is a SCALE: matScale = adjMat /
// materialsTotal, applied to every part's surface-derived materials. That is
// the right shape while the figure is one number for the whole job, and the
// wrong shape the moment it is tins, because a tin is bought for a part:
//
//   A 15 L drum of exterior low sheen at $400 and $100 of interior ceiling
//   white. The Adjuster says $500. Split by surface area — and the interior
//   has more area than the exterior here — the interior is charged most of
//   that $400 for paint that never goes near it, and the exterior is quoted
//   short on the drum it actually needs.
//
// So a row can name its part, and that part takes the money outright. The two
// facts that make this safe are the same pair the per-part percentages
// needed: with nothing named every figure is what it was to the cent, and
// with something named the money MOVES between parts rather than appearing
// or vanishing.

import { splitQuote, partsByGroup, type PricingInput } from '@/lib/quoteSplit'
import { emptySubstrates, newSubLine, type SubEntry } from '@/lib/substrates'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)
const near = (a: number, b: number, m: string) =>
  ok(Math.abs(a - b) < 0.02, `${m}${Math.abs(a - b) < 0.02 ? '' : ` — got ${a}, wanted ${b}`}`)

const subs = (q: Record<string, number>): Record<string, SubEntry> => {
  const b = emptySubstrates()
  for (const [k, v] of Object.entries(q)) b[k] = { ...b[k], inc: true, lines: [{ ...newSubLine(), qty: v }] }
  return b
}

// The interior carries more area than the exterior, which is what makes the
// old behaviour wrong in a way you can see in a number.
const substrates = subs({ ceilings: 120, walls: 310, weatherboards: 180, eaves: 45 })
const defs = partsByGroup(['ceilings', 'walls', 'weatherboards', 'eaves'])
const INT = defs[0].id, EXT = defs[1].id

const labourByKey = { ceilings: 2000, walls: 4000, weatherboards: 3000, eaves: 1000 }
const materialsByKey = { ceilings: 400, walls: 900, weatherboards: 700, eaves: 200 }

const base: PricingInput = {
  labourCost: 10000, materialsTotal: 2200,
  // The Adjuster has run: $500 of tins against a $2,200 per-litre estimate.
  adjLab: 10000, adjMat: 500,
  contingency: 10, waste: 5, overheadPct: 12,
  consTotal: 600, extraMatTotal: 0, equipTotal: 0, travelCost: 400,
  adjusted: true,
}

const run = (pricing: Partial<PricingInput> = {}) => splitQuote({
  substrates, by: 'group', jobType: 'Full repaint interior and exterior',
  defs, labourByKey, materialsByKey, avgRate: 65,
  pricing: { ...base, ...pricing },
})

// ── Nothing named: every figure is what it was ──────────────
{
  const plain = run()

  eq(run({ adjMatByPart: {} }).parts.map(p => p.total), plain.parts.map(p => p.total),
     'an empty table prices every part exactly as before')
  eq(run({ adjMatByPart: undefined }).parts.map(p => p.total), plain.parts.map(p => p.total),
     'and so does no table at all')
  near(plain.total, plain.parts.reduce((t, p) => t + p.total, 0),
     'the parts still sum to the split total')

  // The property that matters most: restScale must work out to matScale, so
  // this is not "close", it is the same number.
  eq(run({ adjMatByPart: {} }).parts.map(p => p.materials), plain.parts.map(p => p.materials),
     'the materials figures are identical, not merely near')
}

// ── The drum goes on the exterior ───────────────────────────
{
  const plain = run()
  const named = run({ adjMatByPart: { [EXT]: 400 } })
  // The same pair without consumables, so the tin arithmetic can be read
  // directly. materials is (tins + consumables) x waste, and the consumable
  // share is not what is under test here.
  const bareP = run({ consTotal: 0 })
  const bareN = run({ consTotal: 0, adjMatByPart: { [EXT]: 400 } })

  const intPlain = plain.parts[0].materials, intNamed = named.parts[0].materials
  const extPlain = plain.parts[1].materials, extNamed = named.parts[1].materials

  ok(extNamed > extPlain, 'the exterior carries the drum it actually needs')
  ok(intNamed < intPlain, 'and the interior stops paying for it')

  // $400 of the $500 is spoken for, so the interior shares the $100 left.
  // Waste still applies, because it already does on the whole-job path.
  near(bareN.parts[0].materials, 100 * 1.05, 'the interior is costed from what is left of the tins')
  near(bareN.parts[1].materials, 400 * 1.05, 'and the exterior from its own drum')
  near(bareP.parts[0].materials + bareP.parts[1].materials,
       bareN.parts[0].materials + bareN.parts[1].materials,
       'and without consumables the two still cost the same together')

  // Money moved between parts; none entered or left the job.
  near(intNamed + extNamed, intPlain + extPlain,
     'the two parts together cost the same as before — this moves money, it does not make it')
}

// ── Naming one part does not move the other ─────────────────
{
  // consTotal is 600 against two parts, so the materials lines are not just
  // the tins — which is exactly when a careless re-basing shows up.
  const one = run({ adjMatByPart: { [EXT]: 400 } })
  const two = run({ adjMatByPart: { [EXT]: 400, [INT]: 100 } })

  near(two.parts[1].materials, one.parts[1].materials,
     'naming the interior leaves the exterior where it was')
  near(two.parts[0].materials, one.parts[0].materials,
     'and the interior lands on the same figure either way, since $100 was all that was left')
}

// ── Every part named ────────────────────────────────────────
{
  const all = run({ consTotal: 0, adjMatByPart: { [INT]: 275, [EXT]: 225 } })
  near(all.parts[0].materials, 275 * 1.05, 'a fully named split charges each part its own tins')
  near(all.parts[1].materials, 225 * 1.05, 'both of them')
  near(all.parts.reduce((t, p) => t + p.total, 0), all.total,
     'and the parts still sum to the split total')
}

// ── Nothing here may produce a NaN ──────────────────────────
{
  // A NaN on a quote is the worst failure available: it prints.
  const odd: Array<[string, Partial<PricingInput>]> = [
    ['no tins at all', { adjMat: 0 }],
    ['no tins but a named part', { adjMat: 0, adjMatByPart: { [EXT]: 0 } }],
    ['a named part larger than the total', { adjMat: 500, adjMatByPart: { [EXT]: 900 } }],
    ['no per-litre estimate to scale from', { materialsTotal: 0 }],
    ['neither figure', { adjMat: 0, materialsTotal: 0 }],
    ['a junk figure on a part', { adjMatByPart: { [EXT]: NaN } }],
    ['a null figure on a part', { adjMatByPart: { [EXT]: null as any } }],
  ]
  for (const [label, pricing] of odd) {
    const r = run(pricing)
    ok(r.parts.every(p => Number.isFinite(p.total) && Number.isFinite(p.materials)),
       `${label} produces numbers, not NaN`)
    ok(r.parts.every(p => p.materials >= 0), `${label} produces no negative materials`)
  }

  // A part named ABOVE the whole total cannot pull the others below zero.
  const over = run({ consTotal: 0, adjMat: 500, adjMatByPart: { [EXT]: 900 } })
  near(over.parts[1].materials, 900 * 1.05, 'the named figure is honoured as typed')
  ok(over.parts[0].materials >= 0, 'and the unnamed part is floored at nothing rather than going negative')
}

// ── A part with no surfaces of its own ──────────────────────
{
  // Named tins have to reach a part even where no surface attributed any
  // materials to it, which is the case the surface-derived path cannot serve.
  const bare = [defs[0], { ...defs[1], keys: [] as string[] }]
  const r = splitQuote({
    substrates, by: 'group', jobType: 'Full repaint interior and exterior',
    defs: bare, labourByKey, materialsByKey, avgRate: 65,
    pricing: { ...base, consTotal: 0, adjMatByPart: { [EXT]: 400 } },
  })
  near(r.parts[1].materials, 400 * 1.05,
     'a part with no surfaces still carries the tins bought for it')
  ok(r.parts.every(p => Number.isFinite(p.total)), 'and nothing goes NaN doing it')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
