// V16 quote builder reference data — substrates, production rates, workflows.

export type Sub = { key: string; label: string; unit: 'm2' | 'lm' | 'count'; paint: string; defMethod: string; defFinish: string }

export const INT_SUBS: Sub[] = [
  { key:'ceilings',    label:'Ceilings',              unit:'m2',    paint:'Dulux Ceiling White Flat', defMethod:'Cut & Roll', defFinish:'Flat' },
  { key:'cornice',     label:'Cornice',               unit:'lm',    paint:'Dulux Ceiling White Flat', defMethod:'Brush',      defFinish:'Flat' },
  { key:'walls',       label:'Walls',                 unit:'m2',    paint:'Wash and Wear Low Sheen',  defMethod:'Cut & Roll', defFinish:'Low Sheen' },
  { key:'architraves', label:'Architraves',           unit:'count', paint:'Aquaenamel Semi-Gloss',    defMethod:'Brush',      defFinish:'Semi-Gloss' },
  { key:'skirtings',   label:'Skirting boards',       unit:'lm',    paint:'Aquaenamel Semi-Gloss',    defMethod:'Brush',      defFinish:'Semi-Gloss' },
  { key:'doors_i',     label:'Doors interior',        unit:'count', paint:'Aquaenamel Semi-Gloss',    defMethod:'Cut & Roll', defFinish:'Semi-Gloss' },
  { key:'win_i',       label:'Window frames interior',unit:'count', paint:'Aquaenamel Semi-Gloss',    defMethod:'Brush',      defFinish:'Semi-Gloss' },
  { key:'wardrobes',   label:'Built-in wardrobes',    unit:'count', paint:'Wash and Wear Low Sheen',  defMethod:'Cut & Roll', defFinish:'Low Sheen' },
  { key:'feature',     label:'Feature wall',          unit:'m2',    paint:'Wash and Wear Low Sheen',  defMethod:'Cut & Roll', defFinish:'Low Sheen' },
  { key:'wet_ceil',    label:'Wet area ceilings',     unit:'m2',    paint:'Wash and Wear Low Sheen',  defMethod:'Cut & Roll', defFinish:'Low Sheen (Wet Areas)' },
  { key:'wet_walls',   label:'Wet area walls',        unit:'m2',    paint:'Wash and Wear Low Sheen',  defMethod:'Cut & Roll', defFinish:'Low Sheen (Wet Areas)' },
  { key:'laundry',     label:'Laundry full room',     unit:'m2',    paint:'Wash and Wear Low Sheen',  defMethod:'Cut & Roll', defFinish:'Low Sheen (Wet Areas)' },
]

export const EXT_SUBS: Sub[] = [
  { key:'weatherboards', label:'Weatherboards',              unit:'m2',    paint:'Weathershield Low Sheen',   defMethod:'Brush',           defFinish:'Weathershield Low Sheen' },
  { key:'cladding',      label:'Cladding fibre cement',      unit:'m2',    paint:'Weathershield Low Sheen',   defMethod:'Brush',           defFinish:'Weathershield Low Sheen' },
  { key:'render',        label:'Render and masonry walls',   unit:'m2',    paint:'Weathershield Low Sheen',   defMethod:'Cut & Roll',      defFinish:'Weathershield Low Sheen' },
  { key:'eaves',         label:'Eaves and soffits',          unit:'m2',    paint:'Weathershield Low Sheen',   defMethod:'Cut & Roll',      defFinish:'Weathershield Low Sheen' },
  { key:'fascia',        label:'Fascia boards',              unit:'lm',    paint:'Weathershield Low Sheen',   defMethod:'Brush',           defFinish:'Weathershield Low Sheen' },
  { key:'gutters',       label:'Gutters',                    unit:'lm',    paint:'Weathershield Low Sheen',   defMethod:'Brush',           defFinish:'Weathershield Low Sheen' },
  { key:'downpipes',     label:'Downpipes',                  unit:'count', paint:'Weathershield Low Sheen',   defMethod:'Brush',           defFinish:'Weathershield Low Sheen' },
  { key:'posts',         label:'Posts and columns',          unit:'count', paint:'Weathershield Low Sheen',   defMethod:'Brush',           defFinish:'Weathershield Low Sheen' },
  { key:'balustrades',   label:'Balustrades and handrails',  unit:'lm',    paint:'Weathershield Semi-Gloss',  defMethod:'Brush',           defFinish:'Weathershield Semi-Gloss' },
  { key:'doors_e',       label:'Doors exterior',             unit:'count', paint:'Weathershield Semi-Gloss',  defMethod:'Brush',           defFinish:'Weathershield Semi-Gloss' },
  { key:'garage_e',      label:'Garage doors',               unit:'count', paint:'Weathershield Low Sheen',   defMethod:'Spray',           defFinish:'Weathershield Low Sheen' },
  { key:'fences',        label:'Fences',                     unit:'lm',    paint:'Weathershield Low Sheen',   defMethod:'Brush',           defFinish:'Weathershield Low Sheen' },
  { key:'decks',         label:'Deck/stairs hardwood (oil)', unit:'m2',    paint:'Cutek CD50',                defMethod:'Deck Applicator', defFinish:'Decking Oil' },
  { key:'deck_paint',    label:'Deck/stairs painted',        unit:'m2',    paint:'Taubmans All Weather Deck', defMethod:'Cut & Roll',      defFinish:'Decking Paint Satin (Anti-slip)' },
  { key:'driveway',      label:'Driveway / concrete floors', unit:'m2',    paint:'Super Grip Medium',         defMethod:'Cut & Roll',      defFinish:'Concrete & Paving Satin (Anti-slip)' },
  { key:'roof',          label:'Roof',                       unit:'m2',    paint:'Dulux Roof and Trim',       defMethod:'Spray',           defFinish:'Roof Membrane Satin' },
  { key:'win_e',         label:'Window frames exterior',     unit:'count', paint:'Weathershield Semi-Gloss',  defMethod:'Brush',           defFinish:'Weathershield Semi-Gloss' },
  { key:'architraves_e', label:'Architraves exterior',       unit:'count', paint:'Weathershield Semi-Gloss',  defMethod:'Brush',           defFinish:'Weathershield Semi-Gloss' },
]

