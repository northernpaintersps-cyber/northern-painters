// The paint a quote buys, and what it costs.
//
// This engine decides how much paint a job needs and therefore a large part
// of what the job costs, and until it was lifted out of the quote builder it
// could not be run without rendering a React page. So it had no test, and
// the three decisions inside it — each of which was a bug once — were held
// in place by nothing but the comments explaining them.
//
// Nothing about its behaviour changed when it moved. These assertions are
// written against what it does today, so they pin that down rather than
// describe an intention.

import { quoteMaterials } from '@/lib/quoteMaterials'
import { emptySubstrates, defaultCoat, SUB_BY_KEY, newSubLine } from '@/lib/substrates'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)
const r2 = (n: number) => Math.round(n * 100) / 100

/** A quote with `qty` of one substrate, coated as given. */
const build = (key: string, qty: number, coat: Partial<any> = {}) => {
  const subs = emptySubstrates()
  subs[key] = {
    inc: true,
    lines: [{ ...newSubLine(), qty }],
    coat: { ...defaultCoat(SUB_BY_KEY[key]), ...coat },
  }
  return subs
}

/** 10 L tins at $100, covering 10 m² a litre, so the sums are readable. */
const LIB = [
  { product: 'Wash & Wear', size: '10L', coverage: 10, yours: 100 },
  // The name the app uses for an acrylic undercoat, not a name of my own:
  // UNDERCOAT_PRODUCTS maps 'Acrylic' to this, and a library that calls it
  // something else is a library with no undercoat in it.
  { product: 'Dulux Acrylic Undercoat', size: '10L', coverage: 10, yours: 60 },
]

// ── The litres ──────────────────────────────────────────────
{
  // 100 m² of wall, two coats, 10 m² per litre, rolled = 20 L.
  const m = quoteMaterials({
    substrates: build('walls', 100, { uc: 'None', topCoats: 2, app: 'Cut & Roll' }),
    lib: LIB,
  })
  const row = m.rows.find(r => r.product === 'Wash & Wear')!
  ok(!!row, 'the wall paint is on the list')
  eq(r2(row.litres), 20, 'two coats over 100 m² at 10 m² a litre is 20 litres')
  eq(r2(row.cost), 200, 'and 20 litres of a $100 10L tin is $200')
  eq(r2(m.total), 200, 'which is the whole materials figure')

  eq(Object.keys(m.litresFor['Wash & Wear']), ['walls'],
     'and the litres are recorded against the surface that asked for them')
}

// ── Priced by the litre, not the tin ────────────────────────
{
  // 13 litres of a product sold in 10L tins. Rounding to tins here would buy
  // two and quote $200 before anybody had chosen a tin size.
  const m = quoteMaterials({
    substrates: build('walls', 65, { uc: 'None', topCoats: 2, app: 'Cut & Roll' }),
    lib: LIB,
  })
  const row = m.rows.find(r => r.product === 'Wash & Wear')!
  eq(r2(row.litres), 13, '13 litres is 13 litres')
  eq(r2(row.cost), 130, 'and it is priced as 13, not as two whole tins')
  eq(row.tinL, 10, 'the tin size is carried for whoever does the shopping')
}

// ── Undercoat is its own product ────────────────────────────
{
  const m = quoteMaterials({
    substrates: build('walls', 100, { uc: 'Acrylic', ucCoats: 1, topCoats: 2, app: 'Cut & Roll', ucApp: 'Cut & Roll' }),
    lib: LIB,
  })
  eq(m.rows.map(r => r.product).sort(), ['Dulux Acrylic Undercoat', 'Wash & Wear'],
     'the undercoat is a line of its own, not litres hidden under the finish')
  const uc = m.rows.find(r => r.product === 'Dulux Acrylic Undercoat')!
  eq(r2(uc.litres), 10, 'one coat over 100 m² is 10 litres')
  eq(r2(uc.cost), 60, 'bought at the undercoat price, not the finish price')
  eq(r2(m.total), 260, 'and both are in the figure')
}

// ── Spraying covers less per litre ──────────────────────────
{
  const rolled = quoteMaterials({
    substrates: build('walls', 100, { uc: 'None', topCoats: 1, app: 'Cut & Roll' }), lib: LIB,
  }).rows[0]
  const sprayed = quoteMaterials({
    substrates: build('walls', 100, { uc: 'None', topCoats: 1, app: 'Spray' }), lib: LIB,
  }).rows[0]
  ok(sprayed.litres > rolled.litres,
     'the same wall sprayed takes more paint than the same wall rolled')
}

// ── A specified product wins ────────────────────────────────
{
  const subs = build('walls', 100, { uc: 'None', topCoats: 1, app: 'Cut & Roll' })
  const m = quoteMaterials({
    substrates: subs, lib: LIB,
    finishSpecs: { walls: { product: 'Dulux Acrylic Undercoat' } },
  })
  eq(m.rows.map(r => r.product), ['Dulux Acrylic Undercoat'],
     'what the quote specified is what gets bought, and so what gets priced')
}

// ── Edges ───────────────────────────────────────────────────
{
  eq(quoteMaterials({ substrates: emptySubstrates(), lib: LIB }),
     { rows: [], litresFor: {}, total: 0 }, 'a quote with nothing on it buys nothing')

  // No library: the job still needs the paint, it just has no price yet.
  const bare = quoteMaterials({
    substrates: build('walls', 100, { uc: 'None', topCoats: 2, app: 'Cut & Roll' }),
  })
  ok(bare.rows.length === 1 && bare.rows[0].litres > 0, 'an empty library still works out the litres')
  eq(bare.total, 0, 'and prices them at nothing rather than guessing')

  // A substrate ticked but never measured.
  const ticked = quoteMaterials({ substrates: build('walls', 0), lib: LIB })
  eq(ticked.rows, [], 'a surface with no quantity needs no paint')

  eq(r2(quoteMaterials({
    substrates: build('walls', 100, { uc: 'None', topCoats: 2, app: 'Cut & Roll' }),
    lib: LIB, extraMatTotal: 75,
  }).total), 275, 'extra materials are in the figure and on no surface')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
