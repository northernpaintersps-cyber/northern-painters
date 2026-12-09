// Pricing a quote in groups, each from its own substrates.
//
// A client asks for interior, exterior and deck restoring priced separately,
// and the groups are not fixed — sometimes rafters and architraves are wanted
// apart even though both are interior. So a group is any set of substrates,
// and its price is built UP from the work in it.
//
// The first version of this divided the finished quote price across the groups
// pro-rata. That is one estimate presented as several: a group with expensive
// paint and light labour came out shaped by the job average rather than by its
// own work. Each group is now costed from its own labour and its own
// materials, with the quote's own percentages applied to its own figures, and
// the quote total is the sum of the groups rather than the thing being carved
// up.
//
// Two properties hold together, which is what makes it safe to print:
// every group's price is its own work, AND the groups sum to exactly what the
// quote would have charged undivided.

import { SUB_BY_KEY, substrateTotals, type SubEntry, type SubGroup } from '@/lib/substrates'
import { serviceFor, SERVICES } from '@/lib/quoteData'
import { genId } from '@/lib/utils'

export type SplitBy = 'group' | 'service' | 'custom'

/** A group as the user arranges it. The price is not theirs to set. */
export interface PartDef {
  id: string
  label: string
  keys: string[]
}

export interface PricedPart extends PartDef {
  /** Its own labour, after contingency. */
  labour: number
  /** Its own materials, after waste, including its share of consumables. */
  materials: number
  /** Equipment and travel, which belong to the job and not to a surface. */
  shared: number
  /** What the client sees against this line, ex GST. */
  total: number
}

export interface SplitResult {
  parts: PricedPart[]
  /**
   * Substrates in no group. Their cost is in NO part and therefore in no
   * total — an error to resolve, not a rounding note.
   */
  unassigned: string[]
  /** What the groups come to. The quote total when a split is in use. */
  total: number
  labour: number
  materials: number
  shared: number
}

const r2 = (n: number) => Math.round(n * 100) / 100
const cents = (n: number) => Math.round(n * 100)

/** The substrates a quote actually carries a quantity for. */
export function quotedKeys(substrates: Record<string, SubEntry>): string[] {
  const totals = substrateTotals(substrates)
  const order = Object.keys(SUB_BY_KEY)
  return Object.keys(totals)
    .filter(k => SUB_BY_KEY[k] && Number(totals[k]) > 0)
    .sort((a, b) => order.indexOf(a) - order.indexOf(b))
}

/**
 * What a step costs: hours times the rate times the painters on it.
 *
 * `defaultNp` is what to assume when the step does not say — the crew size,
 * as the quote builder's own step figures assume. Defaulting to one painter
 * in one place and the crew in the other made the split distribute less
 * labour than the quote charged for exactly those steps.
 */
export const stepLabour = (step: SplitProcess, avgRate: number, defaultNp = 1): number =>
  r2((Number(step.hours) || 0) * (Number(avgRate) || 0)
    * Math.max(1, Number(step.np) || Number(defaultNp) || 1))

// ── Direct cost per substrate ───────────────────────────────

export interface DirectCosts {
  labour: Record<string, number>
  materials: Record<string, number>
  /** Labour on phases that touch no surface: set-up, protect, clean-up. */
  unattributedLabour: number
  /**
   * Labour on phases pinned to a part by hand, by part id.
   *
   * Masking the interior and masking the exterior are different money
   * against different parts, and neither paints a surface — so without
   * this, one of them pays for some of the other.
   */
  labourByPart: Record<string, number>
  /** Materials pinned to a part by hand, rather than through its surfaces. */
  materialsByPart: Record<string, number>
}

/** The pricing a part may decide for itself. Absent fields follow the quote. */
export interface PartPricing {
  waste?: number
  contingency?: number
  overheadPct?: number
  travelCost?: number
}

/** A phase, as the quote builder holds it. `part` pins it to a priced part. */
export interface SplitProcess {
  name: string
  hours: number
  np: number
  covers?: string[]
  part?: string
  service?: string
}