export const SPEC_SUBS: Sub[] = [
  { key:'limewash',     label:'Limewash Bauwerk',        unit:'m2',    paint:'Bauwerk Limewash',      defMethod:'Brush',      defFinish:'Special' },
  { key:'cabinets',     label:'Kitchen cabinet doors',   unit:'count', paint:'Aquaenamel Semi-Gloss', defMethod:'Spray',      defFinish:'Semi-Gloss' },
  { key:'timber_stain', label:'Timber stain clear coat', unit:'m2',    paint:'Sikkens Cetol TGL',     defMethod:'Brush',      defFinish:'Special' },
  { key:'firecoat',     label:'Fire-rated BAL areas',    unit:'m2',    paint:'Dulux Firecoat',        defMethod:'Cut & Roll', defFinish:'Special' },
]

export const APP_OPTS = ['Brush', 'Cut & Roll', 'Spray', 'Spray + Backroll', 'Roll', 'Deck Applicator']

/**
 * Spraying loses paint to overspray and atomisation, so a litre covers less
 * ground than the tin claims. The product coverage figures in the library are
 * brush and roll figures.
 */
export const SPRAY_COVERAGE_FACTOR = 0.7

/** What one litre actually covers, given how it is being applied. */
export const coverageFor = (baseCoverage: number, app: string) =>
  (app === 'Spray' || app === 'Spray + Backroll')
    ? baseCoverage * SPRAY_COVERAGE_FACTOR
    : baseCoverage
export const FINISH_OPTS = [
  'Flat', 'Low Sheen', 'Semi-Gloss', 'Gloss', 'Low Sheen (Wet Areas)',
  'Weathershield Low Sheen', 'Weathershield Semi-Gloss', 'Decking Oil',
  'Decking Paint Satin (Anti-slip)', 'Concrete & Paving Satin (Anti-slip)',
  'Roof Membrane Satin', 'Special',
]

// Hours per unit at medium prep, 2 coats
export const PROD_RATES: Record<string, number> = {
  ceilings: 0.050, cornice: 0.060, walls: 0.060, architraves: 0.50, skirtings: 0.050,
  doors_i: 1.00, win_i: 0.50, wardrobes: 1.50, feature: 0.070, laundry: 0.080,
  wet_ceil: 0.060, wet_walls: 0.070,
  weatherboards: 0.120, cladding: 0.075, render: 0.060, eaves: 0.100, fascia: 0.070,
  gutters: 0.050, downpipes: 0.50, posts: 0.50, balustrades: 0.100, doors_e: 1.50,
  garage_e: 2.00, fences: 0.080, decks: 0.100, deck_paint: 0.100, driveway: 0.060,
  roof: 0.080, win_e: 1.00, architraves_e: 0.50,
  limewash: 0.150, cabinets: 1.00, timber_stain: 0.100, firecoat: 0.080,
  beams: 0.130, lining: 0.090, stairs_i: 3.00, balustrades_i: 0.100, rails: 0.050,
  bulkheads: 0.060, brick_i: 0.090, garage_i: 0.055, sills: 0.250, shelving: 0.800,
  pergola: 0.130, verandah_ceil: 0.090, screens: 0.180, lattice: 0.220, gates: 0.800,
  shutters: 0.600, retaining: 0.070, stumps: 0.300, sheds: 0.090, steel_e: 0.120,
  epoxy: 0.080, texture: 0.120, waterproof: 0.100, rust: 0.150, venetian: 0.250,
  antigraffiti: 0.050, linemark: 0.050, leadpaint: 0.200,
}

/**
 * What each service actually involves.
 *
 * The job type used to be a bare string that other code interrogated with
 * regular expressions — `/interior/i.test(type)` decided which substrates got
 * a sprayed undercoat. That works until a service is named something the
 * pattern does not catch, and it cannot be extended without editing the
 * pattern. These are the same thirteen names, with the facts about them
 * written down instead of inferred.
 */
