// Two quotes in one document.
//
// A client asks for the interior and the exterior priced separately, and
// means it: different substrates, a different programme, different hours,
// different materials, and a price each that was arrived at on its own. The
// split that already exists divides one build between parts, which is right
// when the work is one job being presented in pieces. It is not right when
// the two were never one build.
//
// So a quote can hold sections, each a complete build of its own, and the
// document joins them at the end: one line per section in the pricing table
// and everything else — the coating schedule, the preparation, the scope,
// the duration — merged into one set, because the client is buying one job
// from one painter on one page.
//
// The same joining serves two paths that reach it differently: sections
// built side by side in the builder, and two quotes that were saved
// separately and are being combined afterwards. Both arrive here as pieces,
// so the document cannot come out differently depending on which was used.
//
// Pure — no hooks, no Supabase, no React.

import { genId } from './utils'
import {
  SUBSTRATES, coatOf, substrateTotals, type SubEntry,
} from './substrates'

/** A row of the client-facing coating schedule. */
export interface CoatRow {
  sub: string; sys: string; coats: string; app: string; mat: string
  part?: string
}

/** One complete build, ready to be joined with others. */
export interface QuotePiece {
  /** What the client reads against the price: "Interior", "Exterior". */
  label: string
  /** Ex GST. The locked price where there is one, else what it came to. */
  price: number
  days: number
  coatRows: CoatRow[]
}

/** A section of a quote being built: a whole builder state under a name. */
export interface QuoteSection {
  id: string
  label: string
  /**
   * The builder state, exactly as captureState() makes it. Null on the
   * section being edited right now, whose state is live in the builder and
   * would otherwise be held in two places and disagree.
   */
  state: Record<string, any> | null
  /** What this section came to, kept so the others can be priced beside it. */
  summary: { price: number; days: number; coatRows: CoatRow[] } | null
}

export const newSection = (label: string): QuoteSection =>
  ({ id: genId('sec'), label, state: null, summary: null })

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * The pricing lines and the merged document body.
 *
 * The lines are one per piece, which is the whole request: a client reading
 * "Interior $11,500 / Exterior $8,200 / Total $19,700" can accept one, both,
 * or ask about either, without being handed two documents that might
 * disagree about the terms.
 */
export function combinePieces(pieces: QuotePiece[]): {
  lines: { desc: string; total: number }[]
  coatRows: CoatRow[]
  total: number
  days: number
} {
  const real = pieces.filter(p => p && (p.price > 0 || p.coatRows?.length))
  return {
    lines: real.map(p => ({
      desc: `${p.label} (labour & materials)`,
      total: r2(Number(p.price) || 0),
    })),
    coatRows: mergeCoatRows(real),
    total: r2(real.reduce((t, p) => t + (Number(p.price) || 0), 0)),
    days: r2(real.reduce((t, p) => t + (Number(p.days) || 0), 0)),
  }
}

/**
 * Every section's coating rows as one schedule.
 *
 * Merged rather than listed per section, because the schedule describes how
 * a surface is painted and that does not change with which price it sits
 * under. The same substrate specified identically in both sections is one
 * row — printing "Ceilings, 2 coats Ceiling White" twice invites the
 * question of what the difference is when there is none.
 *
 * It is only a duplicate when the whole specification matches. Two sections
 * that genuinely coat the same substrate differently keep both rows, and the
 * section name is put against them so the difference reads as deliberate
 * rather than as a mistake in the document.
 */
export function mergeCoatRows(pieces: QuotePiece[]): CoatRow[] {
  const out: CoatRow[] = []
  const seen = new Map<string, { row: CoatRow; labels: Set<string> }>()

  for (const p of pieces) {
    for (const r of p.coatRows ?? []) {
      const spec = [r.sub, r.sys, r.coats, r.app, r.mat].join('|')
      const hit = seen.get(spec)
      if (hit) { hit.labels.add(p.label); continue }
      const entry = { row: { ...r }, labels: new Set([p.label]) }
      seen.set(spec, entry)
      out.push(entry.row)
    }
  }

  // A substrate appearing twice with different specifications is the only
  // case where the section name earns its place in the schedule.
  const bySub = new Map<string, number>()
  for (const r of out) bySub.set(r.sub, (bySub.get(r.sub) ?? 0) + 1)
  for (const [, entry] of seen) {
    if ((bySub.get(entry.row.sub) ?? 0) > 1 && !entry.row.part) {
      entry.row.part = [...entry.labels].join(', ')
    }
  }
  return out
}