/**
 * What each surface is carrying, before any percentage or shared cost.
 *
 * Quantity mode gives labour per key directly. Process mode gives it through
 * each phase's `covers`, split across the substrates a phase touches and
 * weighted by their book hours, so a phase over a big wall and a small ceiling
 * does not credit them equally.
 */
export function directCosts(input: {
  keys: string[]
  labourByKey?: Record<string, number>
  materialsByKey?: Record<string, number>
  /** A product allocated to one part by hand. Its whole cost is that part's. */
  materialsByPart?: Record<string, number>
  processes?: SplitProcess[]
  avgRate?: number
  weight?: Record<string, number>
  /** The parts in play, so a phase pinned to one that no longer exists can
   *  fall back to its surfaces rather than taking its money with it. */
  partIds?: string[]
  /** Painters on a step that does not say. The quote builder defaults this
   *  to the crew size, and costing it at one painter here instead would
   *  distribute those steps' labour short of what the quote charged. */
  defaultNp?: number
  /**
   * Crew size a part decided for itself, for steps that do not say their own.
   *
   * A step that lands wholly in one part is done by that part's crew — two
   * inside, four on the scaffold — so costing it at the quote's crew size
   * prices one of them wrong. A step spread across parts has no single crew
   * and keeps the quote's.
   */
  npByPart?: Record<string, number>
  /** Which surfaces each part holds, to tell where an unpinned step lands. */
  keysByPart?: Record<string, string[]>
}): DirectCosts {
  const {
    keys, labourByKey, materialsByKey = {}, materialsByPart = {}, processes,
    avgRate = 0, weight = {}, partIds, defaultNp = 1,
    npByPart, keysByPart,
  } = input
  const labour: Record<string, number> = Object.fromEntries(keys.map(k => [k, 0]))
  const materials: Record<string, number> = Object.fromEntries(keys.map(k => [k, 0]))
  const labourByPart: Record<string, number> = {}
  let unattributedLabour = 0

  const realPart = (id: unknown): string | null => {
    const s = String(id ?? '').trim()
    if (!s) return null
    return !partIds || partIds.includes(s) ? s : null
  }

  /**
   * The one part a step belongs to, or null if it straddles them.
   *
   * Worked out before the step is costed, because which part it lands in
   * decides whose crew size it is costed at.
   */
  const landsOn = (p: SplitProcess): string | null => {
    const pinned = realPart(p.part)
    if (pinned) return pinned
    if (!keysByPart) return null
    const covers = (p.covers ?? []).filter(k => keys.includes(k))
    if (!covers.length) return null
    const hit = Object.entries(keysByPart)
      .filter(([, ks]) => covers.some(k => ks.includes(k)))
      .map(([id]) => id)
    return hit.length === 1 ? hit[0] : null
  }

  if (labourByKey && Object.keys(labourByKey).length) {
    for (const k of keys) labour[k] += Number(labourByKey[k]) || 0
  } else if (processes?.length) {
    for (const p of processes) {
      const home = landsOn(p)
      const np = (home && npByPart?.[home]) || defaultNp
      const cost = stepLabour(p, avgRate, np)
      if (cost <= 0) continue

      // Pinned by hand: the whole step belongs to that part. Its `covers`
      // still say which surfaces it worked, which is what the rate data
      // reads — a different question from which price the client sees.
      const pinned = realPart(p.part)
      if (pinned) {
        labourByPart[pinned] = (labourByPart[pinned] ?? 0) + cost
        continue
      }

      const covers = (p.covers ?? []).filter(k => keys.includes(k))
      if (!covers.length) { unattributedLabour += cost; continue }
      const ws = covers.map(k => weight[k] ?? 0)
      const tot = ws.reduce((a, b) => a + b, 0)
      covers.forEach((k, i) => {
        labour[k] += cost * (tot > 0 ? ws[i] / tot : 1 / covers.length)
      })
    }
  }

  for (const k of keys) materials[k] += Number(materialsByKey[k]) || 0
  return { labour, materials, unattributedLabour, labourByPart, materialsByPart }
}