export interface Service {
  /** The stored job type. Unchanged, so existing jobs keep their type. */
  id: string
  /** Covers interior surfaces / exterior surfaces. */
  interior: boolean
  exterior: boolean
  /** New work rather than a repaint: primer over bare substrate, spray. */
  newBuild: boolean
  /**
   * Both at once: existing surfaces to repaint and new ones to treat as new
   * build, on the same job.
   *
   * It cannot be a third value of newBuild, because the answer is genuinely
   * "both" and every caller that asks is asking about a surface, not about
   * the job. What this flag does is turn on the per-line Existing / New
   * choice, so the question is asked where it can be answered: a renovation
   * has six doors to repaint and three to prime, and no setting on the job
   * can say that.
   */
  mixed?: boolean
  /** How the job usually arrives, which decides what the upload card offers. */
  input: 'drawings' | 'photos' | 'manual'
  /** The substrates this service normally touches, to focus the picker. */
  suggests: string[]
}

const INT_CORE = ['ceilings', 'walls', 'cornice', 'skirtings', 'architraves', 'doors_i', 'win_i']
const INT_WET = ['wet_ceil', 'wet_walls', 'laundry']
const EXT_CORE = ['weatherboards', 'cladding', 'render', 'eaves', 'fascia', 'gutters',
                  'downpipes', 'doors_e', 'win_e', 'architraves_e']

export const SERVICES: Service[] = [
  { id: 'Interior repaint', interior: true, exterior: false, newBuild: false, input: 'photos',
    suggests: [...INT_CORE, ...INT_WET, 'wardrobes', 'feature'] },
  { id: 'Exterior repaint', interior: false, exterior: true, newBuild: false, input: 'photos',
    suggests: [...EXT_CORE, 'posts', 'balustrades', 'garage_e', 'fences'] },
  { id: 'Full repaint interior and exterior', interior: true, exterior: true, newBuild: false, input: 'photos',
    suggests: [...INT_CORE, ...INT_WET, ...EXT_CORE, 'garage_e'] },
  { id: 'New build interior', interior: true, exterior: false, newBuild: true, input: 'drawings',
    suggests: [...INT_CORE, ...INT_WET, 'wardrobes'] },
  { id: 'New build exterior', interior: false, exterior: true, newBuild: true, input: 'drawings',
    suggests: [...EXT_CORE, 'posts', 'balustrades', 'garage_e'] },
  { id: 'New build full', interior: true, exterior: true, newBuild: true, input: 'drawings',
    suggests: [...INT_CORE, ...INT_WET, ...EXT_CORE, 'wardrobes', 'garage_e'] },
  // A renovation is not a repaint with some new work in it, nor a new build
  // with some old: the two sit side by side on the same substrate, and the
  // per-line condition is what tells them apart.
  { id: 'Renovation', interior: true, exterior: true, newBuild: false, mixed: true, input: 'photos',
    suggests: [...INT_CORE, ...INT_WET, ...EXT_CORE, 'wardrobes', 'garage_e'] },
  { id: 'Renovation interior', interior: true, exterior: false, newBuild: false, mixed: true, input: 'photos',
    suggests: [...INT_CORE, ...INT_WET, 'wardrobes'] },
  { id: 'Renovation exterior', interior: false, exterior: true, newBuild: false, mixed: true, input: 'photos',
    suggests: [...EXT_CORE, 'posts', 'balustrades', 'garage_e', 'decks'] },
  { id: 'Deck and timber coating', interior: false, exterior: true, newBuild: false, input: 'photos',
    suggests: ['decks', 'deck_paint', 'balustrades', 'posts', 'timber_stain'] },
  { id: 'Limewash and specialty', interior: true, exterior: true, newBuild: false, input: 'photos',
    suggests: ['limewash', 'walls', 'feature', 'render'] },
  { id: 'Kitchen cabinets', interior: true, exterior: false, newBuild: false, input: 'photos',
    suggests: ['cabinets'] },
  { id: 'Roof coating', interior: false, exterior: true, newBuild: false, input: 'photos',
    suggests: ['roof', 'fascia', 'gutters', 'downpipes'] },
  { id: 'Concrete and driveway', interior: false, exterior: true, newBuild: false, input: 'manual',
    suggests: ['driveway'] },
  { id: 'Queenslander restoration', interior: true, exterior: true, newBuild: false, input: 'photos',
    suggests: [...EXT_CORE, ...INT_CORE, 'balustrades', 'posts', 'decks'] },
  { id: 'Multi-unit commercial', interior: true, exterior: true, newBuild: true, input: 'drawings',
    suggests: [...INT_CORE, ...EXT_CORE, 'firecoat'] },
]

export const SERVICE_BY_ID: Record<string, Service> =
  Object.fromEntries(SERVICES.map(s => [s.id, s]))

/** The selectable job types. Derived, so the two lists cannot drift. */
export const JOB_TYPES = SERVICES.map(s => s.id)

