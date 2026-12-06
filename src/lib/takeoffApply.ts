// Putting an extracted takeoff into the substrate list.
//
// The takeoff used to be one number per substrate, so applying it meant
// writing that number into the substrate's first line. A renovation does not
// arrive that way: the drawings say six existing doors and three new ones,
// and those are two lines of the same substrate with different coatings
// between them. Collapsing them to nine on arrival would throw away the only
// thing that made the extraction worth running on a renovation at all.
//
// So a row is matched to a line by what identifies it — the type and whether
// it is existing or new — and lands on that line, or on a new one. Applying
// the same takeoff twice updates the same lines rather than doubling them,
// which matters because re-running the extraction after adding a drawing is
// the normal way this gets used.
//
// Pure — no hooks, no Supabase, no React.

import { newSubLine, type Condition, type SubEntry, type SubLine } from './substrates'

export interface TakeoffLine {
  key: string
  qty: number
  type?: string
  cond?: Condition
}

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase()

/** Same work, as far as the substrate list is concerned. */
const sameLine = (line: SubLine, row: TakeoffLine) =>
  norm(line.type) === norm(row.type) && (line.cond ?? '') === (row.cond ?? '')

/**
 * Apply extracted quantities, one line per type and condition.
 *
 * Lines the takeoff does not mention are left exactly as they are: an
 * extraction that covers the interior must not quietly empty the exterior
 * quantities somebody typed by hand.
 */
export function applyTakeoffLines(
  subs: Record<string, SubEntry>, rows: TakeoffLine[],
): Record<string, SubEntry> {
  const out = { ...subs }

  for (const row of rows) {
    const qty = Number(row.qty) || 0
    if (!row.key || !(row.key in out) || qty <= 0) continue
    const entry = out[row.key]
    const lines = [...(entry.lines ?? [])]

    const at = lines.findIndex(l => sameLine(l, row))
    if (at >= 0) {
      lines[at] = { ...lines[at], qty }
    } else {
      // An untouched placeholder — the blank line every substrate ships with
      // — is filled in rather than left above the real lines as an empty row.
      const blank = lines.findIndex(l => !norm(l.type) && !(Number(l.qty) > 0) && !norm(l.notes))
      const made: SubLine = { ...newSubLine(), type: row.type ?? '', cond: row.cond ?? '', qty }
      if (blank >= 0) lines[blank] = { ...made, id: lines[blank].id }
      else lines.push(made)
    }

    // Spread the entry: a bare { inc, lines } dropped `coat`, so setting up
    // the coating and then running the extract silently reset it to the
    // substrate defaults.
    out[row.key] = { ...entry, inc: true, lines }
  }

  return out
}

/** The old shape — one quantity per substrate — through the same path. */
export const applyTakeoffTotals = (
  subs: Record<string, SubEntry>, totals: Record<string, number>,
): Record<string, SubEntry> =>
  applyTakeoffLines(subs, Object.entries(totals).map(([key, qty]) => ({ key, qty })))

/**
 * How a takeoff row is labelled in the review table.
 *
 * The substrate's name alone is no longer enough to tell two rows apart —
 * "Doors interior" twice, with different numbers, is the review table's
 * worst possible output.
 */
export function rowLabel(label: string, type?: string, cond?: Condition): string {
  const condWord = cond === 'new' ? 'new' : cond === 'existing' ? 'existing' : ''
  // Not repeated when the estimator's own words already say it.
  const said = condWord && norm(type).includes(condWord)
  const detail = [type?.trim(), said ? '' : condWord].filter(Boolean).join(', ')
  return detail ? `${label} — ${detail}` : label
}
