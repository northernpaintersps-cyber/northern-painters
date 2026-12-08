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
  /** Allocated to this part by hand rather than by its surfaces. */
  pinned?: boolean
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
  pins?: MatPins,
): PartMaterials {
  const partIds = defs.map(d => d.id)
  const owner = new Map<string, string>()
  for (const d of defs) for (const k of d.keys) if (!owner.has(k)) owner.set(k, d.id)

  const byPart: Record<string, PartPaint[]> = Object.fromEntries(defs.map(d => [d.id, []]))
  const loose: PartPaint[] = []

  for (const row of rows ?? []) {
    const mine = litresFor[row.product] ?? {}
    const total = Object.values(mine).reduce((a, b) => a + b, 0)
    if (total <= 0) continue

    // Pinned by hand: the whole tin is that part's, and it appears nowhere
    // else — not in another part, and not in the unassigned list, which is
    // the point of pinning a product bought for one part of the job.
    const pin = pinnedTo(row.product, pins, partIds)
    if (pin) {
      byPart[pin]?.push({
        product: row.product, size: row.size,
        litres: r2(row.litres), cost: r2(row.cost), pinned: true,
      })
      continue
    }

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

// ── Allocating a product by hand ────────────────────────────
//
// The litres rule above is right for paint that goes on a surface, and wrong
// for the tin you bought for one part of the job and nowhere else. A sealer
// bought for the exterior render reads as "render", and if a little of the
// same product went on an interior feature wall the cost follows the litres
// across both parts — correct arithmetically, useless if the exterior is a
// separate order on a separate day paid for by a separate deposit.
//
// So a product can be pinned to a part. A pinned product is that part's
// whole tin: all of its litres and all of its cost, including the part-tin,
// regardless of which surfaces asked for it. Nothing else changes — the
// unpinned products still split by litres, and the parts still sum to the
// quote's own materials figure, because pinning moves money between parts
// rather than into or out of the job.

/** product name -> part id, set by hand. Overrides what the surfaces say. */
export type MatPins = Record<string, string>

/** The pin on a product, if it names a part that still exists. */
const pinnedTo = (
  product: string, pins: MatPins | undefined, partIds: string[] | undefined,
): string | null => {
  const id = String(pins?.[product] ?? '').trim()
  if (!id) return null
  // A pin left behind by a deleted part falls back to the surfaces rather
  // than taking its money out of every part's price.
  return !partIds || partIds.includes(id) ? id : null
}

export interface MatAllocation {
  /** Surface-attributed cost of the products nobody pinned. */
  byKey: Record<string, number>
  /** Whole cost of each pinned product, against the part it was pinned to. */
  byPart: Record<string, number>
}

/**
 * Split the materials money into the two ways a part can come to carry it.
 *
 * With no pins, `byKey` is exactly the surface attribution the quote always
 * used and `byPart` is empty — which is what keeps an unpinned quote pricing
 * to the cent as it did before any of this existed.
 */
export function allocateMaterials(
  rows: MatRow[], litresFor: LitresFor, pins?: MatPins, partIds?: string[],
): MatAllocation {
  const byKey: Record<string, number> = {}
  const byPart: Record<string, number> = {}

  for (const row of rows ?? []) {
    const pin = pinnedTo(row.product, pins, partIds)
    if (pin) { byPart[pin] = (byPart[pin] ?? 0) + row.cost; continue }
    const mine = litresFor[row.product] ?? {}
    const tot = Object.values(mine).reduce((a, b) => a + b, 0)
    if (tot <= 0) continue
    for (const [k, l] of Object.entries(mine)) byKey[k] = (byKey[k] ?? 0) + row.cost * (l / tot)
  }
  return { byKey, byPart }
}