/** The service for a stored job type, falling back to the first. */
export const serviceFor = (jobType: string): Service =>
  SERVICE_BY_ID[jobType] ?? SERVICES[0]

/** Which substrate groups a service puts in play. */
export function serviceGroups(jobType: string): Array<'Interior' | 'Exterior' | 'Specialty'> {
  const s = serviceFor(jobType)
  const out: Array<'Interior' | 'Exterior' | 'Specialty'> = []
  if (s.interior) out.push('Interior')
  if (s.exterior) out.push('Exterior')
  // Specialty is never excluded: a limewash feature wall or a fire-rated
  // soffit can turn up on any job, and hiding the group hides the quantity.
  out.push('Specialty')
  return out
}

export const QUOTE_TERMS = ['Labour and materials', 'Labour only', 'Hourly rate', 'Estimate']

export const PREP_OPTS = [
  'Light — good condition, minor prep',
  'Medium — some patching and gapping',
  'Heavy — significant repairs and peeling',
  'Restoration and full strip',
  'New build — priming required',
]
export const HEIGHT_OPTS = ['Standard 2.4m', 'Medium 2.7m', 'High 3m plus', 'Raked and vaulted']
export const ACCESS_OPTS = [
  'Standard — ladders only',
  'Moderate — some trestles and scaffold',
  'High — full scaffold and roof access',
]
export const METHOD_OPTS = [
  { v: 'roll', l: 'Brush & Roll' },
  { v: 'spray', l: 'Spray' },
  { v: 'both', l: 'Spray + Back-roll' },
]
export const CONS_PREP = [
  { v: 'light', l: 'Light — clean and paint only' },
  { v: 'medium', l: 'Medium — sand, fill, spot prime' },
  { v: 'heavy', l: 'Heavy — full strip, major repairs, prime all' },
  { v: 'new_build', l: 'New build — prime and finish only' },
]

// ── Workflow templates ───────────────────────────────────────
// Verbatim from V16 JOB_WORKFLOWS. Every job type opens with a Prep phase whose
// items each carry their own default level; the remaining phases are plain
// steps. "Load process steps" emits one row per non-None prep item plus one per
// later phase, which is what produces the quote's labour breakdown.
export const PREP_LEVELS = ['None', 'Low', 'Medium', 'High', 'Full']

export type PrepItem = { id: string; label: string; def: string }
export type Phase = { id: string; name: string; isPrep?: boolean; items?: PrepItem[] }

