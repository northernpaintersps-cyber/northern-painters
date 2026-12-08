// The paint each priced part needs, not just the money.
//
// A split quote already prices materials per part: every product's cost is
// spread across the substrates that called for it, and each part carries its
// own surfaces' share. What it could not do was say *what* that money buys. So
// an interior-and-exterior quote showed "materials $1,840" against the
// exterior and a single combined shopping list — 62 L of Weathershield next to
// 40 L of Wash & Wear — with nothing to say which part either belonged to.
//
// That matters in two places. Ordering: the exterior may start three weeks
// after the interior finishes, and the paint for it is bought then. And
// negotiating: a client who drops the exterior half wants to know what comes
// off, and "a bit under half the paint" is not an answer.
//
// The litres split exactly: a litre is needed for one substrate, which belongs
// to one part. Only the cost of a part-tin is apportioned, and by the same
// litres rule the per-part price already uses, so these lists sum to the
// quote's own materials figure.

/** A product's row in the whole-job list, as the materials memo builds it. */
export interface MatRow {
  product: string
  size: string
  litres: number
  cost: number
}

/** product -> substrate key -> litres. */
export type LitresFor = Record<string, Record<string, number>>

export interface PartPaint {
  product: string
  size: string
  litres: number
  /** This part's share of the product's cost, part-tin included. */
  cost: number
}

export interface PartMaterials {
  /** Each part's own products, biggest cost first. */
  byPart: Record<string, PartPaint[]>
  /** Litres on surfaces that are in no part — they are priced nowhere. */
  unassigned: PartPaint[]
}

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Split the whole-job product list across the parts.
 *
 * `defs` is the parts and the substrate keys each holds. A key in two parts —
 * which the builder does not produce, but nothing stops a saved quote from
 * holding — is counted in the first, so a litre is never billed twice.
 */
export function partMaterials(
  rows: MatRow[], litresFor: LitresFor, defs: { id: string; keys: string[] }[],
): PartMaterials {
  const owner = new Map<string, string>()
  for (const d of defs) for (const k of d.keys) if (!owner.has(k)) owner.set(k, d.id)

  const byPart: Record<string, PartPaint[]> = Object.fromEntries(defs.map(d => [d.id, []]))
  const loose: PartPaint[] = []

  for (const row of rows ?? []) {
    const mine = litresFor[row.product] ?? {}
    const total = Object.values(mine).reduce((a, b) => a + b, 0)
    if (total <= 0) continue

    // One bucket per part for this product, so a part that paints three
    // substrates with the same product gets one line rather than three.
    const litresByPart: Record<string, number> = {}
    let looseLitres = 0
    for (const [key, litres] of Object.entries(mine)) {
      if (!(litres > 0)) continue
      const part = owner.get(key)
      if (part) litresByPart[part] = (litresByPart[part] ?? 0) + litres
      else looseLitres += litres
    }

    const line = (litres: number): PartPaint => ({
      product: row.product,
      size: row.size,
      litres: r2(litres),
      // The part-tin the whole job was rounded up to is carried by the litres
      // that caused it, which is the rule the per-part price already uses.
      cost: r2(row.cost * (litres / total)),
    })
    for (const [part, litres] of Object.entries(litresByPart)) byPart[part]?.push(line(litres))
    if (looseLitres > 0) loose.push(line(looseLitres))
  }

  const sort = (a: PartPaint[]) => a.sort((x, y) => y.cost - x.cost || x.product.localeCompare(y.product))
  for (const list of Object.values(byPart)) sort(list)
  return { byPart, unassigned: sort(loose) }
}

/** What a part's paint comes to — the figure the list has to agree with. */
export const partPaintTotal = (list: PartPaint[] | undefined): number =>
  r2((list ?? []).reduce((s, p) => s + p.cost, 0))

/** One line of a part's shopping list, for the estimate text and the clipboard. */
export const paintLine = (p: PartPaint): string =>
  `${p.product} (${p.size}): ${p.litres.toFixed(1)}L`
