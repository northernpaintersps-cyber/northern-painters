// How much paint, and what it costs.
//
// Two different questions, and the quote used to answer both at once: it
// worked out the litres, rounded them up to whole tins of whatever size the
// product library happened to list, and priced those. So a job needing 13 L
// of a product the library records in 4 L tins was quoted four tins — and
// nobody buying 13 L buys four 4 L tins when a 10 and a 4 is cheaper, or a
// 15 L drum cheaper again.
//
// The litres are arithmetic: area × coats ÷ what a litre covers, and a litre
// sprayed covers less than a litre rolled. Those are worth computing.
//
// What is bought is a decision — tin sizes, how many, at what price — and it
// belongs to whoever is buying. Until that decision is made the materials are
// priced at the per-litre trade rate, which is an honest estimate of the paint
// that goes on the wall rather than a guess at the trip to the shop.
//
// Pure — no React, no Supabase — so the arithmetic can be checked on its own.

import { coverageFor } from './quoteData'

/** The tin sizes the adjuster prices against, in litres. */
export const TIN_SIZES = [1, 2, 4, 10, 15]

export const TIN_LABEL: Record<number, string> = {
  1: '1 L', 2: '2 L', 4: '4 L', 10: '10 L', 15: '15 L drum',
}

/** What the library means by a size. Defaults to 4 L, the common tin. */
export const DEFAULT_TIN = 4

/**
 * A product's tin size in litres, from how the library writes it: "4L",
 * "10 L", "15L drum", "500ml", "1 litre".
 *
 * Millilitres are the reason this is not a parseFloat: "500ml" reads as 500,
 * and a 500 ml tin of tint priced as 500 litres makes a one-room repaint look
 * like it needs a tanker.
 */
export function tinLitres(size: unknown): number {
  const text = String(size ?? '').toLowerCase().trim()
  const m = text.match(/([\d.]+)\s*(ml|l|litre|liter)?/)
  if (!m) return DEFAULT_TIN
  const n = parseFloat(m[1])
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_TIN
  return m[2] === 'ml' ? n / 1000 : n
}

/** Trade price for one litre of a product, from its tin price and size. */
export function perLitrePrice(price: unknown, size: unknown): number {
  const p = Number(price)
  const l = tinLitres(size)
  if (!Number.isFinite(p) || p <= 0 || l <= 0) return 0
  return p / l
}

/**
 * Litres for one line of work.
 *
 * area × coats ÷ coverage, where coverage is what a litre covers the way it
 * is actually being applied — spraying loses paint to overspray, so the
 * library's brush-and-roll figure overstates it.
 */
export function litresNeeded(
  areaM2: number, coats: number, baseCoverage: number, app = 'Cut & Roll',
): number {
  const a = Number(areaM2) || 0
  const c = Number(coats) || 0
  const cov = coverageFor(Number(baseCoverage) || 0, app)
  if (a <= 0 || c <= 0 || cov <= 0) return 0
  return (a * c) / cov
}

/**
 * The paint on the wall, at the per-litre trade rate.
 *
 * Deliberately not rounded up to whole tins: nothing has been bought yet, and
 * a figure that silently includes two thirds of an unopened tin is a figure
 * nobody can check against a receipt.
 */
export const litreCost = (litres: number, price: unknown, size: unknown): number =>
  Math.max(0, Number(litres) || 0) * perLitrePrice(price, size)

/** Whole tins of one size, which is what the shop sells. */
export const tinsNeeded = (litres: number, tinSize: number): number =>
  (Number(litres) || 0) <= 0 || (Number(tinSize) || 0) <= 0
    ? 0
    : Math.ceil((Number(litres) || 0) / Number(tinSize))

/**
 * A tin breakdown that covers the litres, biggest first.
 *
 * Offered, never applied: it is a starting point for somebody who already
 * knows what they are buying, not an answer. The remainder goes into the
 * smallest tin that holds it, because a shop will not sell 0.4 of one.
 */
