// What a priced part can decide for itself.
//
// "Separate prices" splits one quote into parts — interior, exterior, the
// deck — and until now only the substrates were really split. Everything the
// work was costed from was shared: one condition for the whole site, one
// crew, one set of percentages. That is wrong often enough to matter. The
// inside of a house is a medium prep off ladders; the outside is a heavy prep
// off full scaffold. Quoted from one shared answer, one of the two is wrong,
// and which one depends on which the estimator was thinking about.
//
// So a part may carry its own settings, and where it says nothing it uses the
// quote's. Override-with-fallback rather than a copy per part, for two
// reasons: a quote where the parts genuinely do share a condition stays one
// field to change rather than three, and a part added after the fact inherits
// the quote as it stands instead of arriving on defaults nobody chose.
//
// Pure — no hooks, no Supabase, no React.

/** The fields a part may answer for itself. Absent means "as the quote says". */
export interface PartSettings {
  // 3. Condition and complexity. These reach the price only through the AI
  // estimate and the process suggestion, but they are what those are told
  // about the work, so a shared answer misdescribes one of the parts.
  prep?: string
  ceilingHeight?: string
  access?: string
  // 6. Painters and logistics.
  painters?: number
  logisticsNotes?: string
  // 7. Cost adjustments. These do reach the arithmetic.
  waste?: number
  contingency?: number
  overheadPct?: number
  travelCost?: number
}

export type PartSettingsMap = Record<string, PartSettings>

/** The quote-level values a part falls back to. */
export interface SharedSettings {
  prep: string
  ceilingHeight: string
  access: string
  painters: number
  logisticsNotes: string
  waste: number
  contingency: number
  overheadPct: number
  travelCost: number
}

const KEYS: (keyof PartSettings)[] = [
  'prep', 'ceilingHeight', 'access', 'painters', 'logisticsNotes',
  'waste', 'contingency', 'overheadPct', 'travelCost',
]

/**
 * Only the keys a part has actually answered.
 *
 * `undefined` means unanswered, so it must not survive the merge — spreading
 * an object that holds `access: undefined` over the shared settings would
 * blank the access the quote does have, which is the quiet version of the bug
 * this whole module exists to fix.
 */
export function overridesOf(s: PartSettings | undefined): PartSettings {
  const out: PartSettings = {}
  if (!s) return out
  for (const k of KEYS) {
    const v = s[k]
    if (v === undefined || v === null || v === '') continue
    // A deliberate 0 is an answer — no contingency, no travel — and `''` is
    // not, which is why empty string is dropped above and 0 is kept here.
    ;(out as any)[k] = v
  }
  return out
}

/** What a part is actually costed and described from. */
export const settingsFor = (
  map: PartSettingsMap | undefined, partId: string, shared: SharedSettings,
): SharedSettings => ({ ...shared, ...overridesOf(map?.[partId]) })

/** Set one field on one part. Clearing it hands the part back to the quote. */
export function setPartField(
  map: PartSettingsMap, partId: string, field: keyof PartSettings, value: unknown,
): PartSettingsMap {
  const next: PartSettings = { ...(map[partId] ?? {}) }
  if (value === undefined || value === null || value === '') delete next[field]
  else (next as any)[field] = value
  const out = { ...map, [partId]: next }
  // A part with nothing of its own is not an entry — it keeps the saved state
  // honest about which parts have actually been decided separately.
  if (!Object.keys(overridesOf(next)).length) delete out[partId]
  return out
}

/** Which fields a part has answered for itself, for the badge on its block. */
export const overriddenFields = (map: PartSettingsMap | undefined, partId: string): string[] =>
  Object.keys(overridesOf(map?.[partId]))

/** Does any part differ from the quote? Drives "shared" vs "per part" copy. */
export const anyOverrides = (map: PartSettingsMap | undefined): boolean =>
  !!map && Object.keys(map).some(id => overriddenFields(map, id).length > 0)

/** Forget everything a part decided, back to the quote's own settings. */
export function clearPart(map: PartSettingsMap, partId: string): PartSettingsMap {
  const out = { ...map }
  delete out[partId]
  return out
}

/**
 * Drop settings for parts that no longer exist.
 *
 * Parts are rebuilt whenever the split preset changes, so without this a
 * renamed or regrouped split leaves settings keyed to ids nothing references
 * — invisible on screen, still in the saved state, and ready to come back if
 * an id is ever reused.
 */
export function pruneParts(map: PartSettingsMap, partIds: string[]): PartSettingsMap {
  const live = new Set(partIds)
  const out: PartSettingsMap = {}
  for (const [id, s] of Object.entries(map)) if (live.has(id)) out[id] = s
  return out
}

/**
 * One line naming how a part differs, for the AI prompt and the review panel.
 *
 * Only the differences: telling the model the exterior is a heavy prep off
 * full scaffold is useful, repeating the five fields it shares with the quote
 * is noise that crowds out the substrate list.
 */
export function partDiffText(
  map: PartSettingsMap | undefined, partId: string, label: string, shared: SharedSettings,
): string {
  const mine = overridesOf(map?.[partId])
  const bits: string[] = []
  const say = (k: keyof PartSettings, name: string) => {
    if (mine[k] === undefined) return
    if (String(mine[k]) === String((shared as any)[k])) return
    bits.push(`${name} ${mine[k]}`)
  }
  say('prep', 'prep')
  say('ceilingHeight', 'height')
  say('access', 'access')
  say('painters', 'painters')
  say('waste', 'waste %')
  say('contingency', 'contingency %')
  say('overheadPct', 'overhead %')
  say('travelCost', 'travel $')
  const notes = mine.logisticsNotes ? ` Notes: ${mine.logisticsNotes}` : ''
  if (!bits.length && !notes) return ''
  return `${label}: ${bits.join(', ')}.${notes}`.trim()
}