// ── The preset arrangements ─────────────────────────────────

const GROUP_ORDER: SubGroup[] = ['Interior', 'Exterior', 'Specialty']

/** Interior / Exterior / Specialty, from each substrate's own group. */
export function partsByGroup(keys: string[]): PartDef[] {
  const out: PartDef[] = []
  for (const g of GROUP_ORDER) {
    const inGroup = keys.filter(k => SUB_BY_KEY[k]?.group === g)
    if (inGroup.length) out.push({ id: `grp-${g}`, label: g, keys: inGroup })
  }
  return out
}

/**
 * One group per service in the quote — interior repaint, exterior repaint,
 * deck and timber coating. A substrate claimed by two services goes to the
 * first that claims it, since splitting one surface across two prices is not
 * something a client can act on. Anything no service claims joins the main job
 * type rather than being left out and silently uncharged.
 */
export function partsByService(keys: string[], jobType: string, extraServices: string[] = []): PartDef[] {
  const services = [jobType, ...extraServices].filter(Boolean)
    .filter((s, i, a) => a.indexOf(s) === i)
  const taken = new Set<string>()
  const out: PartDef[] = []

  for (const id of services) {
    const svc = SERVICES.find(s => s.id === id) ?? serviceFor(id)
    const mine = keys.filter(k => !taken.has(k) && svc.suggests.includes(k))
    mine.forEach(k => taken.add(k))
    if (mine.length) out.push({ id: `svc-${id}`, label: id, keys: mine })
  }

  const left = keys.filter(k => !taken.has(k))
  if (left.length) {
    const first = out.find(p => p.id === `svc-${jobType}`)
    if (first) first.keys.push(...left)
    else out.push({ id: `svc-${jobType}`, label: jobType || 'Other works', keys: left })
  }
  return out
}

export const presetParts = (
  by: SplitBy, keys: string[], jobType: string, extraServices: string[] = [],
): PartDef[] =>
  by === 'service' ? partsByService(keys, jobType, extraServices) : partsByGroup(keys)

export const newPart = (label = 'New part'): PartDef => ({ id: genId('pt'), label, keys: [] })

// ── Pricing ─────────────────────────────────────────────────

export interface PricingInput {
  /** The quote's own computed figures, for scaling a hand-set override. */
  labourCost: number
  materialsTotal: number
  /** The adjustment fields, seeded from the above and editable. */
  adjLab: number
  adjMat: number
  /**
   * The hand-set materials figure for named parts — the tins bought for each.
   *
   * adjMat on its own is a SCALE (see matScale below), which is the right
   * shape while the figure is one number for the whole job. The Paint
   * Quantity Adjuster turns it into actual tins, and a tin is bought for a
   * part: a 15 L exterior tin scaled across the interior by surface area
   * charges the interior for paint it never sees.
   */
  adjMatByPart?: Record<string, number>
  contingency: number
  waste: number
  overheadPct: number
  consTotal: number
  /**
   * Consumables set against individual groups. A group listed here uses its
   * own figure; the rest share whatever of consTotal is left over. Masking a
   * deck restoration costs nothing like masking an interior, so apportioning
   * by cost was always a guess.
   */
  consByPart?: Record<string, number>
  /** Materials bought for the job that are not paint on a surface. */
  extraMatTotal: number
  extraMatByPart?: Record<string, number>
  equipTotal: number
  /** Access and hire set against individual groups — scaffold on the exterior. */
  equipByPart?: Record<string, number>
  travelCost: number
  /**
   * What a part decided for itself, where it did.
   *
   * The percentages above describe the quote; a part that disagrees says so
   * here. An absent part, or an absent field, takes the quote's — so a split
   * nobody has set per-part prices exactly as it always did, which is what
   * keeps the groups summing to the undivided total in that case.
   *
   * Where a part does set its own, the groups deliberately stop summing to
   * the quote's headline figure: an exterior that carries more overhead
   * costs more, and the headline has to follow the parts rather than the
   * parts being bent back to the headline.
   */
  byPart?: Record<string, PartPricing>
  /**
   * True when the quote prices from the adjusted total — i.e. an estimate has
   * been generated. False means the plain running subtotal, which applies no
   * percentages and does include equipment.
   */
  adjusted: boolean
}