export function suggestTins(litres: number, sizes: number[] = TIN_SIZES): Record<number, number> {
  const qty: Record<number, number> = {}
  sizes.forEach(t => { qty[t] = 0 })
  let rem = Number(litres) || 0
  if (rem <= 0) return qty

  ;[...sizes].sort((a, b) => b - a).forEach(t => {
    const n = Math.floor(rem / t)
    if (n > 0) { qty[t] = n; rem = Math.round((rem - n * t) * 100) / 100 }
  })
  // Under 50 ml left is a measuring error, not a tin.
  if (rem > 0.05) {
    const smallest = [...sizes].sort((a, b) => a - b).find(t => t >= rem) ?? Math.max(...sizes)
    qty[smallest] = (qty[smallest] || 0) + 1
  }
  return qty
}

/** What a row of chosen tins comes to. */
export function tinTotals(
  qty: Record<number, number>, price: Record<number, number>, sizes: number[] = TIN_SIZES,
): { litres: number; cost: number; tins: number } {
  return sizes.reduce((a, t) => {
    const n = Math.max(0, Number(qty?.[t]) || 0)
    return {
      litres: a.litres + n * t,
      cost: a.cost + n * (Math.max(0, Number(price?.[t]) || 0)),
      tins: a.tins + n,
    }
  }, { litres: 0, cost: 0, tins: 0 })
}

/** A paint row, as much of it as these two functions need. */
type TinRow = { product?: string; part?: string; qty?: Record<number, number>; price?: Record<number, number> }

/**
 * The tin money per part, dropping an assignment whose part is gone.
 *
 * A part deleted, or the split basis changed from groups to services, leaves
 * every id behind it dangling. Left in, the money would sit against a part
 * that no longer exists — so it falls back to being shared across the parts
 * that do, which is the same answer `allocateMaterials` gives a pin left
 * behind by a deleted part.
 *
 * That matters beyond the money: an assignment is what makes the quote price
 * from its parts rather than from the shared percentages, and a stale id
 * would flip that for a part nobody can see.
 *
 * `partIds` omitted means there is no split to check against, and every
 * assignment is kept as typed.
 */
export function tinsByPart(
  rows: TinRow[] | null | undefined, partIds?: string[] | null,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of rows ?? []) {
    const id = String(r?.part ?? '').trim()
    if (!id) continue
    if (partIds && !partIds.includes(id)) continue
    out[id] = (out[id] ?? 0) + tinTotals(r.qty ?? {}, r.price ?? {}).cost
  }
  return out
}

/**
 * Rebuilt rows, carrying over what was assigned by hand.
 *
 * Regenerating the estimate replaces every paint row with one per product
 * from the library — which silently threw away the part each row had been
 * assigned to. The litres and the tins are the generator's to decide again;
 * the part is not, it is a decision somebody made.
 *
 * Matched on PRODUCT NAME, because that is what the row is to the person who
 * assigned it, and the ids are freshly minted on every rebuild. Case and
 * surrounding space are ignored, so a product relisted as "Wash & Wear" keeps
 * the part it was given as "wash & wear".
 *
 * Where the same product was on TWO parts — the same low sheen bought for the
 * interior and the exterior, as two rows — the rebuild has one row to put it
 * on and cannot honour both. It carries over NOTHING for that product rather
 * than picking one: an assignment that comes back visibly empty gets made
 * again, and one that comes back quietly half right does not.
 */
export function keepTinParts<T extends TinRow>(fresh: T[], previous: TinRow[] | null | undefined): T[] {
  const key = (v: unknown) => String(v ?? '').trim().toLowerCase()
  const AMBIGUOUS = Symbol('two parts')
  const was = new Map<string, string | typeof AMBIGUOUS>()
  for (const r of previous ?? []) {
    const k = key(r?.product)
    const part = String(r?.part ?? '').trim()
    if (!k || !part) continue
    const seen = was.get(k)
    if (seen === undefined) was.set(k, part)
    else if (seen !== part) was.set(k, AMBIGUOUS)
  }
  return fresh.map(r => {
    const part = was.get(key(r.product))
    return typeof part === 'string' ? { ...r, part } : r
  })
}

/** Litres bought less litres needed — what is left over, or short. */
export const litresSpare = (bought: number, needed: number): number =>
  Math.round(((Number(bought) || 0) - (Number(needed) || 0)) * 10) / 10
