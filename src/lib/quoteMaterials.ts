// What paint a quote needs, and what it costs.
//
// This was seventy lines inside a useMemo in the quote builder, which meant
// the engine that decides how much paint a job buys — and therefore a large
// part of what the job costs — could not be run without rendering a React
// page. It had no test of its own. It has one now; nothing about what it
// does has changed.
//
// Three decisions live here, and each was a bug once:
//
//   Line by line, not substrate by substrate. On a renovation one substrate
//   holds six existing doors and three new ones, and the new ones want a
//   primer the existing ones do not. Priced off one coating for the whole
//   substrate, that primer is bought for all nine or for none, and both
//   answers are wrong at the till.
//
//   Undercoat is its own product. Adding its litres to the top coat's bucket
//   put a third of a new build's paint under the finish name and bought it
//   at the finish price.
//
//   Priced by the litre, not by the tin. Rounding up to whole tins here
//   decided the shopping before anybody had chosen a tin size, and did it in
//   whatever size the library happened to list — so 13 L of a product
//   recorded in 4 L tins was quoted as four of them rather than a 10 and a 4.

import { SUBSTRATES, coatedLines, paintedArea, type SubEntry } from '@/lib/substrates'
import { UNDERCOAT_PRODUCTS, matchProduct } from '@/lib/quoteData'
import { tinLitres, perLitrePrice, litresNeeded, litreCost } from '@/lib/paintMaths'
import type { MatRow, LitresFor } from '@/lib/partMaterials'

/** A product as the paint library holds it. */
export interface PaintProduct {
  product?: string
  size?: string
  coverage?: number
  yours?: number
}

export interface QuoteMaterialsInput {
  substrates: Record<string, SubEntry>
  /** What was specified per substrate, where the quote overrode the default. */
  finishSpecs?: Record<string, { product?: string } | undefined>
  /** The paint products from your settings. An empty library prices nothing. */
  lib?: PaintProduct[]
  /** Materials bought for the job that are not paint on a surface. */
  extraMatTotal?: number
}

export interface QuoteMaterials {
  /** One row per product: litres over the whole job, and what they cost. */
  rows: (MatRow & { coverage: number; perLitre: number; tinL: number })[]
  /** product -> substrate key -> litres. What every later split is built on. */
  litresFor: LitresFor
  /** The rows plus the extra materials: the quote's materials figure. */
  total: number
}

/** Coverage when the library does not say: a fair average for a wall paint. */
const DEFAULT_COVERAGE = 12

export function quoteMaterials(input: QuoteMaterialsInput): QuoteMaterials {
  const { substrates, finishSpecs = {}, lib = [], extraMatTotal = 0 } = input

  const products: Record<string, {
    product: string; size: string; litres: number; coverage: number; price: number
  }> = {}
  const litresFor: LitresFor = {}

  for (const sub of SUBSTRATES) {
    // A specified product is what gets bought, so it is what gets priced.
    const want = finishSpecs[sub.key]?.product || sub.paint
    const hit = matchProduct(want, lib)
    const coverage = hit?.coverage ?? DEFAULT_COVERAGE

    const add = (product: string, litres: number, cov: number) => {
      if (litres <= 0) return
      const h = matchProduct(product, lib)
      const name = h?.product ?? product
      if (!products[name]) {
        products[name] = {
          product: name, size: h?.size ?? '4L', litres: 0, coverage: cov, price: h?.yours ?? 0,
        }
      }
      products[name].litres += litres
      if (!litresFor[name]) litresFor[name] = {}
      litresFor[name][sub.key] = (litresFor[name][sub.key] ?? 0) + litres
    }

    for (const { qty, coat: c } of coatedLines(substrates, sub.key)) {
      // Lineal metres and counts become a painted area through each
      // substrate's own girth, not one blanket figure for all of them.
      const m2 = paintedArea(sub.key, qty)
      // Top coats and undercoat are counted separately because they can be
      // applied differently — a sprayed undercoat under brushed top coats is
      // the normal new-build sequence — and spraying covers less per litre.
      add(want, litresNeeded(m2, c.topCoats, coverage, c.app), coverage)

      if (c.uc !== 'None' && c.ucCoats > 0) {
        const ucName = UNDERCOAT_PRODUCTS[c.uc] ?? 'Undercoat'
        const ucHit = matchProduct(ucName, lib)
        const ucCov = ucHit?.coverage ?? DEFAULT_COVERAGE
        add(ucName, litresNeeded(m2, c.ucCoats, ucCov, c.ucApp), ucCov)
      }
    }
  }

  const rows = Object.values(products).map(p => ({
    ...p,
    tinL: tinLitres(p.size),
    perLitre: perLitrePrice(p.price, p.size),
    cost: litreCost(p.litres, p.price, p.size),
  }))

  return {
    rows,
    litresFor,
    total: rows.reduce((s, r) => s + r.cost, 0) + extraMatTotal,
  }
}