export const JOB_WORKFLOWS: Record<string, { phases: Phase[] }> = {
  'Interior repaint': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup', label:'Site set up',                     def:'None' },
      { id:'cleaning',   label:'Cleaning (walls, surfaces)',      def:'None' },
      { id:'furniture',  label:'Moving furniture',                def:'None' },
      { id:'masking',    label:'Covering and masking',            def:'None' },
      { id:'filling',    label:'Filling, sanding and dusting off',def:'None' },
      { id:'gapping',    label:'Gapping',                         def:'None' },
      { id:'spot_prime', label:'Spot priming and stain blocking', def:'None' },
    ]},
    { id:'ceilings', name:'Ceilings' },
    { id:'trims',    name:'Trims and doors (semi-gloss)' },
    { id:'walls',    name:'Walls' },
    { id:'touchups', name:'Touch ups' },
    { id:'cleanup',  name:'Clean up and pack up' },
  ]},
  'Exterior repaint': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup',  label:'Site set up',                     def:'Low' },
      { id:'press_wash',  label:'Pressure washing',                def:'Medium' },
      { id:'mould_treat', label:'Mould treating',                  def:'Low' },
      { id:'masking',     label:'Covering and masking',            def:'Medium' },
      { id:'filling',     label:'Filling, sanding and dusting off',def:'Medium' },
      { id:'gapping',     label:'Gapping',                         def:'Low' },
      { id:'spot_prime',  label:'Spot priming and stain blocking', def:'Low' },
      { id:'rust_treat',  label:'Rust treating',                   def:'None' },
    ]},
    { id:'roof',     name:'Roof' },
    { id:'gutters',  name:'Gutters' },
    { id:'fascia',   name:'Fascia boards' },
    { id:'eaves',    name:'Eaves and soffits' },
    { id:'gables',   name:'Gables' },
    { id:'walls',    name:'Walls (weatherboards, cladding, rendered)' },
    { id:'trims',    name:'Architraves, frames, windows, doors, handrails' },
    { id:'floors',   name:'Floors, decks, hardwood oiling, concrete, driveway, steps' },
    { id:'touchups', name:'Touch ups' },
    { id:'cleanup',  name:'Clean up and pack up' },
  ]},
  'Full repaint interior and exterior': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup',  label:'Site set up',                     def:'Low' },
      { id:'cleaning',    label:'Cleaning (internal surfaces)',    def:'Medium' },
      { id:'furniture',   label:'Moving furniture',                def:'Low' },
      { id:'press_wash',  label:'Pressure washing (exterior)',     def:'Medium' },
      { id:'mould_treat', label:'Mould treating',                  def:'Low' },
      { id:'masking',     label:'Covering and masking',            def:'Medium' },
      { id:'filling',     label:'Filling, sanding and dusting off',def:'Medium' },
      { id:'gapping',     label:'Gapping',                         def:'Low' },
      { id:'spot_prime',  label:'Spot priming and stain blocking', def:'Low' },
      { id:'rust_treat',  label:'Rust treating',                   def:'None' },
    ]},
    { id:'ceilings', name:'Ceilings' },
    { id:'trims_i',  name:'Trims and doors — interior (semi-gloss)' },
    { id:'walls_i',  name:'Walls — interior' },
    { id:'roof',     name:'Roof' },
    { id:'gutters',  name:'Gutters' },
    { id:'fascia',   name:'Fascia boards' },
    { id:'eaves',    name:'Eaves and soffits' },
    { id:'gables',   name:'Gables' },
    { id:'walls_e',  name:'Walls — exterior' },
    { id:'trims_e',  name:'Architraves, frames, windows, doors, handrails (exterior)' },
    { id:'floors',   name:'Floors, decks, hardwood oiling, concrete, driveway, steps' },
    { id:'touchups', name:'Touch ups' },
    { id:'cleanup',  name:'Clean up and pack up' },
  ]},
  'New build interior': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup', label:'Site set up',                     def:'None' },
      { id:'masking',    label:'Covering and masking',            def:'None' },
      { id:'filling',    label:'Filling, sanding and dusting off',def:'None' },
    ]},
    { id:'undercoat', name:'Spray undercoat to all substrates (1 coat Acrylic)' },
    { id:'gapping',   name:'Gapping (after undercoat)' },
    { id:'ceilings',  name:'Ceilings' },
    { id:'trims',     name:'Trims and doors (semi-gloss)' },
    { id:'walls',     name:'Walls' },
    { id:'touchups',  name:'Touch ups' },
    { id:'cleanup',   name:'Clean up and pack up' },
  ]},
  'New build exterior': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup', label:'Site set up',                     def:'None' },
      { id:'masking',    label:'Covering and masking',            def:'None' },
      { id:'filling',    label:'Filling, sanding and dusting off',def:'None' },
    ]},
    { id:'undercoat', name:'Spray/brush undercoat to all substrates (1 coat Acrylic)' },
    { id:'gapping',   name:'Gapping (after undercoat)' },
    { id:'gutters',   name:'Gutters' },
    { id:'fascia',    name:'Fascia boards' },
    { id:'eaves',     name:'Eaves and soffits' },
    { id:'gables',    name:'Gables' },
    { id:'walls',     name:'Walls (weatherboards, cladding, rendered)' },
    { id:'trims',     name:'Architraves, frames, windows, doors, handrails' },
    { id:'floors',    name:'Floors, decks, concrete, driveway, steps' },
    { id:'touchups',  name:'Touch ups' },
    { id:'cleanup',   name:'Clean up and pack up' },
  ]},
  'New build full': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup', label:'Site set up',                     def:'None' },
      { id:'masking',    label:'Covering and masking',            def:'None' },
      { id:'filling',    label:'Filling, sanding and dusting off',def:'None' },
    ]},
    { id:'undercoat', name:'Spray undercoat to all substrates (1 coat Acrylic)' },
    { id:'gapping',   name:'Gapping (after undercoat)' },
    { id:'ceilings',  name:'Ceilings' },
    { id:'trims_i',   name:'Trims and doors — interior (semi-gloss)' },
    { id:'walls_i',   name:'Walls — interior' },
    { id:'gutters',   name:'Gutters' },
    { id:'fascia',    name:'Fascia boards' },
    { id:'eaves',     name:'Eaves and soffits' },
    { id:'gables',    name:'Gables' },
    { id:'walls_e',   name:'Walls — exterior' },
    { id:'trims_e',   name:'Architraves, frames, windows, doors, handrails (exterior)' },
    { id:'floors',    name:'Floors, decks, concrete, driveway, steps' },
    { id:'touchups',  name:'Touch ups' },
    { id:'cleanup',   name:'Clean up and pack up' },
  ]},
  // A renovation runs both sequences on the same site. The prep is a
  // repaint's — washing, filling, gapping, stain blocking, all of which the
  // existing surfaces need and the new work does not — and the priming step
  // is the new build's, limited to the new substrates rather than applied to
  // everything. Keeping them as separate steps is what lets the hours against
  // each be honest: priming nine new door frames is not the same step as
  // sanding back twenty years of enamel.
  'Renovation': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup',  label:'Site set up',                      def:'Low' },
      { id:'cleaning',    label:'Cleaning (internal surfaces)',     def:'Medium' },
      { id:'furniture',   label:'Moving furniture',                 def:'Low' },
      { id:'press_wash',  label:'Pressure washing (exterior)',      def:'Medium' },
      { id:'mould_treat', label:'Mould treating',                   def:'Low' },
      { id:'masking',     label:'Covering and masking',             def:'Medium' },
      { id:'filling',     label:'Filling, sanding and dusting off', def:'Medium' },
      { id:'gapping',     label:'Gapping',                          def:'Low' },
      { id:'spot_prime',  label:'Spot priming and stain blocking',  def:'Medium' },
      { id:'rust_treat',  label:'Rust treating',                    def:'None' },
    ]},
    { id:'prime_new', name:'Prime new substrates only (1 coat)' },
    { id:'gap_new',   name:'Gapping to new work (after primer)' },
    { id:'ceilings',  name:'Ceilings' },
    { id:'trims_i',   name:'Trims and doors — interior (semi-gloss)' },
    { id:'walls_i',   name:'Walls — interior' },
    { id:'gutters',   name:'Gutters' },
    { id:'fascia',    name:'Fascia boards' },
    { id:'eaves',     name:'Eaves and soffits' },
    { id:'walls_e',   name:'Walls — exterior' },
    { id:'trims_e',   name:'Architraves, frames, windows, doors, handrails (exterior)' },
    { id:'floors',    name:'Floors, decks, concrete, driveway, steps' },
    { id:'touchups',  name:'Touch ups' },
    { id:'cleanup',   name:'Clean up and pack up' },
  ]},
  'Renovation interior': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup',  label:'Site set up',                      def:'Low' },
      { id:'cleaning',    label:'Cleaning (walls, surfaces)',       def:'Medium' },
      { id:'furniture',   label:'Moving furniture',                 def:'Low' },
      { id:'masking',     label:'Covering and masking',             def:'Medium' },
      { id:'filling',     label:'Filling, sanding and dusting off', def:'Medium' },
      { id:'gapping',     label:'Gapping',                          def:'Low' },
      { id:'spot_prime',  label:'Spot priming and stain blocking',  def:'Medium' },
    ]},
    { id:'prime_new', name:'Prime new substrates only (1 coat)' },
    { id:'gap_new',   name:'Gapping to new work (after primer)' },
    { id:'ceilings',  name:'Ceilings' },
    { id:'trims',     name:'Trims and doors (semi-gloss)' },
    { id:'walls',     name:'Walls' },
    { id:'touchups',  name:'Touch ups' },
    { id:'cleanup',   name:'Clean up and pack up' },
  ]},
  'Renovation exterior': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup',  label:'Site set up',                      def:'Low' },
      { id:'press_wash',  label:'Pressure washing',                 def:'Medium' },
      { id:'mould_treat', label:'Mould treating',                   def:'Low' },
      { id:'masking',     label:'Covering and masking',             def:'Medium' },
      { id:'filling',     label:'Filling, sanding and dusting off', def:'Medium' },
      { id:'gapping',     label:'Gapping',                          def:'Low' },
      { id:'spot_prime',  label:'Spot priming and stain blocking',  def:'Medium' },
      { id:'rust_treat',  label:'Rust treating',                    def:'None' },
    ]},
    { id:'prime_new', name:'Prime new substrates only (1 coat)' },
    { id:'gap_new',   name:'Gapping to new work (after primer)' },
    { id:'gutters',   name:'Gutters' },
    { id:'fascia',    name:'Fascia boards' },
    { id:'eaves',     name:'Eaves and soffits' },
    { id:'gables',    name:'Gables' },
    { id:'walls',     name:'Walls (weatherboards, cladding, rendered)' },
    { id:'trims',     name:'Architraves, frames, windows, doors, handrails' },
    { id:'floors',    name:'Floors, decks, concrete, driveway, steps' },
    { id:'touchups',  name:'Touch ups' },
    { id:'cleanup',   name:'Clean up and pack up' },
  ]},
  'Deck and timber coating': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'cleaning', label:'Cleaning',    def:'High' },
      { id:'sanding',  label:'Sanding',     def:'High' },
      { id:'dusting',  label:'Dusting off', def:'Medium' },
    ]},
    { id:'coating', name:'Coating (oil or paint)' },
    { id:'cleanup', name:'Clean up and pack up' },
  ]},
  'Limewash and specialty': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup', label:'Site set up',         def:'Low' },
      { id:'furniture',  label:'Moving furniture',    def:'Low' },
      { id:'masking',    label:'Masking and covering',def:'Medium' },
      { id:'patching',   label:'Patching and sanding',def:'Medium' },
      { id:'gapping',    label:'Gapping',             def:'Low' },
    ]},
    { id:'undercoat', name:'Acrylic undercoat' },
    { id:'base',      name:'Special base coat' },
    { id:'limewash',  name:'Limewash coating' },
    { id:'cleanup',   name:'Clean up and pack up' },
  ]},
  'Kitchen cabinets': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup', label:'Site set up',                 def:'Low' },
      { id:'furniture',  label:'Moving furniture',            def:'Low' },
      { id:'masking',    label:'Masking and covering',        def:'Medium' },
      { id:'doors_hw',   label:'Removing doors and hardware', def:'Medium' },
      { id:'degreasing', label:'Degreasing',                  def:'High' },
    ]},
    { id:'primer',   name:'Primer coat' },
    { id:'topcoats', name:'Top coats' },
    { id:'cleanup',  name:'Clean up and pack up' },
  ]},
  'Roof coating': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'press_wash', label:'Pressure washing',     def:'High' },
      { id:'rust_treat', label:'Rust treating',        def:'Medium' },
      { id:'masking',    label:'Masking and covering', def:'Medium' },
    ]},
    { id:'priming',    name:'Priming' },
    { id:'topcoating', name:'Top coating' },
    { id:'touchups',   name:'Touch ups' },
    { id:'cleanup',    name:'Clean up and pack up' },
  ]},
  'Concrete and driveway': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup', label:'Site set up',                   def:'Low' },
      { id:'moving',     label:'Moving stuff',                  def:'Low' },
      { id:'press_wash', label:'Cleaning and pressure washing', def:'High' },
      { id:'etch_prime', label:'Etch priming',                  def:'Medium' },
      { id:'acid_wash',  label:'Acid washing',                  def:'None' },
      { id:'masking',    label:'Masking and covering',          def:'Medium' },
    ]},
    { id:'sealer',     name:'Sealer coat' },
    { id:'topcoating', name:'Top coating' },
    { id:'touchups',   name:'Touch ups' },
    { id:'cleanup',    name:'Clean up and pack up' },
  ]},
  'Queenslander restoration': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup',    label:'Site set up',                  def:'Low' },
      { id:'moving',        label:'Moving stuff',                 def:'Low' },
      { id:'masking',       label:'Covering and masking',         def:'Medium' },
      { id:'stripping',     label:'Paint stripping and scraping', def:'Full' },
      { id:'oil_prime',     label:'Oil base priming',             def:'Full' },
      { id:'filling',       label:'Filling and sanding',          def:'High' },
      { id:'grain_fill',    label:'Grain filling',                def:'Medium' },
      { id:'acrylic_prime', label:'Acrylic priming',              def:'Full' },
      { id:'gapping',       label:'Gapping',                      def:'Medium' },
    ]},
    { id:'roof',     name:'Roof' },
    { id:'gutters',  name:'Gutters' },
    { id:'fascia',   name:'Fascia boards' },
    { id:'eaves',    name:'Eaves and soffits' },
    { id:'gables',   name:'Gables' },
    { id:'walls',    name:'Walls (weatherboards, cladding)' },
    { id:'trims',    name:'Architraves, frames, windows, doors, handrails' },
    { id:'floors',   name:'Floors, decks, steps' },
    { id:'touchups', name:'Touch ups' },
    { id:'cleanup',  name:'Clean up and pack up' },
  ]},
  'Multi-unit commercial': { phases: [
    { id:'prep', name:'Prep', isPrep:true, items:[
      { id:'site_setup', label:'Site set up',                     def:'Low' },
      { id:'masking',    label:'Covering and masking',            def:'Medium' },
      { id:'filling',    label:'Filling, sanding and dusting off',def:'Medium' },
      { id:'gapping',    label:'Gapping',                         def:'Low' },
      { id:'spot_prime', label:'Spot priming and stain blocking', def:'Low' },
    ]},
    { id:'ceilings', name:'Ceilings' },
    { id:'trims',    name:'Trims and doors (semi-gloss)' },
    { id:'walls',    name:'Walls' },
    { id:'touchups', name:'Touch ups' },
    { id:'cleanup',  name:'Clean up and pack up' },
  ]},
}

