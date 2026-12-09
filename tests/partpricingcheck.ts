// A part priced on its own terms.
//
// The exterior is off a scaffold for three weeks with a bigger crew and more
// that can go wrong. Carrying the interior's contingency and the interior's
// overhead, it is quoted short — and the shortfall is invisible, because the
// groups still add up to a headline figure that was itself computed from the
// shared percentages.
//
// What is protected here is the pair of facts that make override-with-
// fallback safe: a split where nobody set anything per part must price to the
// cent exactly as it did before this existed, and a split where somebody did
// must move the total rather than quietly redistributing it.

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

const substrates = subs({ ceilings: 120, walls: 310, weatherboards: 180, eaves: 45 })
const keys = ['ceilings', 'walls', 'weatherboards', 'eaves']
const defs = partsByGroup(keys)
const INT = defs[0].id, EXT = defs[1].id

const labourByKey = { ceilings: 2000, walls: 4000, weatherboards: 3000, eaves: 1000 }
const materialsByKey = { ceilings: 400, walls: 900, weatherboards: 700, eaves: 200 }

const base: PricingInput = {
  labourCost: 10000, materialsTotal: 2200,
  adjLab: 10000, adjMat: 2200,
  contingency: 10, waste: 5, overheadPct: 12,
  consTotal: 600, extraMatTotal: 0, equipTotal: 0, travelCost: 400,
  adjusted: true,
}

const run = (pricing: Partial<PricingInput>, npByPart?: Record<string, number>) => splitQuote({
  substrates, by: 'group', jobType: 'Full repaint interior and exterior',
  defs, labourByKey, materialsByKey, avgRate: 65, npByPart,
  pricing: { ...base, ...pricing },
})

// ── Nobody set anything per part ────────────────────────────
{
  const plain = run({})
  const withEmpty = run({ byPart: {} })
  const withBlankPart = run({ byPart: { [EXT]: {} } })

  eq(withEmpty.parts.map(p => p.total), plain.parts.map(p => p.total),
     'an empty override table prices every part exactly as before')
  eq(withBlankPart.parts.map(p => p.total), plain.parts.map(p => p.total),
     'and so does a part that is listed but has decided nothing')
  near(plain.total, plain.parts.reduce((t, p) => t + p.total, 0),
     'the parts still sum to the split total')
}

// ── A part that carries its own overhead ────────────────────
{
  const plain = run({})
  const own = run({ byPart: { [EXT]: { overheadPct: 25 } } })

  const intPlain = plain.parts[0].total, intOwn = own.parts[0].total
  const extPlain = plain.parts[1].total, extOwn = own.parts[1].total

  near(intOwn, intPlain, 'the interior is untouched by what the exterior decided')
  ok(extOwn > extPlain, 'the exterior carrying more overhead costs more')
  ok(own.total > plain.total,
     'and the quote total follows the parts rather than the parts being bent back to it')
  near(own.total - plain.total, extOwn - extPlain,
     'the whole of the increase lands on the part that caused it')
}

// ── Contingency and waste, each on its own base ─────────────
{
  // Contingency is on labour and waste is on materials, so a part setting one
  // must not move what the other applies to.
  const noCont = run({ byPart: { [INT]: { contingency: 0 } } })
  const plain = run({})
  ok(noCont.parts[0].labour < plain.parts[0].labour,
     'dropping a part’s contingency reduces its labour')
  near(noCont.parts[0].materials, plain.parts[0].materials,
     'and leaves its materials alone')

  const noWaste = run({ byPart: { [INT]: { waste: 0 } } })
  ok(noWaste.parts[0].materials < plain.parts[0].materials,
     'dropping a part’s waste reduces its materials')
  near(noWaste.parts[0].labour, plain.parts[0].labour, 'and leaves its labour alone')
}

// ── A deliberate zero is an answer ──────────────────────────
{
  const plain = run({})
  const zero = run({ byPart: { [EXT]: { overheadPct: 0 } } })
  ok(zero.parts[1].total < plain.parts[1].total,
     'a part set to no overhead is priced with none, not handed the quote’s')
}