/**
 * Price each group from its own work.
 *
 * The arithmetic mirrors the quote's own, applied to each group's base rather
 * than the whole: contingency on its labour, waste on its materials plus its
 * share of consumables, overhead on that subtotal, travel on top. Which means
 * the groups sum to exactly what the quote charges undivided — proved by test
 * rather than asserted here.
 *
 * Where a labour or materials override has been typed by hand, each group is
 * scaled by the same ratio, so an adjusted total still distributes by the work.
 *
 * Runs in cents with the last group taking the remainder, because three
 * rounded numbers that miss the total by a cent is a document you have to
 * explain.
 */
export function priceGroups(
  defs: PartDef[], direct: DirectCosts, p: PricingInput,
): PricedPart[] {
  if (!defs.length) return []

  // Pinned labour is the part's own, exactly as labour that arrived through
  // one of its surfaces: contingency applies to it, a hand-set total scales
  // it by the same ratio, and travel follows it.
  // Every figure below is coerced, not just defaulted. `?? 0` catches an
  // absent one and lets a NaN through, and a NaN here spreads to the part's
  // total and from there to the quote — which is the worst failure a quote
  // has. The by-surface figures were already safe because directCosts
  // sanitises them on the way in; a PINNED one came straight from the
  // caller, so a junk price on a pinned product priced that part at NaN
  // while the same product unpinned priced at zero.
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
  const labOf = (d: PartDef) =>
    d.keys.reduce((t, k) => t + n(direct.labour[k]), 0)
    + n(direct.labourByPart?.[d.id])
  // Pinned materials are the part's own in exactly the way pinned labour is:
  // waste applies to them, a hand-set materials total scales them by the same
  // ratio, and they sit in the part's share of the shared costs.
  const matOf = (d: PartDef) =>
    d.keys.reduce((t, k) => t + n(direct.materials[k]), 0)
    + n(direct.materialsByPart?.[d.id])

  // Phase labour that belongs to no surface is part of the job and has to be
  // carried; it rides with the shared costs rather than vanishing.
  const rawLab = defs.map(labOf)
  const rawMat = defs.map(matOf)
  const totalRawLab = rawLab.reduce((a, b) => a + b, 0)
  const totalRawMat = rawMat.reduce((a, b) => a + b, 0)
  const totalDirect = totalRawLab + totalRawMat

  // A hand-set override moves every group by the same ratio.
  const labScale = p.labourCost > 0 ? n(p.adjLab) / p.labourCost : (totalRawLab > 0 ? 0 : 1)
  const matScale = p.materialsTotal > 0 ? n(p.adjMat) / p.materialsTotal : (totalRawMat > 0 ? 0 : 1)

  const shares = defs.map((_, i) =>
    totalDirect > 0 ? (rawLab[i] + rawMat[i]) / totalDirect : 1 / defs.length)

  /**
   * Travel is apportioned by LABOUR, not by total cost. Driving to a job is
   * paid for in hours on site, and a group whose paint happens to be
   * expensive did not make the trip any longer.
   */
  const labShares = defs.map((_, i) =>
    totalRawLab > 0 ? rawLab[i] / totalRawLab : 1 / defs.length)

  /**
   * A cost set against individual groups: each named group takes its own
   * figure and the rest share what is left, with the shares re-based over
   * only the unset groups — so fixing one group's scaffold does not quietly
   * move another's.
   */
  const splitCost = (
    rawTotal: number, byPart: Record<string, number> | undefined,
    by: number[] = shares,
  ) => {
    // Coerced, because one absent figure here used to turn every group's
    // price into NaN — and a NaN on a quote is the worst failure available.
    const total = Number.isFinite(Number(rawTotal)) ? Number(rawTotal) : 0
    const own = byPart ?? {}
    const hasOwn = defs.map(d => own[d.id] != null)
    const assigned = defs.reduce((t, d) => t + (Number(own[d.id]) || 0), 0)
    const spare = Math.max(0, total - assigned)
    const restShare = defs.reduce((t, _d, i) => t + (hasOwn[i] ? 0 : by[i]), 0)
    return (i: number) => hasOwn[i]
      ? (Number(own[defs[i].id]) || 0)
      : (restShare > 0 ? spare * (by[i] / restShare) : 0)
  }

  /**
   * A percentage as it applies to one part: its own where it set one, the
   * quote's otherwise. A part that sets nothing is priced by exactly the
   * arithmetic that ran before per-part pricing existed.
   */
  const pctOf = (i: number, field: 'contingency' | 'waste' | 'overheadPct') => {
    const own = p.byPart?.[defs[i].id]?.[field]
    return n(own === undefined || own === null ? (p as any)[field] : own)
  }

  /**
   * Travel, where a part pays its own.
   *
   * Apportioned by LABOUR, not by total cost, and a part may name its own
   * figure — and then the quote's travel is shared over only the parts that
   * did not, re-based over their labour alone.
   *
   * The same remainder rule as consumables, hire and extras, which it did not
   * used to use. It shared the quote's WHOLE figure over the unnamed parts
   * instead of what was left of it, and the result was discontinuous: on a
   * $400 quote, naming the exterior's travel at $300 charged $700, and then
   * naming the interior's at $100 dropped the quote to $400. Adding a cost
   * took $300 off the price.
   *
   * It was defended in a comment as stopping one part's figure from quietly
   * moving another's, but it did not — the interior's share went from $240 to
   * $400 either way, just upward instead of down. The only difference was
   * whether the parts still added up to the quote.
   */
  const travelOf = splitCost(p.travelCost, Object.fromEntries(
    defs.flatMap(d => {
      const own = p.byPart?.[d.id]?.travelCost
      return own === undefined || own === null ? [] : [[d.id, n(own)] as const]
    }),
  ), labShares)

  const consOf = splitCost(p.consTotal, p.consByPart)
  const equipOf = splitCost(p.equipTotal, p.equipByPart)
  // Extra materials sit inside the quote's materials total but belong to no
  // surface, so without this they were scaled away and the groups summed
  // short of the quote whenever a job carried any.
  const extraOf = splitCost(p.extraMatTotal, p.extraMatByPart)

  /**
   * Each part's materials before waste, where a part may name its own.
   *
   * A part that names its tins takes that figure outright — it is money
   * actually spent, so there is no scale to apply to it. The rest share what
   * is LEFT of adjMat, over a basis re-based to their own raw materials, so
   * naming the exterior's tins does not quietly move the interior's.
   *
   * With nothing named, restScale works out to matScale to the last decimal
   * and every figure is exactly what it was before any of this existed —
   * which is the property worth checking rather than trusting.
   */
  const ownMat = defs.map(d => p.adjMatByPart?.[d.id])
  const matSet = ownMat.map(v => v !== undefined && v !== null)
  const assignedMat = defs.reduce((t, _d, i) => t + (matSet[i] ? n(ownMat[i]) : 0), 0)
  const restRawMat = defs.reduce((t, _d, i) => t + (matSet[i] ? 0 : rawMat[i]), 0)
  const restBasis = totalRawMat > 0 ? p.materialsTotal * (restRawMat / totalRawMat) : 0
  const restScale = restBasis > 0
    ? Math.max(0, n(p.adjMat) - assignedMat) / restBasis
    : matScale
  /** A named part's extras are real money too, so they carry no scale either. */
  const matBase = (i: number) => matSet[i]
    ? n(ownMat[i]) + extraOf(i)
    : (rawMat[i] + extraOf(i)) * restScale

  const priced = defs.map((d, i) => {
    const share = shares[i]
    if (!p.adjusted) {
      // No estimate yet: the quote is the plain sum of its parts, equipment
      // included and no percentages anywhere.
      const labour = rawLab[i] + direct.unattributedLabour * share
      const materials = rawMat[i] + extraOf(i)
      const shared = consOf(i) + equipOf(i)
      return { d, labour, materials, shared, total: labour + materials + shared }
    }
    /**
     * The labour override reaches the unattributed labour too.
     *
     * It used to be added raw, outside labScale, and a phase covering no
     * surface is exactly what unattributed labour IS — masking, a site set-up,
     * a clean-down. So on a job with any of it, the labour override did not
     * cover the whole job's labour, and PINNING that phase changed the quote:
     *
     *   masking 800 of a 4000 labour total, calculator says 4800
     *     unpinned   3200 x 1.2 + 800 = 4640
     *     pinned      4000 x 1.2       = 4800
     *
     * so pinning the masking added $160 to a quote it was supposed only to
     * move money inside. With the calculator saying 2000 it took $400 off,
     * and saying nothing it charged $800 of labour the quote had set to zero.
     *
     * It held wherever adjLab equalled the raw labour — labScale is 1 there,
     * and that is the case every existing test used.
     */
    const labour = (rawLab[i] + direct.unattributedLabour * share) * labScale
      * (1 + pctOf(i, 'contingency') / 100)
    // Paint and extra materials scale together, because the quote's materials
    // override covers both; consumables ride in after, before waste. Waste
    // still applies to a part's own tin figure, because it already does to
    // the quote's: the whole-job path is (adjMat + cons) x (1 + waste).
    const materials = (matBase(i) + consOf(i))
      * (1 + pctOf(i, 'waste') / 100)
    // Hire carries overhead but not waste — you do not waste a scaffold.
    const equip = equipOf(i)
    const travel = travelOf(i)
    const overhead = (labour + materials + equip) * (pctOf(i, 'overheadPct') / 100)
    return { d, labour, materials, shared: equip + overhead + travel,
             total: labour + materials + equip + overhead + travel }
  })

  // Cents, with the remainder on the last group.
  const grand = priced.reduce((t, x) => t + cents(x.total), 0)
  let allocated = 0
  return priced.map((x, i) => {
    const last = i === priced.length - 1
    const c = last ? grand - allocated : cents(x.total)
    allocated += c
    return {
      ...x.d,
      labour: r2(x.labour),
      materials: r2(x.materials),
      shared: r2(x.shared),
      total: c / 100,
    }
  })
}