/**
 * Where a prep level is stored.
 *
 * Unscoped it is `<phase>-<item>`, as it always was. A quote split into parts
 * needs one per part: the interior and the exterior both have a "sand" item
 * in their prep phase, and on an unscoped key the exterior's heavy sand would
 * overwrite the interior's light one — same key, two different answers, last
 * one typed wins and nothing on screen to say so.
 */
export const prepKey = (phaseId: string, itemId: string, scope = ''): string =>
  `${scope}${phaseId}-${itemId}`

/** The scope prefix for a part's own prep levels. */
export const partScope = (partId: string): string => `${partId}::`

/**
 * V16 loadWorkflowSteps() — prep items at their chosen level, then each phase.
 *
 * `inScope` decides which surface phases belong in this quote; see
 * lib/processScope, which is where the phase-to-substrate mapping lives. It
 * defaults to keeping everything, so a caller that has no scope to apply —
 * the list shown to the AI for a service that is not this quote's job type,
 * for instance — gets the full programme as before. Prep items are never
 * filtered: prep is work on the site, and its own level already answers
 * whether it is in the quote.
 */
export function workflowStepNames(
  jobType: string, levels: Record<string, string>, scope = '',
  inScope: (phaseId: string) => boolean = () => true,
): string[] {
  const wf = JOB_WORKFLOWS[jobType]
  if (!wf) return []
  const out: string[] = []
  wf.phases.forEach(ph => {
    if (ph.isPrep) {
      ph.items?.forEach(item => {
        const level = levels[prepKey(ph.id, item.id, scope)] ?? item.def
        if (level === 'None') return
        out.push(`Prep — ${item.label} [${level}]`)
      })
    } else if (inScope(ph.id)) {
      out.push(ph.name)
    }
  })
  return out
}