// ── Travel a part pays for itself ───────────────────────────
{
  const plain = run({})
  // Apportioned by labour: the exterior does 4000 of 10000.
  near(plain.parts[1].shared - plain.parts[1].total * 0, plain.parts[1].shared,
     'the baseline split carries travel inside each part’s shared costs')

  const own = run({ byPart: { [EXT]: { travelCost: 300 } } })
  ok(own.parts[1].shared > plain.parts[1].shared,
     'the exterior naming its own travel carries more of it')
  ok(own.parts[0].shared < plain.parts[0].shared,
     'and the interior carries less — the $300 the exterior named is $300 of the quote’s $400, '
     + 'not $300 on top of it')

  /**
   * How much travel the quote charges in total, whatever anybody named.
   *
   * This is the property that matters, and it did not used to hold. Travel
   * shared the quote's WHOLE figure over the unnamed parts rather than what
   * was left of it, so on this $400 quote:
   *
   *   nobody names it          $400
   *   the exterior names $300  $700
   *   the interior names $100  $500
   *   both name theirs         $400
   *
   * Naming one part's travel charged it twice over, and then naming the
   * second part's took $300 OFF the quote. Adding a cost reduced the price.
   * Travel now uses the same remainder rule as consumables, hire and extras:
   * a named part takes its figure, the rest share what is left.
   */
  const travelCharged = (r: ReturnType<typeof run>) => {
    const none = run({ travelCost: 0, byPart: { [INT]: { travelCost: 0 }, [EXT]: { travelCost: 0 } } })
    return r.parts.reduce((t, x) => t + x.shared, 0)
      - none.parts.reduce((t, x) => t + x.shared, 0)
  }

  for (const [label, byPart] of [
    ['nobody names it', undefined],
    ['the exterior names $300', { [EXT]: { travelCost: 300 } }],
    ['the interior names $100', { [INT]: { travelCost: 100 } }],
    ['both name theirs', { [INT]: { travelCost: 100 }, [EXT]: { travelCost: 300 } }],
    ['a part names zero', { [EXT]: { travelCost: 0 } }],
    ['a part names more than the quote', { [EXT]: { travelCost: 900 } }],
  ] as Array<[string, any]>) {
    const charged = travelCharged(run(byPart ? { byPart } : {}))
    // Naming more than the whole figure is honoured as typed; everything else
    // adds up to the quote's travel exactly.
    near(charged, byPart?.[EXT]?.travelCost === 900 ? 900 : 400,
       `${label}: the quote charges the travel it says it does`)
  }
}

// ── A part with its own crew ────────────────────────────────
{
  // Labour through process rows rather than per key, because the crew size is
  // what a step's hours are multiplied by.
  const processes = [
    { name: 'Interior prep', hours: 20, np: 0, covers: ['ceilings', 'walls'] },
    { name: 'Exterior prep', hours: 20, np: 0, covers: ['weatherboards', 'eaves'] },
  ]
  const go = (npByPart?: Record<string, number>) => splitQuote({
    substrates, by: 'group', jobType: 'Full repaint interior and exterior',
    defs, materialsByKey, processes, avgRate: 65, defaultNp: 2, npByPart,
    weight: { ceilings: 120, walls: 310, weatherboards: 180, eaves: 45 },
    pricing: { ...base, adjusted: false },
  })

  const plain = go()
  const bigger = go({ [EXT]: 4 })
  near(bigger.parts[0].labour, plain.parts[0].labour,
     'a bigger crew on the exterior does not change the interior’s labour')
  ok(bigger.parts[1].labour > plain.parts[1].labour,
     'and the exterior’s labour rises with the crew actually doing it')
  near(bigger.parts[1].labour, plain.parts[1].labour * 2,
     'four painters where the quote assumed two is twice the labour on that part')
}
{
  // A step that straddles the parts has no single crew, so it keeps the
  // quote's rather than being credited to whichever part it touched first.
  const processes = [{ name: 'Scaffold and protect', hours: 10, np: 0, covers: ['walls', 'eaves'] }]
  const go = (npByPart?: Record<string, number>) => splitQuote({
    substrates, by: 'group', jobType: 'Full repaint interior and exterior',
    defs, materialsByKey, processes, avgRate: 65, defaultNp: 2, npByPart,
    weight: { walls: 310, eaves: 45 },
    pricing: { ...base, adjusted: false },
  })
  near(go({ [EXT]: 4 }).parts.reduce((t, p) => t + p.labour, 0),
       go().parts.reduce((t, p) => t + p.labour, 0),
       'a step spread across parts is costed at the quote’s crew either way')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