/** Scale the groups to a figure decided for the whole job. */
export function scaleTo(parts: PricedPart[], target: number): PricedPart[] {
  const sum = parts.reduce((t, p) => t + cents(p.total), 0)
  if (!parts.length || sum <= 0) return parts
  const targetC = cents(target)
  let allocated = 0
  return parts.map((p, i) => {
    const last = i === parts.length - 1
    const c = last ? targetC - allocated : Math.round(cents(p.total) * (targetC / sum))
    allocated += c
    return { ...p, total: c / 100 }
  })
}

export function splitQuote(input: {
  substrates: Record<string, SubEntry>
  by: SplitBy
  jobType: string
  extraServices?: string[]
  defs?: PartDef[]
  labourByKey?: Record<string, number>
  materialsByKey?: Record<string, number>
  /** A product allocated to one part by hand. */
  materialsByPart?: Record<string, number>
  processes?: SplitProcess[]
  avgRate?: number
  weight?: Record<string, number>
  /** Painters on a step that does not say its own. */
  defaultNp?: number
  /** Crew size a part decided for itself. */
  npByPart?: Record<string, number>
  pricing: PricingInput
}): SplitResult {
  const keys = quotedKeys(input.substrates)
  const defs = input.defs?.length
    ? input.defs
    : presetParts(input.by, keys, input.jobType, input.extraServices)

  const direct = directCosts({
    keys,
    labourByKey: input.labourByKey,
    materialsByKey: input.materialsByKey,
    materialsByPart: input.materialsByPart,
    processes: input.processes,
    avgRate: input.avgRate,
    weight: input.weight,
    partIds: defs.map(d => d.id),
    defaultNp: input.defaultNp,
    npByPart: input.npByPart,
    keysByPart: Object.fromEntries(defs.map(d => [d.id, d.keys])),
  })

  const assigned = new Set(defs.flatMap(d => d.keys))
  const parts = priceGroups(defs, direct, input.pricing)

  const sum = (f: (p: PricedPart) => number) => r2(parts.reduce((t, p) => t + f(p), 0))
  return {
    parts,
    // Costed bottom-up, a substrate in no group is in no price. Under the old
    // allocation it quietly rode along inside everyone else's share; now it
    // goes missing visibly, which is the honest behaviour.
    unassigned: keys.filter(k => !assigned.has(k)),
    total: sum(p => p.total),
    labour: sum(p => p.labour),
    materials: sum(p => p.materials),
    shared: sum(p => p.shared),
  }
}