/** The default prep level for every item of a job type's prep phase. */
export function defaultPrepLevels(jobType: string, scope = ''): Record<string, string> {
  const wf = JOB_WORKFLOWS[jobType]
  const out: Record<string, string> = {}
  wf?.phases.forEach(ph => {
    if (!ph.isPrep) return
    ph.items?.forEach(item => { out[prepKey(ph.id, item.id, scope)] = item.def })
  })
  return out
}

/** The job types that have a workflow to load. */
export const WORKFLOW_TYPES = Object.keys(JOB_WORKFLOWS)

/**
 * The workflow a part should start on.
 *
 * Taken from the substrates it actually holds, because that is what the part
 * is: a part of nothing but exterior surfaces wants the exterior programme,
 * whatever the job type says about the whole house. A part that mixes them,
 * or holds none yet, keeps the quote's own job type — there is nothing better
 * to guess from and guessing wrong costs more than not guessing.
 */
export function workflowForPart(
  groups: string[], jobType: string, newBuild = false,
): string {
  const uniq = new Set(groups.filter(Boolean))
  if (uniq.size !== 1) return jobType
  const only = [...uniq][0]
  if (only === 'Interior') return newBuild ? 'New build interior' : 'Interior repaint'
  if (only === 'Exterior') return newBuild ? 'New build exterior' : 'Exterior repaint'
  // Specialty has no workflow of its own; the quote's job type is the best
  // available answer rather than a programme for the wrong trade.
  return jobType
}