/** Where a section's price comes from: locked if it was, else computed. */
export const piecePrice = (locked: unknown, computed: unknown): number => {
  const l = Number(locked)
  if (Number.isFinite(l) && l > 0) return l
  const c = Number(computed)
  return Number.isFinite(c) && c > 0 ? c : 0
}

/** Sections that cannot be priced yet, named so the reason is actionable. */
export const unpricedSections = (sections: QuoteSection[], activeId: string): string[] =>
  sections
    .filter(s => s.id !== activeId && !(s.summary && s.summary.price > 0))
    .map(s => s.label)

/**
 * Is this set of saved quotes safe to combine?
 *
 * Two quotes for different clients or different sites joined into one
 * document is the mistake worth refusing outright: it would print one
 * client's name over another's work, with a total covering both.
 *
 * A cash quote and an invoiced one is the same class of mistake. The GST note
 * belongs to the whole document — there is one price table and one total —
 * so either it goes over work that carries no GST, or it is dropped from work
 * that does and the job is under-quoted by 10%. Neither is recoverable by
 * looking at the page, so this refuses rather than picking one.
 */
export function combineProblems(
  rows: Array<{
    client?: string | null; address?: string | null
    locked_price?: number | null; quote_ex_gst?: number | null
    state?: unknown
  }>,
): string[] {
  const out: string[] = []
  if (rows.length < 2) return ['Pick at least two quotes to combine.']

  const norm = (v: unknown) => String(v ?? '').trim().toLowerCase()
  const clients = new Set(rows.map(r => norm(r.client)).filter(Boolean))
  const sites = new Set(rows.map(r => norm(r.address)).filter(Boolean))
  if (clients.size > 1)
    out.push(`These are for different clients: ${[...clients].join(', ')}.`)
  if (sites.size > 1)
    out.push(`These are for different sites: ${[...sites].join(', ')}.`)

  const unpriced = rows.filter(r => piecePrice(r.locked_price, r.quote_ex_gst) <= 0).length
  if (unpriced)
    out.push(`${unpriced} of them has no price yet — open it and lock a price first.`)

  // An older quote has no flag at all, which reads as on the books — the same
  // default the rest of the app uses, and the one that leaves every existing
  // quote combining exactly as it did.
  const cash = new Set(rows.map(r => (r.state as any)?.noGst === true))
  if (cash.size > 1)
    out.push('One of these is a cash quote and another is not. '
      + 'A combined document has one total and one GST note, so they cannot share it.')

  return out
}

// ── The coating schedule for one build ──────────────────────

/**
 * The client-facing coating rows for a set of substrates.
 *
 * Lifted out of the export so that a quote combined from saved rows and a
 * quote exported from the builder produce the same schedule from the same
 * code. They used to be the same logic written once; with two paths into one
 * document, written once is the only way they stay the same.
 */
export function coatRowsFor(
  substrates: Record<string, SubEntry>,
  finishSpecs: Record<string, { product?: string; colour?: string }> = {},
  partFor?: (key: string) => string | undefined,
): CoatRow[] {
  const totals = substrateTotals(substrates)
  return SUBSTRATES.filter(s => (totals[s.key] ?? 0) > 0).map(s => {
    const c = coatOf(substrates, s.key)
    const hasUC = c.uc !== 'None'
    const spec = finishSpecs?.[s.key]
    // Name what the architect specified, with the colour, so the client sees
    // their own schedule reflected back.
    const mat = (spec?.product || s.paint) + (spec?.colour ? ` — ${spec.colour}` : '')
    const part = partFor?.(s.key)
    return s.group === 'Specialty'
      ? { sub: s.label, sys: `${c.fin} system`, coats: String(c.topCoats), app: c.app, mat, part }
      : {
          part,
          sub: s.group === 'Exterior' ? `${s.label} (ext)` : s.label,
          sys: hasUC ? `${c.uc} undercoat (${c.ucApp}) + ${c.fin}` : c.fin,
          coats: hasUC ? `${c.ucCoats} + ${c.topCoats}` : String(c.topCoats),
          app: c.app,
          mat,
        }
  })
}