/**
 * Where an unpinned step's labour actually lands, for the panel to show.
 *
 * A step whose surfaces all sit in one part is already landing correctly and
 * is not worth pinning; one that straddles them, or covers nothing, is
 * spread — and that is what the user is deciding about.
 */
export function autoLandsOn(
  step: SplitProcess, defs: PartDef[], keys: string[],
): { part: PartDef | null; spread: boolean } {
  const covers = (step.covers ?? []).filter(k => keys.includes(k))
  if (!covers.length) return { part: null, spread: true }
  const hit = defs.filter(d => covers.some(k => d.keys.includes(k)))
  // Covered surfaces that are in no part at all still count as spread: the
  // money is going somewhere other than one clean part.
  const allIn = covers.every(k => defs.some(d => d.keys.includes(k)))
  return hit.length === 1 && allIn ? { part: hit[0], spread: false } : { part: null, spread: true }
}

/** The pricing lines the document prints. */
export const partLines = (parts: PricedPart[]): Array<{ desc: string; total: number }> =>
  parts.map(p => ({ desc: p.label, total: p.total }))

// ── Keeping the parts in step while the quote is being typed ─

/** Move one substrate into a part, taking it out of whichever held it. */
export function assignKey(parts: PartDef[], key: string, partId: string): PartDef[] {
  return parts.map(p => {
    const without = p.keys.filter(k => k !== key)
    return p.id === partId && key ? { ...p, keys: [...without, key] } : { ...p, keys: without }
  })
}