export const BENCHMARKS: [string, string][] = [
  ['Interior small', '$2,400 to $6,700'],
  ['Interior medium', '$7,700 to $16,500'],
  ['Exterior medium', '$13,900 to $21,800'],
  ['Exterior large', '$37,000 plus'],
  ['Full repaint', '$18,800 to $38,000'],
  ['Queenslander', '$38,500'],
  ['New build ext', '$21,400 plus'],
  ['Multi-unit', '$21,400 to $137,000'],
  ['Deck and timber', '$5,100 plus'],
  ['Hourly rate', '$70 to $75 per hr'],
]

/**
 * The product each undercoat type actually is.
 *
 * Undercoat litres used to be added to the top coat's bucket, so a new build —
 * where every substrate gets one coat of acrylic undercoat under two top coats
 * — had a third of its paint attributed to the finish. On the trim that meant
 * a third of the semi-gloss figure was undercoat, bought at enamel prices.
 */
export const UNDERCOAT_PRODUCTS: Record<string, string> = {
  'Acrylic': 'Dulux Acrylic Undercoat',
  'Oil-based': 'Dulux Oil Based Undercoat',
  'Shellac': 'Zinsser BIN Shellac Primer',
  'Special': 'Specialty primer',
}

/**
 * Find a paint product in the library by name.
 *
 * This used to compare the first word only: `want.toLowerCase().split(' ')[0]`.
 * Nearly every product in the library begins "Dulux", so every Dulux-named
 * substrate matched whichever Dulux product happened to be listed first —
 * roof paint and fire-rated coating were both priced as ceiling white. The
 * substrates whose names do not start with a brand matched nothing at all and
 * were quoted at no price.
 *
 * Brand words are deliberately weak: "Dulux Weathershield Semi-Gloss" should
 * be found by "Weathershield Semi-Gloss", and must not be found by "Dulux
 * Ceiling White".
 */
const BRANDS = new Set([
  'dulux', 'berger', 'taubmans', 'sikkens', 'acratex', 'cutek', 'bauwerk',
  'resene', 'porters', 'zinsser', 'haymes', 'wattyl',
])
const FILLER = new Set(['and', 'the', 'of', 'with', 'all'])
// Words that describe a coating rather than identify it. Two products sharing
// only "primer" are not the same product.
const GENERIC = new Set([
  'primer', 'undercoat', 'paint', 'coat', 'coating', 'sheen', 'gloss', 'flat',
  'matt', 'semi', 'low', 'white', 'clear', 'exterior', 'interior', 'based',
])

const tokens = (name: string) =>
  String(name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)

export function matchProduct<T extends { product?: string }>(
  want: string, lib: T[],
): T | undefined {
  const wanted = tokens(want)
  if (!wanted.length || !lib?.length) return undefined

  let best: T | undefined
  let bestScore = 0

  for (const cand of lib) {
    const have = new Set(tokens(cand.product ?? ''))
    if (!have.size) continue
    let score = 0
    for (const w of wanted) {
      if (FILLER.has(w)) continue
      // A brand in common is worth something, but never enough on its own.
      if (have.has(w)) score += BRANDS.has(w) ? 0.25 : GENERIC.has(w) ? 0.5 : 1
    }
    if (score > bestScore) { bestScore = score; best = cand }
  }

  // At least one distinctive word in common. A shared brand alone is not a
  // match — that is exactly the mistake this replaces.
  return bestScore >= 1 ? best : undefined
}
