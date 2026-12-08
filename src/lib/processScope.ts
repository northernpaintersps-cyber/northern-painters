// Keeping the programme to the work that is actually in the quote.
//
// "Load Process Steps" emitted every phase of the job type's workflow, so an
// interior repaint that is only ceilings and walls still produced a Trims and
// doors step, and an exterior with no roof measured still produced Roof and
// Gutters. Each of those is a row the estimator then has to notice and delete,
// and an hour typed against one of them is an hour priced for work nobody is
// doing — the sort of error that survives, because a step that looks like part
// of the standard programme does not read as a mistake.
//
// So a phase that names surfaces is loaded only when at least one of those
// surfaces is in the quote. A phase that names none — site set-up, gapping,
// undercoat, touch-ups, clean-up — is always loaded, because it is work on the
// job rather than on a surface.

import { subTotal, SUB_BY_KEY, type SubEntry } from '@/lib/substrates'

/**
 * Which substrates each workflow phase works on, by phase id.
 *
 * Only the phases that name surfaces appear here. Anything absent covers no
 * particular surface and is always kept, which is deliberately the default:
 * a missing mapping leaves the programme as it was rather than quietly
 * dropping a step.
 */
export const PHASE_SUBSTRATES: Record<string, string[]> = {
  ceilings: ['ceilings', 'wet_ceil', 'verandah_ceil', 'cornice', 'bulkheads', 'beams'],
  walls: ['walls', 'feature', 'wet_walls', 'laundry', 'lining', 'brick_i', 'garage_i',
          'weatherboards', 'cladding', 'render', 'screens', 'lattice', 'retaining', 'sheds'],
  walls_i: ['walls', 'feature', 'wet_walls', 'laundry', 'lining', 'brick_i', 'garage_i'],
  walls_e: ['weatherboards', 'cladding', 'render', 'screens', 'lattice', 'retaining', 'sheds'],
  // Gables are clad wall, and there is no substrate of their own: if no wall
  // cladding is measured there is no gable to paint.
  gables: ['weatherboards', 'cladding', 'render', 'lining'],
  roof: ['roof'],
  gutters: ['gutters', 'downpipes'],
  fascia: ['fascia'],
  eaves: ['eaves', 'verandah_ceil'],
  floors: ['decks', 'deck_paint', 'driveway', 'epoxy', 'stairs_i', 'linemark'],
  trims: ['architraves', 'skirtings', 'doors_i', 'win_i', 'wardrobes', 'rails', 'sills',
          'shelving', 'balustrades_i', 'stairs_i',
          'architraves_e', 'doors_e', 'win_e', 'garage_e', 'balustrades', 'posts',
          'shutters', 'gates', 'steel_e'],
  trims_i: ['architraves', 'skirtings', 'doors_i', 'win_i', 'wardrobes', 'rails', 'sills',
            'shelving', 'balustrades_i', 'stairs_i'],
  trims_e: ['architraves_e', 'doors_e', 'win_e', 'garage_e', 'balustrades', 'posts',
            'shutters', 'gates', 'steel_e', 'fences', 'pergola'],
  limewash: ['limewash'],
}

/**
 * The substrates this quote is actually pricing: ticked, and with a quantity.
 *
 * Both halves matter. An unticked substrate is not in the job at all, and a
 * ticked one with no number against it prices nothing — the estimator ticked
 * it and then measured something else, or ticked it by accident. Either way
 * there is no work there for a phase to be about.
 */
export function scopedKeys(subs: Record<string, SubEntry> | null | undefined): Set<string> {
  const out = new Set<string>()
  for (const [key, entry] of Object.entries(subs ?? {})) {
    if (entry?.inc && subTotal(entry) > 0) out.add(key)
  }
  return out
}

/** Ticked but not yet measured — a phase is not loaded for one of these. */
export function tickedUnmeasured(subs: Record<string, SubEntry> | null | undefined): string[] {
  return Object.entries(subs ?? {})
    .filter(([, e]) => e?.inc && subTotal(e) <= 0)
    .map(([k]) => SUB_BY_KEY[k]?.label ?? k)
}

/**
 * Is this phase in the quote? True for any phase that names no surfaces, and
 * for one that names at least one surface being priced.
 *
 * A custom substrate is never in a mapping — the phase ids are the shipped
 * workflows' — so it can neither keep a phase nor drop one. That is right:
 * a substrate you added yourself is priced on its own line, not by a phase of
 * somebody else's standard programme.
 */
export function phaseInScope(phaseId: string, scope: Set<string>): boolean {
  const keys = PHASE_SUBSTRATES[phaseId]
  if (!keys) return true
  return keys.some(k => scope.has(k))
}

/**
 * Drop the steps of an AI-written programme that are about surfaces this quote
 * is not pricing. The model is given the scope and mostly respects it; this is
 * the guard for when it does not, and it works off the step's own `covers`
 * rather than its name, so it needs no vocabulary of phase ids.
 */
export function inScopeSteps<T extends { covers?: string[] }>(
  steps: T[], scope: Set<string>,
): T[] {
  return steps.filter(st => {
    const keys = (st.covers ?? []).filter(Boolean)
    if (!keys.length) return true
    return keys.some(k => scope.has(k))
  })
}