/**
 * Put newly measured substrates into the part they belong in.
 *
 * Splitting from the start is only worth doing if it stays true as the quote
 * is typed. Without this, setting up interior and exterior and then adding a
 * deck leaves the deck in no part at all — its cost in no total, which is the
 * one failure here that loses money rather than merely looking untidy.
 *
 * It only ever adds. A surface deliberately moved to another part stays
 * where it was put, because the preset is a starting point and the estimator
 * is not.
 */
export function absorbUnassigned(
  parts: PartDef[], keys: string[], by: SplitBy, jobType: string, extraServices: string[] = [],
): PartDef[] {
  const held = new Set(parts.flatMap(p => p.keys))
  const loose = keys.filter(k => !held.has(k))
  if (!loose.length) return parts

  // Where the preset would have put them, matched by label so a part the
  // estimator renamed is not duplicated under its original name.
  const wanted = presetParts(by === 'custom' ? 'group' : by, loose, jobType, extraServices)
  const out = parts.map(p => ({ ...p, keys: [...p.keys] }))

  for (const w of wanted) {
    const hit = out.find(p => p.id === w.id)
      ?? out.find(p => p.label.trim().toLowerCase() === w.label.trim().toLowerCase())
    if (hit) hit.keys.push(...w.keys)
    else out.push({ ...w, keys: [...w.keys] })
  }
  return out
}

/** Substrates with a quantity that no part claims — cost in no total. */
export const looseKeys = (parts: PartDef[], keys: string[]): string[] => {
  const held = new Set(parts.flatMap(p => p.keys))
  return keys.filter(k => !held.has(k))
}
