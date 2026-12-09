import { jobPath } from '@/components/JobLink'
import { useState, useMemo, useRef, useEffect } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase, selectAll } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { fmtCurrency, genId, nextJobId, incOf, exToGST } from '@/lib/utils'
import { useBusinessSettings } from '@/pages/SettingsPage'
import {
  generateQuote, suggestProcess, estimateConsumables,
  extractQuantities, type ExtractDoc, type QuantityExtraction,
} from '@/lib/ai'
import {
  PROD_RATES, JOB_TYPES, QUOTE_TERMS,
  PREP_OPTS, HEIGHT_OPTS, ACCESS_OPTS, CONS_PREP,
  JOB_WORKFLOWS, PREP_LEVELS, workflowStepNames, defaultPrepLevels,
  prepKey, partScope, workflowForPart, WORKFLOW_TYPES,
  BENCHMARKS, coverageFor, serviceFor, serviceGroups, UNDERCOAT_PRODUCTS, matchProduct,
} from '@/lib/quoteData'
import { scopedKeys, phaseInScope, inScopeSteps, tickedUnmeasured } from '@/lib/processScope'
import {
  partMaterials, partPaintTotal, paintLine, allocateMaterials, type MatPins,
} from '@/lib/partMaterials'
import { quoteMaterials } from '@/lib/quoteMaterials'
import {
  SUBSTRATES, SUB_BY_KEY, emptySubstrates, normaliseSubstrates,
  substrateLines as buildSubLines, substrateTotals, subTotal, newSubLine,
  coatOf, coatedLines, lineCoat, hasMixedCoats, unitLabel, paintedArea, type Condition,
  type SubEntry, type SubLine, type FinishSpec,
} from '@/lib/substrates'
import SubstratePicker from '@/components/SubstratePicker'
import { applyTakeoffLines, applyTakeoffTotals, rowLabel, type TakeoffLine } from '@/lib/takeoffApply'
import { roomTotals, roomsTotal, roomQuantities, type Room } from '@/lib/roomCalc'
import { buildJobRates, serviceRates } from '@/lib/jobRates'
import ScopePanel from '@/components/ScopePanel'
import { Modal } from '@/components/ui/Modal'
import { buildScope, scopeStats, pruneLinks, scopeSummary, type ScopePhoto } from '@/lib/scopeModel'
import { shrinkToDataUrl } from '@/lib/image'
import { uploadMedia, signPhotos, type StoredPhoto } from '@/lib/photoStore'
import { kindOfFile, mediaProblem } from '@/lib/siteMedia'
import SiteMediaRail from '@/components/SiteMediaRail'
import DrivePickerButton from '@/components/DrivePickerButton'
import {
  TIN_SIZES, TIN_LABEL, tinLitres, perLitrePrice, litresNeeded, litreCost,
  suggestTins, tinTotals, litresSpare, tinsByPart, keepTinParts,
} from '@/lib/paintMaths'
import VisitInfoPanel from '@/components/VisitInfoPanel'
import { visitSummary, type VisitSummary } from '@/lib/visitSummary'
import { checkTakeoff, hasError, type Warning } from '@/lib/takeoffChecks'
import { applyFinishRows, finishScheduleText } from '@/lib/finishes'
import {
  buildQuoteHTML, defaultQuoteNo, surfacePrepFor,
} from '@/lib/quoteDoc'
import {
  splitQuote, presetParts, quotedKeys, newPart, partLines, scaleTo,
  assignKey, absorbUnassigned, looseKeys,
  autoLandsOn, stepLabour,
  type PartDef, type SplitBy,
} from '@/lib/quoteSplit'
import { useRateCard, cardHoursPerUnit, cardSummary } from '@/lib/rateCard'
import {
  newSection, combinePieces, coatRowsFor, piecePrice, unpricedSections,
  type QuoteSection, type QuotePiece,
} from '@/lib/quoteSections'
import QuoteSectionTabs from '@/components/QuoteSectionTabs'
import {
  settingsFor, setPartField, clearPart, pruneParts, anyOverrides, partDiffText,
  type PartSettingsMap, type SharedSettings,
} from '@/lib/partSettings'
import PartBlocks from '@/components/PartBlocks'
import { Plus, Trash2, Loader2, Sparkles, Save, ClipboardList, Settings2, FileText, HardDrive, Image as ImageIcon, Ruler, Hammer, RefreshCw, FileDown, Lock, ArrowUp, ArrowDown, Check, CopyPlus, ListChecks, Download, Users, Info, AlertTriangle, X, RotateCcw } from 'lucide-react'
import { CT, Card, TOOL_BTN } from '@/components/ui/Card'
// The label-above-a-control wrapper. There was a private copy of this here,
// identical bar the label being `block ... mb-1` rather than the wrapper's
// own flex gap, which renders the same.
import { FieldWrapper as Field } from '@/components/ui/Field'
import { TR } from '@/components/ui/Table'

type Row = Record<string, any>
const INP = 'w-full px-2.5 py-2 text-[13px] bg-white border border-black/20 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500'
const BTN_P = 'flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] bg-blue-600 hover:bg-blue-700 text-white rounded-lg'


/**
 * np = painters on this step. V16 defaults it to the crew size but lets each
 * step differ, so a two-painter job can still have one painter on touch-ups.
 *
 * `covers` is the load-bearing one for rates. The AI returns which substrates
 * each phase works on and this used to throw it away. Kept, it means an hour
 * tagged with a PHASE becomes an hour attributable to SURFACES, without anyone
 * ever picking a surface — which is the difference between blended job rates
 * for ever and real per-task rates once a few jobs have been logged.
 */
type Process = {
  id: string; name: string; hours: number; np: number
  covers?: string[]
  service?: string
  /**
   * The priced part this step's labour belongs to, when the split is in use.
   *
   * Masking the interior and masking the exterior paint nothing, so `covers`
   * cannot place them and their cost spreads across every part. Pinned, the
   * whole step belongs to one part. Blank means work it out from `covers`,
   * which is right for a step that does paint something.
   */
  part?: string
}
/** `part` names the priced group this belongs to. Blank means all of them. */
type Equip = { id: string; name: string; cost: number; part?: string }
type ExtraMat = { id: string; name: string; cost: number; part?: string }
type Painter = { id: string; name: string; role: string; rate: number }
const PAINTER_ROLES = ['Standard', 'Lead', 'Subcontractor', 'Custom']
type PaintRow = {
  id: string; product: string; litres: number
  qty: Record<number, number>; price: Record<number, number>
  /** Set by hand when the tins on this row are bought for one part only. */
  part?: string
}

/** No tins chosen yet — the shopping is the estimator's to do. */
const noTins = (): Record<number, number> =>
  Object.fromEntries(TIN_SIZES.map(t => [t, 0]))
// V16 phaseColors — one tint per workflow phase so the template reads as a sequence
const WF_COLORS = ['#e8f5e9', '#e3f2fd', '#fff8e1', '#fce4ec', '#f3e5f5', '#e0f7fa',
  '#fff3e0', '#e8eaf6', '#f1f8e9', '#fbe9e7', '#e0f2f1', '#e8f5e9']

// Markdown-ish rendering for the AI estimate, tables included
function renderEstimate(src: string): string {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const lines = esc(src).split('\n')
  const out: string[] = []
  let table: string[][] | null = null

  const flushTable = () => {
    if (!table || !table.length) { table = null; return }
    const [head, ...body] = table
    out.push('<table style="width:100%;border-collapse:collapse;font-size:12px;margin:6px 0">')
    out.push('<thead><tr>' + head.map(c => `<th style="text-align:left;padding:5px 7px;background:#fafaf8;border-bottom:1px solid rgba(0,0,0,.12);font-weight:600">${c}</th>`).join('') + '</tr></thead><tbody>')
    body.forEach(r => out.push('<tr>' + r.map(c => `<td style="padding:5px 7px;border-bottom:1px solid rgba(0,0,0,.06)">${c}</td>`).join('') + '</tr>'))
    out.push('</tbody></table>')
    table = null
  }

  for (const raw of lines) {
    const line = raw.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    if (/^\s*\|/.test(line)) {
      const cells = line.split('|').slice(1, -1).map(c => c.trim())
      if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue     // separator row
      ;(table ??= []).push(cells)
      continue
    }
    flushTable()
    const h = line.match(/^(#{1,4})\s+(.*)$/)
    if (h) { out.push(`<div style="font-weight:700;font-size:13px;margin:12px 0 4px">${h[2]}</div>`); continue }
    const li = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/)
    if (li) { out.push(`<div style="padding-left:14px;margin:2px 0">• ${li[1]}</div>`); continue }
    if (!line.trim()) { out.push('<div style="height:6px"></div>'); continue }
    out.push(`<div style="margin:2px 0">${line}</div>`)
  }
  flushTable()
  return out.join('')
}

export default function QuotingTool() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const { user } = useAuth()
  const { data: biz } = useBusinessSettings()
  const apiKey = biz?.ai_api_key?.trim() ?? ''
  const rates = biz?.rates ?? { standard: 65, lead: 75, sub: 70, overhead: 12, hpd: 8, charge_rate: 65 }

  const { data: rateCard } = useRateCard()
  const { data: jobs = [] } = useQuery({
    queryKey: ['np_jobs', user?.id],
    queryFn: async () => {
      const { data } = await selectAll('np_jobs', user!.id)
      return (data ?? []) as Row[]
    },
    enabled: !!user,
  })

  // Logged costs, so comparable jobs can show real cost and margin
  const { data: pastMaterials = [] } = useQuery({
    // Its own key: this fetches a few columns, and sharing the full
    // query's key meant whichever loaded last won the cache — rows then
    // arrive somewhere else missing fields it needs. staleTime is five
    // minutes, so that is served rather than refetched.
    queryKey: ['np_materials', 'history', user?.id],
    queryFn: async () => {
      const { data } = await supabase.from('np_materials').select('job_id, cost_ex_gst').eq('user_id', user!.id)
      return (data ?? []) as any[]
    },
    enabled: !!user,
  })
  const { data: pastLabour = [] } = useQuery({
    // Its own key: this fetches a few columns, and sharing the full
    // query's key meant whichever loaded last won the cache — rows then
    // arrive somewhere else missing fields it needs. staleTime is five
    // minutes, so that is served rather than refetched.
    queryKey: ['np_labour', 'history', user?.id],
    queryFn: async () => {
      const { data } = await supabase.from('np_labour').select('job_id, cost, hours, rate').eq('user_id', user!.id)
      return (data ?? []) as any[]
    },
    enabled: !!user,
  })
  // Approved variations add revenue with no quantity, which is why a job
  // carrying them is flagged rather than trusted. Without this query the flag
  // never fires on this page.
  const { data: pastVariations = [] } = useQuery({
    // Its own key: this fetches a few columns, and sharing the full
    // query's key meant whichever loaded last won the cache — rows then
    // arrive somewhere else missing fields it needs. staleTime is five
    // minutes, so that is served rather than refetched.
    queryKey: ['np_variations', 'history', user?.id],
    queryFn: async () => {
      const { data } = await supabase.from('np_variations')
        .select('job_id, amount_ex_gst, var_status').eq('user_id', user!.id)
      return (data ?? []) as any[]
    },
    enabled: !!user,
  })

  // Drafts live in np_settings, so no migration is needed
  const { data: drafts = [] } = useQuery({
    queryKey: ['np_quote_drafts', user?.id],
    queryFn: async () => {
      const { data } = await (supabase.from('np_settings') as any)
        .select('value').eq('user_id', user!.id).eq('key', 'quote_drafts').maybeSingle()
      return (data?.value ?? []) as Row[]
    },
    enabled: !!user,
  })
  const saveDrafts = useMutation({
    mutationFn: async (list: Row[]) => {
      const { error } = await (supabase.from('np_settings') as any).upsert({
        key: 'quote_drafts', user_id: user!.id, value: list, updated_at: new Date().toISOString(),
      })
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['np_quote_drafts'] }),
  })

  // 1. Job details
  const [client, setClient] = useState('')
  const [address, setAddress] = useState('')
  const [jobType, setJobType] = useState(JOB_TYPES[0])
  const [terms, setTerms] = useState(QUOTE_TERMS[0])
  /**
   * Cash job — no GST on this quote.
   *
   * Lives on the QUOTE, not looked up from the job, because the quote comes
   * first: there is no job yet to ask. It is the one thing about a cash job
   * that has to be known before the work is won.
   */
  const [noGst, setNoGst] = useState(false)

  // 1b. Documents & scope
  const [docs, setDocs] = useState<ExtractDoc[]>([])
  const [siteNotes, setSiteNotes] = useState('')
  const [extracting, setExtracting] = useState(false)
  const [extractRes, setExtractRes] = useState<QuantityExtraction | null>(null)
  // Proposed quantities awaiting review; null once applied or dismissed.
  const [review, setReview] = useState<ReviewRow[] | null>(null)
  const [applied, setApplied] = useState(0)
  // Indexing a 40 sheet set then measuring takes minutes; silence reads as a hang.
  const [extractStage, setExtractStage] = useState('')
  // Products and colours an architect specified. Kept beside the coating
  // settings rather than inside them: CoatSettings.colour is the magnitude of
  // colour change, which drives coat counts, not the colour itself.
  const [finishSpecs, setFinishSpecs] = useState<Record<string, FinishSpec>>({})
  // The scope panel. `rightTab` auto-switches to the estimate once, via a ref,
  // so it does not fight you flipping back to check the scope against it.
  const [rightTab, setRightTab] = useState<'scope' | 'estimate'>('scope')
  const autoSwitched = useRef(false)
  /** Whether overheadPct has been decided — by the settings or by a draft. */
  const overheadSet = useRef(false)
  const [scopePhotos, setScopePhotos] = useState<ScopePhoto[]>([])
  /** The visit this quote came from, to read beside the steps. */
  const [visit, setVisit] = useState<VisitSummary | null>(null)
  /** Kept so reopening the quote in a month still shows the visit. */
  const [visitId, setVisitId] = useState('')
  const [photoLinks, setPhotoLinks] = useState<Record<string, string[]>>({})
  const [docFileNote, setDocFileNote] = useState('')
  const driveRef = useRef<HTMLInputElement>(null)
  const [highlightKey, setHighlightKey] = useState('')
  const [scopeOpen, setScopeOpen] = useState(false)   // the phone sheet
  // Show every substrate, or only the groups this service touches. Narrowed
  // by default: a kitchen cabinet quote does not want 34 rows of roofing.
  const [allSubs, setAllSubs] = useState(false)
  /**
   * A quote often covers more than one trade — an interior repaint and an
   * exterior repaint and a driveway seal. The job type stays single, because
   * it is what the job is filed as; these are the other services in scope,
   * and the work programme has to cover all of them.
   */
  const [extraServices, setExtraServices] = useState<string[]>([])
  const [procNotes, setProcNotes] = useState('')
  /**
   * How labour is priced. 'process' is hours against named steps, which is
   * how the tool has always worked. 'quantity' is a rate per unit against the
   * measured substrates — faster on a job shaped like one you have done
   * before, and the only mode history rates can feed.
   */
  const [priceMode, setPriceMode] = useState<'process' | 'quantity'>('process')
  /** Substrate key -> dollars per unit, ex GST. Blank means use the default. */
  const [unitRates, setUnitRates] = useState<Record<string, number>>({})
  /** Scale the standard rates by what this kind of job actually took. */
  const imgRef = useRef<HTMLInputElement>(null)
  const pdfRef = useRef<HTMLInputElement>(null)

  // 1c. Rooms
  const [rooms, setRooms] = useState<Room[]>([])

  // 2. Substrates
  const [substrates, setSubstrates] = useState<Record<string, SubEntry>>(emptySubstrates)

  // 3. Condition
  const [prep, setPrep] = useState(PREP_OPTS[1])
  const [ceilingHeight, setCeilingHeight] = useState(HEIGHT_OPTS[0])
  const [access, setAccess] = useState(ACCESS_OPTS[0])

  // 4. Labour
  const [coats, setCoats] = useState('2')
  const [procUnit, setProcUnit] = useState<'hrs' | 'days'>('hrs')
  const [processes, setProcesses] = useState<Process[]>([])
  const [suggesting, setSuggesting] = useState(false)
  // Prep level per workflow item, keyed "<phaseId>-<itemId>" as V16 keys its selects.
  const [prepLevels, setPrepLevels] = useState<Record<string, string>>(() => defaultPrepLevels(JOB_TYPES[0]))
  const [wfOpen, setWfOpen] = useState(false)
  const [newBuildNote, setNewBuildNote] = useState(false)

  // 5. Consumables & extra materials
  const [consPrep, setConsPrep] = useState('medium')
  const [consTotal, setConsTotal] = useState(0)
  const [consNotes, setConsNotes] = useState('')
  const [consBusy, setConsBusy] = useState(false)
  const [extraMats, setExtraMats] = useState<ExtraMat[]>([])
  /**
   * Products allocated to one part by hand, product name -> part id.
   *
   * By default a product's cost follows the litres onto the surfaces that
   * asked for it. That is right for paint on a wall and wrong for a tin
   * bought for one part of the job, so this overrides it where you say so.
   */
  const [matPins, setMatPins] = useState<MatPins>({})

  // 6. Painters & logistics
  /**
   * The crew a build starts with.
   *
   * A function rather than a constant because each call needs its own ids,
   * and because restoring a build with no stored crew has to land on this
   * rather than on whatever crew was on screen a moment ago — on a quote
   * built in sections that would be the previous section's painters, costed
   * into this one without anybody choosing them.
   */
  const defaultPainters = (): Painter[] => ([
    { id: genId('p'), name: 'Painter 1', role: 'Standard', rate: rates.standard },
    { id: genId('p'), name: 'Painter 2', role: 'Standard', rate: rates.standard },
  ])
  const [painters, setPainters] = useState<Painter[]>(defaultPainters)
  const [travelKm, setTravelKm] = useState('')
  const [equip, setEquip] = useState<Equip[]>([])
  const [logisticsNotes, setLogisticsNotes] = useState('')

  // 7. Cost adjustments — V16 q-cost-adj / q-paint-adj / q-labour-adj.
  // These appear once an estimate exists and are what the quote is priced from.
  const [adjLab, setAdjLab] = useState(0)
  const [adjMat, setAdjMat] = useState(0)
  const [waste, setWaste] = useState(5)              // on materials
  const [contingency, setContingency] = useState(10) // on labour
  // Seeded from Settings → Overhead % once the settings load, below. It cannot
  // be the initial value because biz arrives async, and a restored draft must
  // win over the setting.
  const [overheadPct, setOverheadPct] = useState(0)  // on subtotal
  const [bufDays, setBufDays] = useState(0)
  const [bufHrs, setBufHrs] = useState(0)
  const [travelCost, setTravelCost] = useState(0)
  /** Off by default: a quote with no split prints its single line as before. */
  const [splitOn, setSplitOn] = useState(false)
  const [splitBy, setSplitBy] = useState<SplitBy>('group')
  const [splitParts, setSplitParts] = useState<PartDef[]>([])
  /** Spread a locked price across the groups, rather than leaving them short. */
  const [scaleSplit, setScaleSplit] = useState(false)
  /** Consumables set against a group by hand. Empty means apportion as before. */
  const [consByPart, setConsByPart] = useState<Record<string, number>>({})
  /**
   * What each priced part decided for itself: its condition, its crew, its
   * percentages. A part absent here is costed and described exactly as the
   * quote is, so a split whose parts genuinely share a condition stays one
   * field to change rather than one per part.
   */
  const [partSettings, setPartSettings] = useState<PartSettingsMap>({})
  /**
   * The workflow each priced part runs on.
   *
   * The interior is two coats over sound paint; the exterior is a scrape, a
   * prime and three coats off a scaffold. One programme with one set of prep
   * levels cannot describe both, so each part names its own — defaulting to
   * whatever its substrates say it is, which is right often enough that most
   * quotes never touch this.
   */
  const [partWorkflow, setPartWorkflow] = useState<Record<string, string>>({})

  // Settings → Overhead % was displayed on this page and passed to the AI, but
  // the field the price actually uses defaulted to 0, so the setting never
  // reached a quote. Seed it once the settings arrive, unless a draft has
  // already said what the overhead is.
  useEffect(() => {
    if (overheadSet.current || !biz) return
    overheadSet.current = true
    setOverheadPct(biz.rates?.overhead ?? 0)
  }, [biz])
  const [paintRows, setPaintRows] = useState<PaintRow[]>([])
  const [laHpd, setLaHpd] = useState(rates.hpd)
  const [laPrep, setLaPrep] = useState(0)
  const [laTop, setLaTop] = useState(0)
  const [laBufD, setLaBufD] = useState(0)
  const [laBufH, setLaBufH] = useState(0)
  const [laRates, setLaRates] = useState<number[]>([])

  // Output
  const [estimate, setEstimate] = useState('')
  const [genBusy, setGenBusy] = useState(false)
  const [genErr, setGenErr] = useState('')
  const [lockedPrice, setLockedPrice] = useState<number | ''>('')
  const [showRates, setShowRates] = useState(false)
  const [quoteId, setQuoteId] = useState<string | null>(null)
  const [quoteNo, setQuoteNo] = useState('')
  // Sections: empty means an ordinary single-build quote, which is what most
  // quotes are. Nothing about the builder changes until one is added.
  const [sections, setSections] = useState<QuoteSection[]>([])
  const [activeSec, setActiveSec] = useState('')

  // Reopen a saved quote
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('np_reopen_quote')
      if (!raw) return
      sessionStorage.removeItem('np_reopen_quote')
      const d = JSON.parse(raw)
      restoreState(d)
      restoreSections(d)
      setQuoteId(d._quoteId ?? null)
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Prefill from a site visit
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('np_prefill_quote')
      if (!raw) return
      sessionStorage.removeItem('np_prefill_quote')
      const p = JSON.parse(raw)
      if (p.client) setClient(p.client)
      if (p.address) setAddress(p.address)
      if (p.jobType && JOB_TYPES.includes(p.jobType)) {
        setJobType(p.jobType)
        setPrepLevels(defaultPrepLevels(p.jobType))
      }
      // The site visit's typed substrate lines come across whole
      if (p.substrateEntries) setSubstrates(normaliseSubstrates(p.substrateEntries))
      else if (p.substrates) setSubstrates(normaliseSubstrates(p.substrates))
      if (p.siteNotes) setSiteNotes(p.siteNotes)
      // Not inside the areas block below: a visit is photographed far more
      // often than its rooms are measured, and nesting this there meant a
      // visit with twenty photos and no areas handed the quote none of them.
      if (p.visitId) { setVisitId(p.visitId); loadVisitPhotos(p.visitId) }
      if (Array.isArray(p.areas) && p.areas.length) {
        // Only infer wall area when the visit did not tick substrates itself
        if (!p.substrateEntries && !p.substrates) {
          const walls = p.areas.reduce((s: number, a: any) => s + (a.sqm || 0), 0)
          if (walls > 0) setSubstrates(normaliseSubstrates({ walls: Math.round(walls) }))
        }
        if (!p.siteNotes) {
          setSiteNotes(p.areas.map((a: any) => `${a.area_name}: ${a.notes || ''}`)
            .filter((l: string) => l.trim().length > 2).join('\n'))
        }
        setRooms(p.areas.filter((a: any) => a.length || a.height).map((a: any) => ({
          id: genId('rm'), name: a.area_name ?? '',
          // Older payloads carried only the area, so derive the width from it.
          w: a.width ?? (a.length > 0 && a.sqm > 0 ? a.sqm / a.length : 0),
          l: a.length ?? 0, h: a.height ?? 2.4, doors: 0, wins: 0,
        })))
      }
    } catch {}
  }, [])

  const substrateLines = useMemo(
    () => buildSubLines(substrates, finishSpecs).join('\n'), [substrates, finishSpecs])

  // Warnings outlive the review table, which is cleared the moment quantities
  // are applied — the panel needs them for as long as the scope exists.
  const takeoffWarnings = useMemo(
    () => extractRes
      ? checkTakeoff(extractRes.quantities, { totalFloorArea: extractRes.totalFloorArea })
      : {},
    [extractRes])
  const scopeItems = useMemo(
    () => buildScope({ substrates, takeoff: extractRes, warnings: takeoffWarnings, finishSpecs, photoLinks }),
    [substrates, extractRes, takeoffWarnings, finishSpecs, photoLinks])
  const scopeStat = useMemo(() => scopeStats(scopeItems), [scopeItems])

  useEffect(() => {
    if (estimate && !autoSwitched.current) { autoSwitched.current = true; setRightTab('estimate') }
  }, [estimate])
  const totals = useMemo(() => substrateTotals(substrates), [substrates])
  /** A renovation: existing and new work on the same substrates. */
  const isMixed = !!serviceFor(jobType).mixed

  // With a split in place, a substrate measured afterwards joins the part it
  // belongs in. Without this, agreeing interior and exterior with the client
  // and then measuring the deck leaves the deck in no part — and its cost in
  // no total, which is the one way this loses money rather than looking
  // untidy. It only ever adds, so a surface moved by hand stays put.
  useEffect(() => {
    if (!splitOn) return
    setSplitParts(prev => {
      const next = absorbUnassigned(prev, quotedKeys(substrates), splitBy, jobType, extraServices)
      return next === prev ? prev : next
    })
  }, [splitOn, substrates, splitBy, jobType, extraServices])

  // V16 PROD_RATES baseline — a sanity figure next to the AI's hours
  const baselineHours = useMemo(
    () => Object.entries(totals).reduce((s, [key, q]) => s + q * (PROD_RATES[key] ?? 0), 0),
    [totals])

  /**
   * How the job is actually being applied, read off the substrates rather
   * than asked for separately. Listed commonest first, because a job that is
   * mostly sprayed with a few brushed trims is a sprayed job.
   */
  const methodSummary = useMemo(() => {
    const counts = new Map<string, number>()
    for (const sub of SUBSTRATES) {
      if ((totals[sub.key] ?? 0) <= 0) continue
      const app = coatOf(substrates, sub.key).app
      if (app) counts.set(app, (counts.get(app) ?? 0) + 1)
    }
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m)
    return ranked.join(', ') || 'Brush & Roll'
  }, [totals, substrates])

  const rateSum = painters.reduce((s, p) => s + (p.rate || 0), 0)
  // V16 calcProcessTotal: hours are elapsed crew time, so a step costs
  // hrs × the average painter rate × however many painters are on that step.
  const avgRate = painters.length ? rateSum / painters.length : rates.standard
  // One definition, shared with the split, so the step cost shown in the
  // programme and the labour the split distributes cannot disagree.
  const stepCost = (p: Process) => stepLabour(p, avgRate, painters.length)
  /** The surfaces in scope, for the process loader and the note beside it. */
  const scopeNow = useMemo(() => scopedKeys(substrates), [substrates])
  const unmeasured = useMemo(() => tickedUnmeasured(substrates), [substrates])

  const procHours = processes.reduce((s, p) => s + (p.hours || 0), 0)
  const procCost = processes.reduce((s, p) => s + stepCost(p), 0)

  /**
   * The rate per unit for a substrate: whatever has been typed, else the
   * production rate turned into money at the crew's average rate. Stage 4
   * will offer a third source — what this actually cost on past jobs.
   */
  /**
   * What your crew really does against the standard production rates on this
   * kind of job — actual hours over book hours, median across finished jobs.
   * It is the one history figure that applies to every substrate, because a
   * labour entry records hours against the job and not against a surface.
   */
  // Variations travel too: without them hasVariations is always false here,
  // which Rates.tsx does not suffer from because it passes them.
  const history = useMemo(
    () => serviceRates(buildJobRates({
      jobs, labour: pastLabour, materials: pastMaterials, variations: pastVariations,
    })),
    [jobs, pastLabour, pastMaterials, pastVariations])
  const serviceHistory = history.find(h => h.type === jobType)
  const calibration = serviceHistory?.calibration ?? null

  /**
   * Hours per unit at the crew's average rate, and nothing else.
   *
   * This used to multiply by `calibration` — the median of actual hours over
   * book hours across finished jobs. It moved the money while leaving the
   * hours and the day count on the book figure, so a quote read as 62.5 hrs at
   * $65 = $6,533, and est_days went onto the job understated by the same
   * factor. The ratio is still on the Rates page as information; it will come
   * back into pricing through a reviewed rate card, not as a hidden factor.
   */
  const defaultUnitRate = (key: string) => {
    // Your own figure where the accepted card has one it is confident in,
    // otherwise the standard rate. Never a fresh AI call, and never a hidden
    // multiplier — the card is a thing you read and agreed to.
    const mine = cardHoursPerUnit(rateCard?.current, key, jobType)
    const hoursPerUnit = mine?.hours ?? PROD_RATES[key] ?? 0
    return Math.round(hoursPerUnit * avgRate * 100) / 100
  }
  /** Which substrates are priced from the card rather than the book. */
  const cardKeys = useMemo(
    () => Object.keys(totals).filter(k => cardHoursPerUnit(rateCard?.current, k, jobType)),
    [totals, rateCard, jobType])
  const unitRateFor = (key: string) =>
    unitRates[key] != null ? unitRates[key] : defaultUnitRate(key)

  const qtyLines = useMemo(() => Object.entries(totals)
    .filter(([, q]) => q > 0)
    .map(([key, qty]) => {
      const sub = SUB_BY_KEY[key]
      const rate = unitRateFor(key)
      return {
        key, qty, label: sub?.label ?? key, unit: unitLabel(sub?.unit ?? 'sqm'),
        rate, cost: Math.round(qty * rate * 100) / 100,
        hours: qty * (PROD_RATES[key] ?? 0),
      }
    }), [totals, unitRates, avgRate])

  const qtyCost = qtyLines.reduce((s, l) => s + l.cost, 0)
  const qtyHours = qtyLines.reduce((s, l) => s + l.hours, 0)

  const byQty = priceMode === 'quantity'
  const totalHours = byQty ? qtyHours : procHours
  const labourCost = byQty ? qtyCost : procCost
  const days = rates.hpd > 0 ? totalHours / rates.hpd : 0
  const equipTotal = equip.reduce((s, e) => s + (e.cost || 0), 0)
  const extraMatTotal = extraMats.reduce((s, m) => s + (m.cost || 0), 0)

  // Materials priced from the paint product library against substrate
  // quantities. The engine is lib/quoteMaterials, so it can be run and
  // tested without a page; this only decides when to run it again.
  const materials = useMemo(
    () => quoteMaterials({
      substrates, finishSpecs, lib: biz?.paint_products ?? [], extraMatTotal,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [totals, substrates, biz, extraMatTotal, finishSpecs])

  /**
   * What each surface carries, for the split. Both come straight out of the
   * work already done above rather than a second pass: the quantity lines
   * carry a cost per key, and the materials memo walks the substrates anyway.
   */
  const labourByKey = useMemo(
    () => Object.fromEntries(qtyLines.map(l => [l.key, l.cost])),
    [qtyLines])
  const bookWeight = useMemo(
    () => Object.fromEntries(Object.entries(totals)
      .map(([k, q]) => [k, (Number(q) || 0) * (PROD_RATES[k] ?? 0)])),
    [totals])

  /**
   * What the quote counts as consumables.
   *
   * A figure typed against one part is that part's own, and the parts that
   * said nothing share whatever of the quote's own total is left — the same
   * rule hire and extra materials follow, so pinning one part's masking no
   * longer takes every other part's consumables off the quote. Where the
   * per-part figures come to more than the typed total, their sum is the
   * figure: they are the more specific statement.
   */
  // Counted over the LIVE parts, like the sum below it. A part deleted leaves
  // its figure behind, and reading the raw keys would call the quote
  // individually-costed on behalf of a part nobody can see.
  const consIndividual = splitParts.length
    ? splitParts.some(d => consByPart[d.id] != null)
    : Object.keys(consByPart).length > 0
  const consOwn = Math.round(splitParts
    .reduce((t, d) => t + (consByPart[d.id] ?? 0), 0) * 100) / 100
  const consEffective = consIndividual ? Math.max(consTotal, consOwn) : consTotal

  /** Rows tagged with a group, totalled per group. Untagged rows stay shared. */
  const sumByPart = (rows: Array<{ cost: number; part?: string }>) => {
    const out: Record<string, number> = {}
    for (const r of rows) {
      if (!r.part) continue
      out[r.part] = (out[r.part] ?? 0) + (Number(r.cost) || 0)
    }
    return out
  }
  const equipByPart = useMemo(() => sumByPart(equip), [equip])
  /**
   * The tins bought for one part, totalled per part.
   *
   * Priced from the same rowTins the Adjuster shows, so the figure the quote
   * charges a part and the figure on the row cannot disagree.
   */
  const paintByPart = useMemo(
    () => tinsByPart(paintRows, splitParts.length ? splitParts.map(p => p.id) : undefined),
    [paintRows, splitParts])
  const extraMatByPart = useMemo(() => sumByPart(extraMats), [extraMats])

  const subtotal = labourCost + materials.total + consEffective + equipTotal
  const gst = exToGST(subtotal)

  // ── V16 calcPaintTotal / calcLabourAdj / calcCostAdj ────────
  const rowTins = (r: PaintRow) => tinTotals(r.qty, r.price)
  const paintTotal = paintRows.reduce((s, r) => s + rowTins(r).cost, 0)
  /** How much of the tin money is on a named part rather than shared. */
  const paintAssigned = paintRows.reduce(
    (s, r) => s + (r.part ? rowTins(r).cost : 0), 0)

  const laTotalDays = laPrep + laTop + laBufD
  const laTotalHrs = laTotalDays * laHpd + laBufH
  // V16 sums the painter rates outright here (not the average it uses per step)
  const laRateSum = laRates.length ? laRates.reduce((s, r) => s + (r || 0), 0) : rateSum
  const laCost = laTotalHrs * laRateSum

  // V16 pushes each calculator's result into the cost-adjustment fields.
  // Only when non-zero, so opening a calculator never wipes a figure that the
  // process rows or the materials breakdown already supplied.
  useEffect(() => { if (paintTotal > 0) setAdjMat(paintTotal) }, [paintTotal])
  useEffect(() => { if (laTotalHrs > 0) setAdjLab(laCost) }, [laCost, laTotalHrs])

  const labAdj = adjLab * (1 + contingency / 100)
  const matAdj = (adjMat + consEffective) * (1 + waste / 100)
  const adjSub = labAdj + matAdj
  /**
   * Equipment hire is in the subtotal but was missing from the adjusted total,
   * so the moment an estimate was generated a scaffold hire stopped being
   * charged — $800 of hire simply left the price. It carries overhead like any
   * other direct cost, and not waste, because you do not waste a scaffold.
   */
  const adjTotalEx = (adjSub + equipTotal) * (1 + overheadPct / 100) + travelCost
  const adjGst = exToGST(adjTotalEx)
  /** The quote priced from its shared percentages, before any part disagrees. */
  const baseQuotePrice = typeof lockedPrice === 'number' && lockedPrice > 0 ? lockedPrice
    : estimate ? adjTotalEx : subtotal

  /**
   * The pricing each part decided for itself, for the split.
   *
   * Only the fields that reach the arithmetic. A part that set a prep level
   * and nothing else must not appear here, or it would read as a part with
   * opinions about overhead and stop the quote summing the ordinary way.
   */
  const pricingByPart = useMemo(() => {
    const out: Record<string, { waste?: number; contingency?: number; overheadPct?: number; travelCost?: number }> = {}
    // A part's settings outlive the part. Deleting one, or switching the split
    // from groups to services, leaves its entry behind — and an entry here is
    // what makes the quote price from its parts rather than from the shared
    // percentages, so a stale one would flip that on behalf of a part nobody
    // can see. Same rule as a paint row's part and a material pin.
    const live = new Set(splitParts.map(x => x.id))
    for (const [id, v] of Object.entries(partSettings)) {
      if (splitParts.length && !live.has(id)) continue
      const mine: any = {}
      for (const f of ['waste', 'contingency', 'overheadPct', 'travelCost'] as const) {
        if (typeof v?.[f] === 'number') mine[f] = v[f]
      }
      if (Object.keys(mine).length) out[id] = mine
    }
    return out
  }, [partSettings, splitParts])

  /** Crew size each part decided for itself, for the steps that land in it. */
  const npByPart = useMemo(() => Object.fromEntries(
    Object.entries(partSettings)
      .filter(([, v]) => typeof v?.painters === 'number' && (v.painters as number) > 0)
      .map(([id, v]) => [id, v.painters as number]),
  ), [partSettings])

  /**
   * How the materials money reaches the parts: by surface, or by hand.
   *
   * With nothing pinned this is the surface attribution the quote always
   * used, to the cent, so turning none of this on changes no price.
   */
  const matAlloc = useMemo(
    () => allocateMaterials(materials.rows, materials.litresFor, matPins,
      splitParts.length ? splitParts.map(p => p.id) : undefined),
    [materials.rows, materials.litresFor, matPins, splitParts])

  /**
   * Each group costed from its own substrates, using the quote's own
   * percentages on its own base. The groups sum to what the quote charges
   * undivided, so turning the split on never changes the price.
   */
  const split = useMemo(() => splitQuote({
    substrates, by: splitBy, jobType, extraServices,
    defs: splitParts,
    npByPart,
    labourByKey: byQty ? labourByKey : undefined,
    materialsByKey: matAlloc.byKey,
    materialsByPart: matAlloc.byPart,
    processes, avgRate, weight: bookWeight, defaultNp: painters.length,
    pricing: {
      labourCost, materialsTotal: materials.total,
      adjLab, adjMat, contingency, waste, overheadPct,
      consTotal: consEffective, consByPart,
      adjMatByPart: paintByPart,
      byPart: pricingByPart,
      extraMatTotal, extraMatByPart,
      equipTotal, equipByPart, travelCost,
      // The quote prices from the adjusted total once an estimate exists.
      adjusted: !!estimate,
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [substrates, splitBy, jobType, extraServices, splitParts, byQty, labourByKey,
       matAlloc, materials.total, processes, avgRate, bookWeight, labourCost, painters.length,
       adjLab, adjMat, contingency, waste, overheadPct, consEffective, consByPart, paintByPart,
       extraMatTotal, extraMatByPart, equipTotal, equipByPart,
       travelCost, estimate, pricingByPart, npByPart])

  /**
   * What each part's materials actually are, not just what they cost.
   *
   * Keyed off shownParts so a part renamed or re-stocked while the estimator
   * drags substrates between parts keeps up, and off the same litres map the
   * per-part price is built from, so the lists and the figures cannot disagree.
   */
  const partPaint = useMemo(
    () => partMaterials(materials.rows, materials.litresFor,
      split.parts.map(p => ({ id: p.id, keys: p.keys })), matPins),
    [materials.rows, materials.litresFor, split.parts, matPins])

  /** A locked price is for the whole job; the groups will not land on it. */
  const splitting = splitOn && split.parts.length > 1
  const lockedGap = typeof lockedPrice === 'number' && lockedPrice > 0 && splitting
    ? Math.round((lockedPrice - split.total) * 100) / 100
    : 0
  const shownParts = scaleSplit && lockedGap !== 0
    ? scaleTo(split.parts, lockedPrice as number)
    : split.parts

  /**
   * What the quote is actually priced at.
   *
   * Normally the quote's own adjusted total, with the parts adding up to it.
   * Once a part carries its own percentages that cannot hold — an exterior
   * with more overhead costs more — so the headline follows the parts rather
   * than the parts being bent back to a headline computed from percentages
   * one of them has disowned. A locked price still wins over both.
   */
  const partPriced = splitting
    && (Object.keys(pricingByPart).length > 0
      // Naming a part's tins is a pricing decision like naming its waste: the
      // parts no longer add up to a headline computed as though the paint were
      // shared, so the headline follows them instead of bending them back.
      || Object.keys(paintByPart).length > 0)
  /**
   * The ex-GST total the quote actually charges, for the totals panel.
   *
   * adjTotalEx applies the shared percentages to the whole job. Once a part
   * has disowned one of them that figure is no longer what anybody is paying,
   * and showing it beside a split that says otherwise is the kind of
   * disagreement you only find out about in front of the client.
   */
  const headlineEx = partPriced ? split.total : adjTotalEx
  const headlineGst = noGst ? 0 : exToGST(headlineEx)
  const quotePrice = typeof lockedPrice === 'number' && lockedPrice > 0
    ? (lockedPrice as number)
    : partPriced ? split.total : baseQuotePrice

  // ── What each part decided for itself ───────────────────
  //
  // Read through settingsFor rather than from the state directly, so a part
  // that has answered nothing is indistinguishable from the quote at every
  // point that uses these — the override only exists where somebody made it.
  const sharedSettings: SharedSettings = {
    prep, ceilingHeight, access,
    painters: painters.length, logisticsNotes,
    waste, contingency, overheadPct, travelCost,
  }
  const partSet = (partId: string) => settingsFor(partSettings, partId, sharedSettings)
  const setPart = (partId: string, field: keyof SharedSettings, value: unknown) =>
    setPartSettings(m => setPartField(m, partId, field as any, value))
  const resetPart = (partId: string) => setPartSettings(m => clearPart(m, partId))

  /**
   * The plans, in the rail beside the steps.
   *
   * A plan is read while the labour is planned as much as a photograph is, and
   * it is already here as a picked File. Object URLs rather than data URLs: a
   * set of plans as base64 is tens of megabytes of string held for as long as
   * the quote is open, and the URLs are released when the list changes.
   */
  const docItems = useMemo(
    () => docs.map((d, i) => ({
      id: `doc-${i}-${d.file.name}`,
      data: URL.createObjectURL(d.file),
      label: d.file.name,
      kind: kindOfFile(d.file),
      mime: d.file.type,
    })),
    [docs])

  useEffect(() => () => { docItems.forEach(d => URL.revokeObjectURL(d.data)) }, [docItems])

  /** Everything worth looking at while the job is planned, in one rail. */
  const railItems = useMemo(() => [...scopePhotos, ...docItems], [scopePhotos, docItems])

  /**
   * Parts come and go as the split is regrouped, so settings keyed to an id
   * nothing references would sit in the saved state unseen. Pruned on the way
   * out rather than in an effect, which would fight the user's own edits.
   */
  const livePartSettings = useMemo(
    () => pruneParts(partSettings, split.parts.map(p => p.id)),
    [partSettings, split.parts])

  /** Same reason: a workflow chosen for a part that no longer exists. */
  const livePartWorkflow = useMemo(() => {
    const live = new Set(split.parts.map(p => p.id))
    return Object.fromEntries(Object.entries(partWorkflow).filter(([id]) => live.has(id)))
  }, [partWorkflow, split.parts])

  /**
   * The workflow a part runs, defaulted from the surfaces it holds.
   *
   * Read through here rather than from state, so a part nobody has chosen for
   * still has an answer — and a part regrouped from interior to exterior work
   * follows its substrates instead of keeping a programme for work it no
   * longer contains.
   */
  const workflowOf = (part: { id: string; keys: string[] }): string =>
    partWorkflow[part.id]
    ?? workflowForPart(
      part.keys.map(k => SUB_BY_KEY[k]?.group ?? ''),
      jobType, !!serviceFor(jobType).newBuild)

  /** Blocks for the steps below: the parts as priced, or nothing when undivided. */
  const settingParts = splitting ? shownParts.map(p => ({ id: p.id, label: p.label })) : []
  /** Every way a part differs, for the estimate prompt and the review panel. */
  const partDiffs = settingParts
    .map(p => partDiffText(partSettings, p.id, p.label, sharedSettings))
    .filter(Boolean)
  /**
   * The site notes the model is given, with the parts' own conditions behind
   * them. Without this the prompt still carries one prep and one access for
   * the whole site, and the estimate prices the exterior off ladders because
   * that is what the quote-level answer says.
   */
  /**
   * The process rows arranged under the part each one is charged to.
   *
   * The rows always knew where they landed — pinned by hand, or worked out
   * from the surfaces they cover — but they were listed flat with a dropdown,
   * so you could not read the interior's programme without picking the
   * exterior's rows out of the same list. The original index travels with
   * each row, because the up/down buttons reorder the real array.
   */
  /**
   * Rows that already name a part, arranged under it.
   *
   * Extra materials and equipment hire each carried a part dropdown, so the
   * data was there; it was the reading of it that was hard, because a dozen
   * rows in one list with a dropdown each does not tell you what the exterior
   * is actually carrying. A row on no part is shared across them, which is
   * what the dropdown's "All parts" has always meant.
   */
  const groupByPart = <T extends { part?: string }>(rows: T[]) => {
    if (!splitting) return [{ key: 'all', label: '', rows }]
    const live = shownParts.map(x => ({ id: x.id, label: x.label }))
    const out = live.map(x => ({ key: x.id, label: x.label, rows: rows.filter(r => r.part === x.id) }))
    const loose = rows.filter(r => !r.part || !live.some(x => x.id === r.part))
    if (loose.length) out.push({ key: 'shared', label: 'Shared across the parts', rows: loose })
    return out.filter(g => g.rows.length)
  }

  /**
   * Hire and extra materials as one list, so a part card can pin either.
   *
   * Both already carried a part dropdown down in section 6, which is the
   * wrong place to be standing when you are looking at what a part costs:
   * the scaffold belongs to the exterior, and that is a decision you make
   * while reading the exterior's price, not while typing the hire in.
   */
  type PinRow = { id: string; name: string; cost: number; part?: string; kind: 'equip' | 'mat' }
  const pinnable: PinRow[] = useMemo(() => [
    ...equip.map(e => ({ ...e, kind: 'equip' as const })),
    ...extraMats.map(m => ({ ...m, kind: 'mat' as const })),
  ].filter(r => (r.name ?? '').trim() || (r.cost || 0) > 0), [equip, extraMats])

  const pinLabel = (r: PinRow) =>
    (r.name ?? '').trim() || (r.kind === 'equip' ? 'Unnamed hire' : 'Unnamed material')

  /** Move one row onto a part, or back to being shared across them. */
  const setRowPart = (r: PinRow, part?: string) => {
    const edit = <T extends { id: string; part?: string }>(x: T[]) =>
      x.map(y => (y.id === r.id ? { ...y, part } : y))
    if (r.kind === 'equip') setEquip(edit); else setExtraMats(edit)
  }

  /**
   * Where an unpinned step lands, named for the dropdown on its own row.
   *
   * Most steps need no decision — a step that only touches interior surfaces
   * is the interior's. Saying which, rather than a bare "Auto", is what makes
   * leaving it alone a choice instead of a shrug.
   */
  const autoLandLabel = (step: Process): string => {
    if (!splitting) return 'Auto'
    const hit = autoLandsOn(step as any, shownParts as any, Object.keys(totals))
    return hit.spread || !hit.part ? 'Auto — spread' : `Auto — ${hit.part.label}`
  }

  const processGroups = useMemo(() => {
    const rows = processes.map((p, i) => ({ p, i }))
    if (!splitting) return [{ key: 'all', label: '', rows }]
    const live = shownParts.map(x => ({ id: x.id, label: x.label }))
    const where = ({ p }: { p: Process }) => {
      const pinned = live.find(x => x.id === p.part)
      if (pinned) return pinned.id
      const hit = autoLandsOn(p as any, shownParts as any, Object.keys(totals))
      return hit.spread || !hit.part ? '' : hit.part.id
    }
    const out = live.map(x => ({
      key: x.id, label: x.label, rows: rows.filter(r => where(r) === x.id),
    }))
    const loose = rows.filter(r => !where(r))
    // Spread across parts, so charged across them. Named rather than hidden:
    // a step in this group is in every part's price a little.
    if (loose.length) out.push({ key: 'spread', label: 'Spread across the parts', rows: loose })
    return out.filter(g => g.rows.length)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [processes, splitting, shownParts, totals])

  const aiSiteNotes = partDiffs.length
    ? [siteNotes, 'PRICED PARTS, WHERE THEY DIFFER:', ...partDiffs].filter(Boolean).join('\n')
    : siteNotes

  /**
   * Files chosen for the takeoff, from wherever.
   *
   * The Images and PDF buttons filter by type at the picker, but the Drive
   * button cannot: on Android, an input with `accept="image/*"` opens the
   * photo picker, which has no Drive in it. Only an unfiltered input opens
   * the document picker where Drive, Dropbox and the rest appear as
   * providers — and an unfiltered picker can hand back a .docx. So the type
   * check lives here instead, where it covers every route in.
   */
  function addDocFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (!picked.length) return
    const usable = picked.filter(f =>
      f.type.startsWith('image/') || f.type === 'application/pdf')
    const dropped = picked.filter(f => !usable.includes(f))
    setDocFileNote(dropped.length
      ? `${dropped.map(f => f.name).join(', ')} — only photos and PDFs can be read.`
      : '')
    if (usable.length) setDocs(d => [...d, ...usable.map(f => ({ file: f, measurements: '' }))])
  }

  /**
   * A proposed quantity, waiting to be checked. The extractor used to write
   * straight into the form, so a misread scale reached the quote with nothing
   * in between.
   */
  // One row per line of work, not per substrate: a renovation returns the
  // same key twice, six existing and three new, and they are reviewed and
  // ticked separately because they are separately wrong.
  type ReviewRow = {
    id: string
    key: string; label: string; unit: string
    type: string; cond: Condition
    proposed: number; value: number; current: number
    take: boolean; basis: string; confidence: string
    sheets: string[]; warnings: Warning[]
  }

  /** Tick a substrate on and set its quantity, keeping any typed lines intact. */
  function applyQuantities(next: Record<string, number>) {
    setSubstrates(prev => applyTakeoffTotals(prev, next))
  }

  /** The same, for a takeoff split by type and by existing / new. */
  function applyTakeoffRows(rows: TakeoffLine[]) {
    setSubstrates(prev => applyTakeoffLines(prev, rows))
  }

  /** Change one line of one substrate, leaving the coating and the rest alone. */
  function patchSubLine(key: string, lineId: string, patch: Partial<SubLine>) {
    setSubstrates(prev => {
      const entry = prev[key]
      if (!entry) return prev
      return { ...prev, [key]: { ...entry, lines: entry.lines.map(l => l.id === lineId ? { ...l, ...patch } : l) } }
    })
  }

  function deleteSubLine(key: string, lineId: string) {
    setSubstrates(prev => {
      const entry = prev[key]
      if (!entry) return prev
      const lines = entry.lines.filter(l => l.id !== lineId)
      // A substrate always keeps one line; emptying the last one unticks it.
      return lines.length
        ? { ...prev, [key]: { ...entry, lines } }
        : { ...prev, [key]: { ...entry, inc: false, lines: [newSubLine()] } }
    })
  }

  /** `inc` lives on the entry, so excluding is per substrate, not per line. */
  function excludeSubstrate(key: string) {
    setSubstrates(prev => (prev[key] ? { ...prev, [key]: { ...prev[key], inc: false } } : prev))
  }

  /** Scroll the substrate list to a row and flash it. */
  function revealSubstrate(key: string) {
    setScopeOpen(false)
    setHighlightKey(key)
    setTimeout(() => {
      document.getElementById(`subrow-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 0)
    setTimeout(() => setHighlightKey(''), 1600)
  }

  function togglePhotoLink(itemId: string, photoId: string) {
    setPhotoLinks(prev => {
      const have = prev[itemId] ?? []
      const next = have.includes(photoId) ? have.filter(x => x !== photoId) : [...have, photoId]
      return { ...prev, [itemId]: next }
    })
  }

  /**
   * Photos from the site visit this quote came from. Fetched by id rather
   * than carried through sessionStorage, which has neither the room nor a
   * failure mode better than losing the whole prefill in silence.
   */
  async function loadVisitPhotos(visitId: string, withPhotos = true) {
    try {
      const { data } = await (supabase.from('np_site_visits') as any)
        .select('photos, notes, date').eq('id', visitId).maybeSingle()
      // The record as well as the images. The rooms, their condition and what
      // was dictated about each are the half of the visit that reached the
      // quote only as one flattened paragraph.
      if (data) setVisit(visitSummary(data))
      const stored: StoredPhoto[] = data?.photos ?? []
      if (!stored.length || !withPhotos) return
      const urls = await signPhotos(stored)
      setScopePhotos(stored
        .filter(ph => urls[ph.id])
        .map(ph => ({
          ...ph, data: urls[ph.id], source: 'visit' as const,
        })))
    } catch { /* a quote without its photos still works */ }
  }

  /** Re-sign the stored paths so the photos render again. */
  async function restorePhotos(saved: any[]) {
    if (!saved.length) { setScopePhotos([]); return }
    const urls = await signPhotos(saved)
    // Named one by one rather than spread, so what a saved quote carries and
    // what comes back are the same list and can be checked against each other.
    setScopePhotos(saved
      .filter(ph => urls[ph.id] || ph.data)
      .map(ph => ({
        id: ph.id, path: ph.path, data: urls[ph.id] ?? ph.data,
        tag: ph.tag, label: ph.label, source: ph.source ?? 'upload',
        kind: ph.kind, mime: ph.mime,
        voice: ph.voice, prep: ph.prep, access: ph.access, painting: ph.painting,
      })))
  }

  /**
   * Photos and video from the site. A video is not shrunk — there is no cheap
   * way to re-encode one in a browser — so it is previewed from a local blob
   * URL and uploaded as it came, and refused up front when it is too big to
   * store rather than after the upload has been waited out.
   */
  async function addScopePhotos(files: FileList | null) {
    for (const file of Array.from(files ?? [])) {
      const id = genId('ph')
      const kind = kindOfFile(file)
      try {
        const problem = mediaProblem(file)
        if (problem) { alert(problem); continue }

        // Shown from a local preview straight away, then uploaded so it
        // survives a reload.
        const data = kind === 'photo' ? await shrinkToDataUrl(file) : URL.createObjectURL(file)
        setScopePhotos(prev => [...prev, { id, data, label: file.name, source: 'upload', kind }])
        if (user?.id) {
          const up = await uploadMedia(file, user.id, quoteId || 'quote', id)
          setScopePhotos(prev => prev.map(ph =>
            ph.id === id ? { ...ph, path: up.path, kind: up.kind, mime: up.mime } : ph))
        }
      } catch (e: any) { alert(e?.message ?? `Could not read ${file.name}.`) }
    }
  }

  async function runExtract() {
    if (!apiKey) { setGenErr('No API key set. Add your Anthropic API key in Settings.'); return }
    setExtracting(true); setGenErr(''); setApplied(0); setReview(null)
    try {
      const res = await extractQuantities(apiKey, docs, siteNotes, setExtractStage)
      setExtractRes(res)
      const warnings = checkTakeoff(res.quantities, { totalFloorArea: res.totalFloorArea })
      setReview(res.quantities.map((q, i) => {
        const sub = SUB_BY_KEY[q.key]
        const ws = warnings[q.key] ?? []
        const cond = (q.condition ?? '') as Condition
        return {
          // The key is no longer unique — a renovation returns it twice —
          // so the row needs an identity of its own or editing one row
          // edits both.
          id: `${q.key}|${(q.type ?? '').toLowerCase()}|${cond}|${i}`,
          key: q.key,
          label: rowLabel(sub?.label ?? q.key, q.type, cond),
          unit: unitLabel(sub?.unit ?? 'sqm'),
          type: q.type ?? '',
          cond,
          proposed: q.qty,
          value: q.qty,
          current: subTotal(substrates[q.key]),
          // Anything the checks call an error has to be opted into, not out of.
          take: !hasError(ws),
          basis: q.basis,
          confidence: q.confidence,
          sheets: q.sheets,
          warnings: ws,
        }
      }))
    } catch (e: any) { setGenErr(e?.message ?? 'Extraction failed') }
    finally { setExtracting(false); setExtractStage('') }
  }

  /**
   * Fold the finishes schedule into the coating settings and remember the
   * named products. Separate from the quantities, since one may be wanted
   * without the other.
   */
  function applyFinishes() {
    if (!extractRes?.finishes.length) return
    const { coats, specs, unmatched } = applyFinishRows(extractRes.finishes)
    setSubstrates(prev => {
      const out = { ...prev }
      Object.entries(coats).forEach(([key, patch]) => {
        if (!(key in out)) return
        out[key] = { ...out[key], coat: { ...coatOf(prev, key), ...patch } }
      })
      return out
    })
    setFinishSpecs(prev => ({ ...prev, ...specs }))
    const n = Object.keys(coats).length
    alert(unmatched.length
      ? `${n} coating setting${n === 1 ? '' : 's'} applied. ${unmatched.length} schedule `
        + `row${unmatched.length === 1 ? '' : 's'} could not be matched to a substrate: `
        + unmatched.map(f => f.area).filter(Boolean).join(', ')
      : `${n} coating setting${n === 1 ? '' : 's'} applied from the finishes schedule.`)
  }

  /** Write the ticked rows into the substrates, then clear the review. */
  function applyReview() {
    if (!review) return
    const rows = review
      .filter(r => r.take && r.value > 0)
      .map(r => ({ key: r.key, qty: r.value, type: r.type, cond: r.cond }))
    applyTakeoffRows(rows)
    setReview(null)
    setApplied(rows.length)
  }

  const setRow = (id: string, patch: Partial<ReviewRow>) =>
    setReview(rs => rs?.map(r => (r.id === id ? { ...r, ...patch } : r)) ?? null)

  function applyRooms() {
    applyQuantities(roomQuantities(rooms))
  }

  const newStep = (name: string): Process => ({ id: genId('pr'), name, hours: 0, np: painters.length })

  /**
   * One workflow's prep levels and phases. Scoped, so the same prep item can
   * be Heavy outside and None inside without the two sharing a stored answer.
   */
  const wfBody = (wf: string, scope: string) => {
    const tpl = JOB_WORKFLOWS[wf]
    if (!tpl) return null
    return (
      <>
        {tpl.phases.filter(p => p.isPrep).map(ph => (
          <div key={ph.id} className="mb-2">
            <div className="flex items-center gap-1.5 mb-1.5">
              <span className="text-[10px] font-bold uppercase text-[#b45309] bg-[#fef3c7] rounded px-1.5 py-0.5">1. {ph.name}</span>
              <span className="text-[10px] text-[#666]">— set level per item</span>
            </div>
            <div className="flex flex-col gap-1">
              {ph.items?.map(item => (
                <div key={item.id} className="flex items-center gap-2 px-1.5 py-1 bg-[#fffbeb] rounded">
                  <select
                    value={prepLevels[prepKey(ph.id, item.id, scope)] ?? item.def}
                    onChange={e => setPrepLevels(l => ({ ...l, [prepKey(ph.id, item.id, scope)]: e.target.value }))}
                    className="text-[11px] px-1.5 py-0.5 border border-[#fbbf24] rounded bg-white min-w-[80px] focus:outline-none">
                    {PREP_LEVELS.map(l => <option key={l}>{l}</option>)}
                  </select>
                  <span className="text-xs">{item.label}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
        <div className="flex flex-col gap-0.5">
          {tpl.phases.filter(p => !p.isPrep).map((ph, i) => (
            <div key={ph.id} className="flex items-center gap-1.5 px-2 py-1 rounded"
              style={{ background: WF_COLORS[i % WF_COLORS.length] }}>
              <span className="text-[11px] font-bold text-[#666] min-w-[18px]">{i + 2}.</span>
              <span className="text-xs">{ph.name}</span>
            </div>
          ))}
        </div>
      </>
    )
  }

  /**
   * V16 loadWorkflowSteps() — replaces the step list from the template, keeping
   * only the phases this quote's surfaces call for.
   *
   * Before measuring anything the whole programme loads, unfiltered: an empty
   * scope means "nothing has been measured yet", not "nothing is in the job",
   * and a button that produced two rows out of fourteen would read as broken.
   */
  function loadWorkflow() {
    const scope = scopedKeys(substrates)
    /** A part's own surfaces, so its programme is filtered by its own scope. */
    const keepFor = (keys: string[] | undefined) => {
      if (!scope.size) return undefined
      const mine = keys ? new Set(keys.filter(k => scope.has(k))) : scope
      return (id: string) => phaseInScope(id, mine.size ? mine : scope)
    }
    // Split: each part's own programme, pinned to it, in part order. The
    // alternative — one programme and the estimator pinning thirty rows by
    // hand — is the work this is supposed to remove.
    if (splitting) {
      const steps = shownParts.flatMap(pt => {
        const wf = workflowOf(pt)
        return workflowStepNames(wf, prepLevels, partScope(pt.id), keepFor(pt.keys))
          .map(n => ({ ...newStep(n), part: pt.id }))
      })
      if (steps.length) { setProcesses(steps); return }
    }
    const keep = keepFor(undefined)
    const names = workflowStepNames(jobType, prepLevels, '', keep)
    setProcesses((names.length
      ? names
      : workflowStepNames(JOB_TYPES[0], prepLevels, '', keep)).map(newStep))
  }

  /** Point a part at a different workflow, seeding that workflow's own levels. */
  function setPartWf(partId: string, wf: string) {
    setPartWorkflow(m => ({ ...m, [partId]: wf }))
    // Seeded, not merged over: the levels belong to the workflow, and the old
    // workflow's keys describe prep items the new one may not have.
    setPrepLevels(l => {
      const scope = partScope(partId)
      const kept = Object.fromEntries(Object.entries(l).filter(([k]) => !k.startsWith(scope)))
      return { ...kept, ...defaultPrepLevels(wf, scope) }
    })
  }

  /** V16 onchange on the job type select: re-seed the prep levels and, for a new
   *  build, switch to spray. V16 also forced a 1-coat Acrylic undercoat on each
   *  substrate; this app has no per-substrate undercoat field, so that part of
   *  the preset lives in the workflow's own "Spray undercoat" phase instead. */
  function changeJobType(next: string) {
    setJobType(next)
    setPrepLevels(defaultPrepLevels(next))
    // applyNewBuildCoats already sprays each interior substrate; the global
    // setMethod('spray') beside it was the redundant half of the same thing.
    //
    // A renovation is deliberately excluded. Priming every substrate is right
    // for a new build and wrong for a house where most of the work is going
    // over sound paint — on a renovation the primer belongs to the lines
    // marked new, and putting it on the substrate would buy it for all of
    // them.
    if (serviceFor(next).newBuild) applyNewBuildCoats(next)
  }

  /** V16 autoApplyNewBuildSettings(): a new build gets 1 coat of Acrylic
   *  undercoat sprayed onto every substrate, and interior work is sprayed
   *  rather than rolled. Oil-finish substrates (decking) are left alone. */
  function applyNewBuildCoats(type: string) {
    // Was `/interior/i.test(type)` over the job-type string, which read seven
    // of the thirteen services as neither interior nor exterior.
    const svc = serviceFor(type)
    const isInt = svc.interior
    const isExt = svc.exterior
    setSubstrates(prev => {
      const next = { ...prev }
      SUBSTRATES.forEach(sub => {
        if (sub.group === 'Interior' ? !isInt : sub.group === 'Exterior' ? !isExt : true) return
        const c = { ...coatOf(prev, sub.key) }
        if (c.fin !== 'Decking Oil') { c.uc = 'Acrylic'; c.ucCoats = 1; c.ucApp = 'Spray' }
        if (isInt && sub.group === 'Interior') c.app = 'Spray'
        next[sub.key] = { ...(prev[sub.key] ?? { inc: false, lines: [newSubLine()] }), coat: c }
      })
      return next
    })
    setNewBuildNote(true)
    setTimeout(() => setNewBuildNote(false), 3000)
  }

  /** The global Coats selector sets top coats across every substrate, so the
   *  per-substrate settings stay the single source of truth. */
  function changeCoats(n: string) {
    setCoats(n)
    setSubstrates(prev => {
      const next = { ...prev }
      SUBSTRATES.forEach(sub => {
        next[sub.key] = {
          ...(prev[sub.key] ?? { inc: false, lines: [newSubLine()] }),
          coat: { ...coatOf(prev, sub.key), topCoats: parseInt(n) || 2 },
        }
      })
      return next
    })
  }

  /**
   * Write the work programme for everything in scope.
   *
   * This used to only put hours against steps that already existed, and those
   * came from a template for a single job type — so a quote covering an
   * interior, an exterior and a driveway got one template's steps and nothing
   * for the other two.
   */
  async function aiSuggestHours() {
    if (!apiKey) { setGenErr('No API key set. Add your Anthropic API key in Settings.'); return }
    const services = [jobType, ...extraServices]
    const scopeKeys = scopedKeys(substrates)
    setSuggesting(true); setGenErr('')
    try {
      const { steps, notes } = await suggestProcess(apiKey, {
        services,
        prep,
        method: methodSummary,
        coats,
        access,
        ceilingHeight,
        substrates: substrateLines,
        painters: painters.length,
        siteNotes: aiSiteNotes,
        // The workflows you wrote, one per service in the quote. The main job
        // type uses the prep levels set on this quote; an extra service uses
        // its own defaults, since the levels on screen belong to the main one.
        workflows: [jobType, ...extraServices]
          .filter((v, i, a) => v && a.indexOf(v) === i)
          .map(svc => ({
            service: svc,
            // Only the main job type is filtered: the levels and the scope on
            // screen belong to it, and an extra service's own programme is
            // shown whole so the model can see what it normally involves.
            steps: svc === jobType
              ? workflowStepNames(svc, prepLevels, '',
                  id => !scopeKeys.size || phaseInScope(id, scopeKeys))
              : workflowStepNames(svc, defaultPrepLevels(svc)),
          })),
      })
      // Steps only. The time against each is the estimator's to put, and a
      // number from the model would just anchor them to a worse guess.
      //
      // Filtered by what each step says it covers, before anything is shown:
      // the model is told the scope and mostly keeps to it, but a step about a
      // surface nobody is painting is an hour priced for work nobody is doing,
      // and it does not read as a mistake on screen.
      setProcesses((scopeKeys.size ? inScopeSteps(steps, scopeKeys) : steps).map(st => ({
        id: genId('pr'),
        name: st.name,
        hours: 0,
        np: painters.length,
        // Carried through, not dropped: this is what makes phase-tagged hours
        // resolve to substrates later.
        covers: st.covers,
        service: st.service,
      })))
      setProcNotes(notes)
    } catch (e: any) {
      setGenErr(e?.message ?? 'Could not write the process')
    } finally {
      setSuggesting(false)
    }
  }

  async function runConsAI() {
    if (!apiKey) { setGenErr('No API key set. Add your Anthropic API key in Settings.'); return }
    setConsBusy(true); setGenErr('')
    try {
      const r = await estimateConsumables(apiKey, {
        jobType: [jobType, ...extraServices].join(' + '), prepLevel: consPrep, substrates: substrateLines,
        method: methodSummary,
      })
      setConsTotal(Math.round(r.total)); setConsNotes(r.notes)
    } catch (e: any) { setGenErr(e?.message ?? 'Consumables estimate failed') } finally { setConsBusy(false) }
  }

  /** V16 findComparableJobs() — finished jobs of a related type, ranked by
   *  type match (60%) and substrate overlap (40%), with real cost and margin
   *  from what was actually logged against them. Top 5. */
  const compJobs = useMemo(() => {
    const norm = (t: string) => (t || '').toLowerCase().replace(/[^a-z0-9]/g, '')
    const typeNorm = norm(jobType)
    const groups = [
      ['interiorrepaint', 'interiorrepaint', 'fullrepaintinterior'],
      ['exteriorrepaint', 'exteriorrepaint', 'fullrepaintexterior'],
      ['newbuild', 'newbuildexterior', 'newbuildfull', 'newbuildinterior'],
      ['deck', 'timber', 'deckrefinish'],
      ['roof', 'roofpaint', 'roofcoating'],
      ['specialty', 'limewash', 'specialtyfinish'],
      ['fullrepaint', 'fullhouse'],
    ]
    const subKeys = Object.keys(totals)
    return jobs
      .filter(j => j.status === 'Finished' && (j.agreed_ex_gst || 0) > 0)
      .map(j => {
        const jt = norm(j.type || '')
        let typeScore = 0
        if (jt === typeNorm) typeScore = 1
        else for (const g of groups) {
          if (g.some(k => typeNorm.includes(k) || k === typeNorm) && g.some(k => jt.includes(k) || k === jt)) { typeScore = 0.75; break }
        }
        if (typeScore === 0) return null
        const jKeys: string[] = Array.isArray(j.extra?.substrate_keys) ? j.extra.substrate_keys
          : j.extra?.substrates ? Object.keys(j.extra.substrates) : []
        let subScore = 0, matchPct = 0
        if (subKeys.length && jKeys.length) {
          const overlap = subKeys.filter(k => jKeys.includes(k)).length
          const union = new Set([...subKeys, ...jKeys]).size
          subScore = overlap / union
          matchPct = Math.round(subScore * 100)
        }
        const matCost = pastMaterials.filter(m => m.job_id === j.id)
          .reduce((s, m) => s + (m.cost_ex_gst || 0), 0)
        const labCost = pastLabour.filter(l => l.job_id === j.id)
          .reduce((s, l) => s + (l.cost || (l.hours || 0) * (l.rate || 0)), 0)
        const realCost = matCost + labCost
        const margin = j.agreed_ex_gst > 0 ? ((j.agreed_ex_gst - realCost) / j.agreed_ex_gst) * 100 : null
        return { job: j, score: typeScore * 0.6 + subScore * 0.4, matchPct, realCost, margin }
      })
      .filter(Boolean)
      .sort((a, b) => b!.score - a!.score)
      .slice(0, 5) as { job: Row; score: number; matchPct: number; realCost: number; margin: number | null }[]
  }, [jobs, jobType, totals, pastMaterials, pastLabour])

  // Benchmarks drawn from the user's own finished jobs
  const benchmarkText = useMemo(() => {
    const finished = jobs.filter(j => j.status === 'Finished' && (j.agreed_ex_gst || 0) > 0)
    const sameType = finished.filter(j => j.type === jobType)
    const pool = sameType.length ? sameType : finished
    if (!pool.length) {
      return 'INDUSTRY BENCHMARKS (no comparable finished jobs yet): Interior medium $7700–$16500. Exterior medium $13900–$21800. Full repaint $18800–$38000. New build $21400.'
    }
    const prices = pool.map(j => j.agreed_ex_gst as number)
    const label = sameType.length ? `YOUR PAST ${jobType.toUpperCase()} JOBS` : 'YOUR PAST FINISHED JOBS'
    const lines = pool.slice(0, 6).map(j => `${j.client || 'Job'} (${j.address || ''}): agreed $${Math.round(j.agreed_ex_gst)}`).join('; ')
    return `${label}: ${lines}. Price range: $${Math.round(Math.min(...prices))}–$${Math.round(Math.max(...prices))} ex GST.`
  }, [jobs, jobType])

  async function runQuote() {
    if (!apiKey) { setGenErr('No API key set. Add your Anthropic API key in Settings.'); return }
    setGenBusy(true); setGenErr(''); setEstimate('')
    try {
      const text = await generateQuote(apiKey, {
        client, address, jobType: [jobType, ...extraServices].join(' + '), terms,
        method: methodSummary,
        coats, prep, ceilingHeight, access, travelKm,
        equipText: equip.map(e => e.name).filter(Boolean).join(', ') || 'None',
        equipTotal,
        substrates: substrateLines,
        labourBreakdown: processes.map(p =>
          `${p.name}: ${p.hours.toFixed(1)} hrs × ${Math.max(1, p.np || painters.length)} painter(s) ($${Math.round(stepCost(p))})`).join('\n'),
        totalHours, labourCost, days,
        consumables: consEffective,
        materialsBreakdown: materials.rows.length
          ? materials.rows.map(r =>
              `${r.product} (${r.size}): ${r.litres.toFixed(1)}L needed at `
              + `${fmtCurrency(r.perLitre)}/L = ${fmtCurrency(r.cost)} (tins not yet chosen)`)
            .join('\n')
            + `\nTOTAL MATERIALS: ${fmtCurrency(materials.total)} ex GST`
            // Split: the same litres again, part by part. A quote that prices
            // each part separately has to say what each part's materials are,
            // or the figures are the only thing holding the parts apart.
            + (splitting
              ? '\n\nMATERIALS BY PART:\n' + shownParts.map(pt =>
                  `${pt.label}: ` + ((partPaint.byPart[pt.id] ?? []).length
                    ? (partPaint.byPart[pt.id] ?? []).map(paintLine).join(', ')
                      + ` = ${fmtCurrency(partPaintTotal(partPaint.byPart[pt.id]))} ex GST`
                    : 'no paint priced against it')).join('\n')
              : '')
          : 'No paint products found in library — estimate manually.',
        materialsTotal: materials.total,
        painterDesc: `${painters.length} painter${painters.length !== 1 ? 's' : ''} @ ${painters.map(p => '$' + p.rate).join(', ')}/hr`,
        overheadPct: rates.overhead, hoursPerDay: rates.hpd,
        tradePrices: (biz?.paint_products ?? []).slice(0, 20)
          .map((p: any) => `${p.product} ${p.size}: $${p.yours} trade, ${p.coverage}m2/L`).join('; '),
        benchmarks: benchmarkText,
        siteNotes: aiSiteNotes, logisticsNotes,
        finishesSchedule: finishScheduleText(
          finishSpecs,
          Object.fromEntries(Object.keys(finishSpecs).map(k => [k, coatOf(substrates, k)])),
        ),
      })
      setEstimate(text)
      // V16 seeds the adjustment panels from the estimate it just built.
      setAdjLab(labourCost)
      setAdjMat(materials.total)
      setLaHpd(rates.hpd)
      setLaRates(painters.map(p => p.rate))
      // Regenerating decides the litres and the tins again. It does not get
      // to decide which part a drum was bought for — that is somebody's
      // decision, and it used to be thrown away here without a word.
      setPaintRows(prev => keepTinParts(
        materials.rows.length
          ? materials.rows.map(r => newPaintRow(r.product, r.litres))
          : [newPaintRow('', 0)],
        prev))
    } catch (e: any) { setGenErr(e?.message ?? 'Quote generation failed') } finally { setGenBusy(false) }
  }

  /** V16 addPaintRow() — tins suggested from the litres, prices pro-rata from
   *  the trade price in the paint library. */
  function newPaintRow(product: string, litres: number): PaintRow {
    const hit = (biz?.paint_products ?? []).find((p: any) =>
      (p.product ?? '').toLowerCase() === product.toLowerCase())
    const per = hit ? perLitrePrice(hit.yours, hit.size) : 0
    const price: Record<number, number> = {}
    TIN_SIZES.forEach(t => { price[t] = per ? Math.round(per * t * 100) / 100 : 0 })
    // No tins. Filling them in from the litres is a decision about what to
    // buy, made on the estimator's behalf, and it reached the quote as a
    // materials figure nobody had agreed to.
    return { id: genId('pt'), product, litres, qty: noTins(), price }
  }

  const patchPaint = (id: string, patch: Partial<PaintRow>) =>
    setPaintRows(rs => rs.map(r => r.id === id ? { ...r, ...patch } : r))

  // V16 saveQJob — the quote becomes the job, no job needed up front
  const saveJob = useMutation({
    mutationFn: async () => {
      const id = nextJobId(jobs.map(j => j.id))
      // A sectioned quote converts at the sum of its sections, not at
      // whichever section happened to be on screen.
      const all = sections.length ? combinePieces(sectionPieces()) : null
      const agreed = all ? all.total : quotePrice
      const { error } = await (supabase.from('np_jobs') as any).upsert({
        id, user_id: user!.id,
        client, address, type: jobType, terms,
        job_desc: `${jobType} — ${substrateLines.split('\n').slice(0, 3).join('; ')}`,
        status: 'Not Started', quote_status: 'Quote Created',
        quote_ex_gst: Math.round(all ? all.total : subtotal),
        agreed_ex_gst: Math.round(agreed),
        est_labour_ex: Math.round(labourCost),
        est_materials_ex: Math.round(materials.total + consEffective),
        // The crew's average, because that is the rate est_labour_ex was
        // costed at. Storing the first painter's rate made the Costs page
        // divide the budget by the wrong number: a lead at 75 ahead of a
        // standard at 65 understated the hours budget by 7%.
        labour_rate: Math.round(avgRate * 100) / 100,
        est_days: Math.max(1, Math.round(days)),
        notes: siteNotes,
        quote_no: quoteNo || null,
        // substrate_keys lets a future quote score substrate overlap against this job
        // Spread what is already there: this used to replace the whole object,
        // so re-saving a quote over a job dropped its follow-up snooze.
        extra: {
          ...(jobs.find(j => j.id === id)?.extra ?? {}),
          quote_estimate: estimate, substrates, substrate_keys: Object.keys(totals),
          processes, painters, quote_id: quoteId,
        },
        created_at: new Date().toISOString(),
      })
      if (error) throw error
      return id
    },
    onSuccess: async id => {
      qc.invalidateQueries({ queryKey: ['np_jobs'] })
      // Mark the saved quote as converted so the archive shows where it went
      if (quoteId) {
        await (supabase.from('np_quotes') as any)
          .update({ job_id: id, status: 'Converted', updated_at: new Date().toISOString() })
          .eq('id', quoteId)
        qc.invalidateQueries({ queryKey: ['np_quotes'] })
      }
      if (confirm(`Saved as job ${id}. Open the job?`)) nav(jobPath(id))
    },
    onError: (e: any) => alert('Save failed: ' + e.message),
  })

  // Everything needed to rebuild this quote exactly
  function captureState() {
    return {
      client, address, jobType, terms, noGst, substrates, prep, ceilingHeight, access,
      coats, processes, prepLevels, consPrep, consTotal, consByPart, consNotes, extraMats, matPins,
      painters, travelKm, equip, siteNotes, logisticsNotes, estimate, lockedPrice, rooms,
      finishSpecs, priceMode, unitRates, extraServices,
      splitOn, splitBy, splitParts, scaleSplit, partSettings: livePartSettings,
      partWorkflow: livePartWorkflow,
      // The scope panel is mostly evidence. Without this a reopened quote
      // shows a bare list of numbers with nothing behind them.
      takeoff: extractRes && {
        quantities: extractRes.quantities,
        finishes: extractRes.finishes,
        totalFloorArea: extractRes.totalFloorArea,
        scopeNotes: extractRes.scopeNotes,
        extractionSummary: extractRes.extractionSummary,
        sheetIndex: extractRes.sheetIndex,
        confidence: extractRes.confidence,
      },
      photoLinks: pruneLinks(photoLinks, scopeItems),
      // Paths, not links: a signed URL expires in hours, the path does not.
      // The id, so a quote reopened in a month still shows the visit it was
      // priced from rather than only the photographs that came out of it.
      visitId,
      scopePhotos: scopePhotos.map(ph => ({
        id: ph.id, path: ph.path, tag: ph.tag, label: ph.label, source: ph.source,
        kind: ph.kind, mime: ph.mime,
        // The dictated note is the half of a site photo that is words.
        voice: ph.voice, prep: ph.prep, access: ph.access, painting: ph.painting,
        // Only an upload that never reached the bucket keeps its bytes.
        data: ph.path ? undefined : ph.data,
      })),
      adjLab, adjMat, waste, contingency, overheadPct, bufDays, bufHrs, travelCost,
      paintRows, laHpd, laPrep, laTop, laBufD, laBufH, laRates,
    }
  }

  function restoreState(d: Row) {
    setClient(d.client ?? ''); setAddress(d.address ?? ''); setJobType(d.jobType ?? JOB_TYPES[0])
    setTerms(d.terms ?? QUOTE_TERMS[0])
    setNoGst(!!d.noGst)
    setSubstrates(normaliseSubstrates(d.substrates ?? d.qty))
    setFinishSpecs(d.finishSpecs ?? {})
    setSplitOn(!!d.splitOn)
    setSplitBy(d.splitBy === 'service' || d.splitBy === 'custom' ? d.splitBy : 'group')
    setSplitParts(Array.isArray(d.splitParts) ? d.splitParts : [])
    setPartSettings(d.partSettings && typeof d.partSettings === 'object' ? d.partSettings : {})
    setPartWorkflow(d.partWorkflow && typeof d.partWorkflow === 'object' ? d.partWorkflow : {})
    setScaleSplit(!!d.scaleSplit)
    setPriceMode(d.priceMode === 'quantity' ? 'quantity' : 'process')
    setExtraServices(Array.isArray(d.extraServices) ? d.extraServices : [])
    setUnitRates(d.unitRates ?? {})
    setExtractRes(d.takeoff ?? null)
    setPhotoLinks(d.photoLinks ?? {})
    restorePhotos(d.scopePhotos ?? [])
    setVisitId(d.visitId ?? '')
    setVisit(null)
    // The record only: the photographs come back from what the quote saved,
    // which may include ones added here and not at the visit.
    if (d.visitId) loadVisitPhotos(d.visitId, false)
    setReview(null)
    setPrep(d.prep ?? PREP_OPTS[1]); setCeilingHeight(d.ceilingHeight ?? HEIGHT_OPTS[0]); setAccess(d.access ?? ACCESS_OPTS[0])
    setCoats(d.coats ?? '2'); setProcesses(d.processes ?? [])
    // Drafts saved before per-item prep levels existed fall back to the type's defaults.
    setPrepLevels(d.prepLevels ?? defaultPrepLevels(d.jobType ?? JOB_TYPES[0]))
    setConsPrep(d.consPrep ?? 'medium'); setConsTotal(d.consTotal ?? 0); setConsNotes(d.consNotes ?? '')
    setConsByPart(d.consByPart && typeof d.consByPart === 'object' ? d.consByPart : {})
    setExtraMats(d.extraMats ?? [])
    setMatPins(d.matPins && typeof d.matPins === 'object' ? d.matPins : {})
    // Never zero painters — a build with no crew prices its labour at nothing
    // — but never the last build's crew either.
    setPainters(d.painters?.length ? d.painters : defaultPainters())
    setTravelKm(d.travelKm ?? ''); setEquip(d.equip ?? []); setSiteNotes(d.siteNotes ?? '')
    setLogisticsNotes(d.logisticsNotes ?? ''); setEstimate(d.estimate ?? '')
    setLockedPrice(d.lockedPrice ?? ''); setRooms(d.rooms ?? [])
    setAdjLab(d.adjLab ?? 0); setAdjMat(d.adjMat ?? 0)
    // A draft carries its own overhead, including a deliberate 0, so mark it
    // decided before the settings effect can seed over the top.
    overheadSet.current = true
    setWaste(d.waste ?? 5); setContingency(d.contingency ?? 10)
    // `?? 0` would be wrong here: a build with no stored overhead is not a
    // build whose overhead was decided to be nothing, it is one that has not
    // been costed yet, and that is what a new section is. It gets the standing
    // overhead, the same as a new quote does. A stored 0 is still kept, which
    // is why this tests for the key rather than for a truthy number.
    setOverheadPct(typeof d.overheadPct === 'number' ? d.overheadPct : (rates.overhead ?? 0))
    setBufDays(d.bufDays ?? 0); setBufHrs(d.bufHrs ?? 0); setTravelCost(d.travelCost ?? 0)
    setPaintRows(d.paintRows ?? [])
    setLaHpd(d.laHpd ?? rates.hpd); setLaPrep(d.laPrep ?? 0); setLaTop(d.laTop ?? 0)
    setLaBufD(d.laBufD ?? 0); setLaBufH(d.laBufH ?? 0); setLaRates(d.laRates ?? [])
  }

  // ── Sections: several whole builds in one quote ──────────
  //
  // The builder holds exactly one build at a time, in the ~45 pieces of state
  // above. A section is that state put away under a name. Switching tabs
  // captures what is on screen into the outgoing section and restores the
  // incoming one, so there is never a second copy of a build to disagree with
  // the first. captureState/restoreState already had to be a faithful pair for
  // drafts to work; tests/capturecheck.ts holds them to it, because a field
  // capture saves and restore ignores would go missing on a tab switch with
  // nothing to show that it had.

  /** What the build on screen has come to, for the tab bar and the document. */
  const liveSummary = () => ({
    price: piecePrice(lockedPrice, subtotal),
    days: Number(days.toFixed(2)),
    coatRows: coatRowsFor(substrates, finishSpecs),
  })

  /** The sections as they should be saved: the live one folded back in. */
  const packSections = (): QuoteSection[] =>
    sections.map(sec => sec.id === activeSec
      ? { ...sec, state: captureState(), summary: liveSummary() }
      : sec)

  function restoreSections(d: any) {
    const list: QuoteSection[] = Array.isArray(d?.sections) ? d.sections : []
    setSections(list)
    setActiveSec(list.some(x => x.id === d?.activeSec) ? d.activeSec : list[0]?.id ?? '')
  }

  /**
   * Restore a section without disturbing what belongs to the quote.
   *
   * The client, the site and the terms are the quote's, not a section's:
   * there is one client and one address however many sections the work is
   * priced in. Letting a section carry its own would mean a blank client on
   * a new section, and the saved row taking its client from whichever section
   * happened to be on screen.
   */
  function enterSection(state: Record<string, any> | null) {
    restoreState((state ?? {}) as any)
    setClient(client); setAddress(address); setTerms(terms); setJobType(jobType)
  }

  function switchSection(id: string) {
    if (id === activeSec) return
    const target = sections.find(x => x.id === id)
    if (!target) return
    setSections(packSections())
    // A section never built yet restores from an empty object, which is the
    // same path a new quote takes — defaults, not the last section's numbers
    // left behind to be mistaken for this one's.
    enterSection(target.state)
    setActiveSec(id)
  }

  function addSection() {
    const name = prompt('Name this section — Interior, Exterior, Stage 1…')?.trim()
    if (!name) return
    const fresh = newSection(name)
    if (!sections.length) {
      // Turning a plain quote into a sectioned one: what is already built
      // becomes the first section rather than being thrown away.
      const first = { ...newSection(jobType || 'Section 1'), state: null, summary: liveSummary() }
      setSections([{ ...first, state: captureState() }, fresh])
      enterSection(null)
      setActiveSec(fresh.id)
      return
    }
    setSections([...packSections(), fresh])
    enterSection(null)
    setActiveSec(fresh.id)
  }

  const renameSection = (id: string, label: string) =>
    setSections(list => list.map(x => (x.id === id ? { ...x, label } : x)))

  function removeSection(id: string) {
    const gone = sections.find(x => x.id === id)
    if (!gone) return
    if (!confirm(`Remove "${gone.label}" and everything built in it? This cannot be undone.`)) return
    const rest = sections.filter(x => x.id !== id)
    if (id !== activeSec) { setSections(rest.map(x => (x.id === activeSec ? { ...x, state: captureState(), summary: liveSummary() } : x))); return }
    // Removing the section on screen leaves the builder showing whichever
    // section takes its place, not a blank form the estimator has to work out.
    const next = rest[0]
    if (!next) { setSections([]); setActiveSec(''); return }
    setSections(rest)
    enterSection(next.state)
    setActiveSec(next.id)
  }

  /** Every section as a piece, the live one from what is on screen. */
  const sectionPieces = (): QuotePiece[] =>
    sections.map(sec => {
      const sum = sec.id === activeSec ? liveSummary() : sec.summary
      return { label: sec.label, price: sum?.price ?? 0, days: sum?.days ?? 0, coatRows: sum?.coatRows ?? [] }
    })

  // ── Lock & Save — the permanent record, not a draft ──────
  const lockAndSave = useMutation({
    mutationFn: async () => {
      const price = quotePrice
      // A sectioned quote is worth the sum of its sections, and takes as long
      // as all of them together: the list columns have to say that, or Saved
      // Quotes shows the interior's price for a job that is interior and
      // exterior both.
      const all = sections.length ? combinePieces(sectionPieces()) : null
      const row = {
        id: quoteId ?? genId('QT-'),
        user_id: user!.id,
        quote_no: quoteNo || null,
        client, address, job_type: jobType, terms,
        // 'Created' rather than 'Locked': the stage the work has reached,
        // not the mechanism. Rows already saying Locked read as Created.
        status: typeof lockedPrice === 'number' && lockedPrice > 0 ? 'Created' : 'Draft',
        locked_price: typeof lockedPrice === 'number' && lockedPrice > 0 ? lockedPrice : null,
        quote_ex_gst: Math.round(all ? all.total : subtotal),
        labour_cost: Math.round(labourCost),
        materials_cost: Math.round(materials.total),
        consumables: Math.round(consEffective),
        equipment: Math.round(equipTotal),
        total_hours: Number(totalHours.toFixed(2)),
        est_days: Number((all ? all.days : days).toFixed(2)),
        estimate_text: estimate || null,
        state: { ...captureState(), sections: packSections(), activeSec },
        locked_at: typeof lockedPrice === 'number' && lockedPrice > 0 ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      }
      const { error } = await (supabase.from('np_quotes') as any).upsert(row)
      if (error) throw error
      return row.id
    },
    onSuccess: id => {
      setQuoteId(id)
      qc.invalidateQueries({ queryKey: ['np_quotes'] })
      if (confirm('Quote saved. Open Saved Quotes?')) nav('/quotes')
    },
    onError: (e: any) => alert(
      e.message?.includes('np_quotes')
        ? 'The quotes table does not exist yet — open Saved Quotes for the one-time SQL to run.'
        : 'Save failed: ' + e.message,
    ),
  })

  function saveDraft() {
    const draft = {
      id: genId('qd'), savedAt: new Date().toISOString(),
      ...captureState(), sections: packSections(), activeSec,
    }
    const next = [draft, ...drafts.filter(d => d.client !== client || d.jobType !== jobType)].slice(0, 20)
    saveDrafts.mutate(next)
  }

  const loadDraft = (d: Row) => { restoreState(d); restoreSections(d) }

  function clearAll() {
    if (!confirm('Start a new quote? Unsaved changes will be lost.')) return
    setClient(''); setAddress(''); setSubstrates(emptySubstrates()); setProcesses([])
    setPrepLevels(defaultPrepLevels(jobType))
    setConsTotal(0); setConsNotes(''); setExtraMats([]); setEquip([]); setRooms([])
    setSiteNotes(''); setLogisticsNotes(''); setEstimate(''); setLockedPrice(''); setDocs([]); setExtractRes(null)
    // Overhead back to the setting, not to zero: a new quote should start
    // with your standing overhead the same way waste and contingency do.
    setSplitOn(false); setSplitBy('group'); setSplitParts([]); setScaleSplit(false)
    setPartSettings({})
    setPartWorkflow({})
    setConsByPart({})
    setAdjLab(0); setAdjMat(0); setWaste(5); setContingency(10)
    setOverheadPct(rates.overhead ?? 0)
    setBufDays(0); setBufHrs(0); setTravelCost(0); setPaintRows([])
    setLaHpd(rates.hpd); setLaPrep(0); setLaTop(0); setLaBufD(0); setLaBufH(0); setLaRates([])
    setQuoteId(null); setQuoteNo('')
    setSections([]); setActiveSec('')
  }

  function exportQuote() {
    const w = window.open('', '_blank')
    if (!w) return
    const price = quotePrice
    // Which priced group a surface sits in, so a client reading
    // "Exterior $11,500" can see what that price covers.
    const partFor = splitting
      ? (key: string) => shownParts.find(x => x.keys.includes(key))?.label
      : undefined
    // Sections are whole builds, so the document is assembled from all of
    // them: one price line each, and everything else — schedule, scope,
    // terms, duration — merged, because the client is buying one job.
    const all = sections.length ? combinePieces(sectionPieces()) : null
    const unpriced = all ? unpricedSections(packSections(), '') : []
    if (unpriced.length && !confirm(
      `${unpriced.join(' and ')} has no price yet and will be left out of the PDF. Print anyway?`
    )) { w.close(); return }
    const coatRows = all ? all.coatRows : coatRowsFor(substrates, finishSpecs, partFor)
    const dur = all ? all.days : days

    w.document.write(buildQuoteHTML({
      docType: terms === 'Estimate' ? 'Estimate' : 'Quotation',
      to: client, proj: jobType, jobType, site: address,
      qno: quoteNo || defaultQuoteNo(),
      dur: dur ? `${dur.toFixed(1)} days` : '',
      // The client-facing document carries the standard wording, not the internal
      // AI estimate or the measured takeoff -- exactly as V16's export defaults do.
      coatRows,
      // One line per part when the quote is split, otherwise the single
      // line it has always printed. `sections` takes over the pricing table
      // when there is a split: each part prints what it covers under its own
      // heading, so the client can read the interior quote and the exterior
      // quote without them being two documents.
      lines: all ? all.lines
        : splitting ? partLines(shownParts)
        : [{ desc: `${jobType} (labour & materials)`, total: price }],
      noGst,
      biz,
      origin: window.location.origin,
    }))
    w.document.close()
    setTimeout(() => w.print(), 500)
  }

  return (
    <div className="p-5">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
        <h2 className="text-[17px] font-semibold text-gray-900">AI Quote Builder</h2>
        <div className="flex gap-2 flex-wrap">
          <button onClick={saveDraft} className={BTN_P}><Save size={13} /> Save Draft</button>
          <button onClick={() => setShowRates(s => !s)} className={TOOL_BTN}><Settings2 size={13} /> Rates</button>
          {!sections.length && (
            <button onClick={addSection} className={TOOL_BTN} title="Build the interior and the exterior separately, in one quote">
              <CopyPlus size={13} /> Split into sections
            </button>
          )}
        </div>
      </div>

      <QuoteSectionTabs
        sections={sections} activeId={activeSec} livePrice={piecePrice(lockedPrice, subtotal)}
        onSelect={switchSection} onAdd={addSection}
        onRename={renameSection} onRemove={removeSection}
      />

      {drafts.length > 0 && (
        <div className="flex gap-2 flex-wrap items-center mb-3 px-3.5 py-2.5 bg-[#f0fdf4] rounded-[10px] border border-[#86efac]">
          <span className="text-[13px] font-semibold text-[#166534] flex items-center gap-1.5">
            <ClipboardList size={14} /> {drafts.length} saved draft{drafts.length !== 1 ? 's' : ''}
          </span>
          {drafts.slice(0, 5).map(d => (
            <button key={d.id} onClick={() => loadDraft(d)} className={`${TOOL_BTN} bg-white`}>
              {(d.client || 'Unnamed').split(' ')[0]}{d.lockedPrice ? ` $${Math.round(d.lockedPrice)}` : ''}
            </button>
          ))}
          <button onClick={() => { if (confirm('Delete all drafts?')) saveDrafts.mutate([]) }}
            className={`${TOOL_BTN} ml-auto text-[#c0392b]`}><Trash2 size={12} /> Clear</button>
        </div>
      )}

      {showRates && (
        <Card>
          <div className={CT}>Labour Rates</div>
          <div className="text-[11px] text-[#666] mb-2">
            These come from Settings → Labour rates. Change them there so every page stays in step.
          </div>
          <div className="flex gap-4 flex-wrap text-[13px] items-end">
            {([['Standard', rates.standard], ['Lead', rates.lead], ['Sub', rates.sub],
               ['Overhead %', rates.overhead], ['Hrs per day', rates.hpd]] as [string, number][]).map(([l, v]) => (
              <div key={l}>
                <div className="text-[11px] text-[#666]">{l}</div>
                <div className="font-semibold">{v}</div>
              </div>
            ))}
            <button onClick={() => nav('/settings')} className={TOOL_BTN}>Edit in Settings</button>
          </div>
        </Card>
      )}

      <div className="grid gap-3.5 items-start grid-cols-1 lg:grid-cols-2">
        {/* LEFT */}
        <div>
          <Card>
            <div className={CT}>1. Job Details</div>
            <div className="flex flex-col gap-2.5">
              <Field label="Client"><input value={client} onChange={e => setClient(e.target.value)} placeholder="e.g. Jenny and Garry" className={INP} /></Field>
              <Field label="Address"><input value={address} onChange={e => setAddress(e.target.value)} placeholder="e.g. Goonellabah, Northern Rivers" className={INP} /></Field>
              <Field label="Job type">
                <select value={jobType} onChange={e => changeJobType(e.target.value)} className={INP}>
                  {JOB_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </Field>
              <Field label="Quote no. (optional)">
                <input value={quoteNo} onChange={e => setQuoteNo(e.target.value)} placeholder="e.g. Q-1042" className={INP} />
              </Field>
              <Field label="Quote terms">
                <select value={terms} onChange={e => setTerms(e.target.value)} className={INP}>
                  {QUOTE_TERMS.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </Field>
              <Field label="GST">
                <label className="flex items-center gap-2 text-[12.5px] py-1.5 cursor-pointer">
                  <input type="checkbox" checked={noGst} onChange={e => setNoGst(e.target.checked)} />
                  <span>Cash job — no GST</span>
                </label>
                <div className="text-[10.5px] text-[#666] mt-0.5">
                  {noGst
                    ? 'The quote shows one total and says nothing about tax.'
                    : 'The quote adds the 10% GST note under the price.'}
                </div>
              </Field>
            </div>
          </Card>

          <Card>
            <div className={CT}>1b. Documents, Drawings &amp; Scope</div>
            <div className="text-[11px] text-[#666] mb-2.5">
              {serviceFor(jobType).input === 'drawings'
                ? <>A {jobType.toLowerCase()} usually arrives as drawings. Upload the set, any
                    finishes schedule and the scope of works — a large set is indexed first so
                    only the sheets carrying surfaces are measured.</>
                : serviceFor(jobType).input === 'photos'
                  ? <>A {jobType.toLowerCase()} is usually quoted from photos. Add them here, or
                      take them on a site visit where you can describe each one out loud.
                      Drawings and schedules work too.</>
                  : <>This one is usually measured by hand. Upload whatever you have, or enter
                      the quantities below directly.</>}
            </div>
            <div className="flex gap-2 flex-wrap mb-2.5">
              <button onClick={() => imgRef.current?.click()} className={TOOL_BTN}><ImageIcon size={13} /> Add Images</button>
              <input ref={imgRef} type="file" accept="image/*" multiple className="hidden" onChange={addDocFiles} />
              <button onClick={() => pdfRef.current?.click()} className={TOOL_BTN}><FileText size={13} /> Add PDF</button>
              <input ref={pdfRef} type="file" accept="application/pdf" multiple className="hidden" onChange={addDocFiles} />
              {/* Deliberately unfiltered. On Android an input with an accept
                  of image/* opens the photo picker, which cannot see Drive;
                  only an unfiltered one opens the document picker, where
                  Drive is listed as a provider. addDocFiles does the type
                  check that the picker therefore cannot. */}
              <button onClick={() => driveRef.current?.click()} className={TOOL_BTN}
                title="Opens the system file picker, where Google Drive and other cloud providers appear">
                <HardDrive size={13} /> From Drive / Files
              </button>
              <input ref={driveRef} type="file" multiple className="hidden" onChange={addDocFiles} />
              {/* The real thing, where Drive is set up: a Drive browser rather
                  than the system picker's one-level view of it. */}
              <DrivePickerButton className={TOOL_BTN}
                config={{ clientId: biz?.google_client_id, apiKey: biz?.google_api_key }}
                onFiles={files => addDocFiles({ target: { files, value: '' } } as any)} />
              {docs.length > 0 && (
                <button onClick={runExtract} disabled={extracting} className={`${BTN_P} disabled:opacity-50`}>
                  {extracting ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Extract quantities
                </button>
              )}
              {extracting && extractStage && (
                <span className="text-[11px] text-[#666] self-center">{extractStage}</span>
              )}
            </div>
            {docFileNote && (
              <div className="text-[11px] text-[#b3261e] mb-2">{docFileNote}</div>
            )}

            {/* A failure has to appear where the button is. This used to render
                only inside the Estimate panel, which is not the tab you are on
                while extracting — so a failed extract looked like the button
                doing nothing at all. */}
            {genErr && (
              <div className="text-xs text-[#c0392b] bg-[#fef2f2] border border-[#fca5a5] rounded-lg px-3 py-2 mb-2.5">
                {genErr}
              </div>
            )}

            {docs.map((d, i) => (
              <div key={i} className="bg-[#f5f4f0] rounded-[7px] px-2.5 py-1.5 mb-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  {d.file.type === 'application/pdf' ? <FileText size={14} className="text-[#2563eb]" /> : <ImageIcon size={14} className="text-[#2563eb]" />}
                  <span className="flex-1 text-xs truncate">{d.file.name}</span>
                  <span className="text-[10px] text-[#666]">{(d.file.size / 1024).toFixed(0)} KB</span>
                  <button onClick={() => setDocs(x => x.filter((_, j) => j !== i))} className="text-[#c0392b] text-lg leading-none">×</button>
                </div>
                <div className="flex items-center gap-1.5 mt-1.5 pt-1.5 border-t border-black/[0.07] flex-wrap">
                  <Ruler size={11} className="text-[#2563eb]" />
                  <span className="text-[10px] text-[#666]">Known measurements</span>
                  <input value={d.measurements ?? ''} placeholder="e.g. front wall 8m · ceiling 2.7m"
                    onChange={e => setDocs(x => x.map((y, j) => j === i ? { ...y, measurements: e.target.value } : y))}
                    className="flex-1 min-w-[140px] px-1.5 py-1 border border-black/[0.18] rounded-[5px] text-[11px] bg-white focus:outline-none" />
                </div>
              </div>
            ))}
            {applied > 0 && !review && (
              <div className="bg-[#f0fdf4] border border-[#86efac] rounded-lg px-3 py-2 mb-2.5 text-xs text-[#166534]">
                <Check size={12} className="inline mr-1" />
                {applied} quantit{applied === 1 ? 'y' : 'ies'} applied to the substrates below.
              </div>
            )}

            {extractRes && review && (
              <div className="border border-black/[0.12] rounded-lg mb-2.5 overflow-hidden">
                <div className="flex items-center gap-2 flex-wrap px-3 py-2 bg-[#f0fdf4] border-b border-[#86efac]">
                  <strong className="text-xs text-[#166534]">
                    {review.length} quantit{review.length === 1 ? 'y' : 'ies'} to review
                  </strong>
                  {extractRes.jobType && <span className="text-[11px] text-[#666]">{extractRes.jobType}</span>}
                  {!!extractRes.totalFloorArea && (
                    <span className="text-[11px] text-[#666]">· {extractRes.totalFloorArea} m² floor area</span>
                  )}
                  {extractRes.confidence && (() => {
                    const c = extractRes.confidence.toLowerCase()
                    const col = c.startsWith('high') ? '#16a34a' : c.startsWith('medium') ? '#b45309' : '#c0392b'
                    const bg = c.startsWith('high') ? '#f0fdf4' : c.startsWith('medium') ? '#fef3c7' : '#fef2f2'
                    return <span className="text-[10px] font-bold px-2 py-0.5 rounded" style={{ background: bg, color: col }}>
                      {extractRes.confidence.toUpperCase()}
                    </span>
                  })()}
                  <span className="flex-1" />
                  <button onClick={() => setReview(rs => rs?.map(r => ({ ...r, take: true })) ?? null)}
                    className="text-[11px] text-[#2563eb] font-semibold">All</button>
                  <button onClick={() => setReview(rs => rs?.map(r => ({ ...r, take: false })) ?? null)}
                    className="text-[11px] text-[#666]">None</button>
                  <button onClick={applyReview} disabled={!review.some(r => r.take)}
                    className={`${BTN_P} disabled:opacity-50`}>
                    <Check size={12} /> Apply {review.filter(r => r.take).length}
                  </button>
                  <button onClick={() => setReview(null)} className="text-[11px] text-[#666]">Discard</button>
                </div>

                {review.length === 0 && (
                  <div className="px-3 py-3 text-[12px] text-[#92400e] bg-[#fffbeb]">
                    <b>Nothing was measured.</b> The notes and the sheet index below say what the
                    model was given and what it made of it — most often it was shown the wrong
                    sheets, or the drawings carry no dimensions it could scale from.
                    {extractRes.sheetIndex && extractRes.sheetIndex.length > 0 && (
                      <> It read {extractRes.sheetIndex.filter(e => e.relevant).length} of{' '}
                        {extractRes.sheetIndex.length} sheets as worth measuring.</>
                    )}
                  </div>
                )}

                <div className="max-h-80 overflow-y-auto">
                  {review.map(r => {
                    const err = hasError(r.warnings)
                    const warn = !err && r.warnings.length > 0
                    return (
                      <div key={r.id} className="px-3 py-1.5 border-t border-black/[0.06] first:border-t-0"
                        style={{
                          borderLeft: `3px solid ${err ? '#dc2626' : warn ? '#f59e0b' : 'transparent'}`,
                          background: err ? '#fef2f2' : warn ? '#fffbeb' : undefined,
                        }}>
                        <div className="flex items-center gap-2 flex-wrap">
                          <input type="checkbox" checked={r.take} className="w-4 h-4 accent-blue-600 shrink-0"
                            onChange={e => setRow(r.id, { take: e.target.checked })} />
                          <span className="text-xs font-medium flex-1 min-w-[110px]">{r.label}</span>
                          <input type="number" value={r.value} min={0}
                            onChange={e => setRow(r.id, { value: parseFloat(e.target.value) || 0 })}
                            className="w-20 px-1.5 py-0.5 border border-black/[0.18] rounded-[5px] text-[11px] text-right bg-white focus:outline-none" />
                          <span className="text-[10px] text-[#666] w-10">{r.unit}</span>
                          <span className="text-[10px] text-[#666] w-20 text-right">
                            {r.current > 0 ? `was ${r.current}` : ''}
                          </span>
                          <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full shrink-0"
                            style={r.confidence === 'high'
                              ? { background: '#dcfce7', color: '#166534' }
                              : r.confidence === 'medium'
                                ? { background: '#fef3c7', color: '#92400e' }
                                : { background: '#fee2e2', color: '#991b1b' }}>
                            {r.confidence}
                          </span>
                        </div>
                        {r.basis && (
                          <div className="text-[10px] text-[#666] mt-0.5 ml-6 break-words">
                            {r.basis}
                            {r.sheets.length > 0 && <span className="ml-1 text-[#2563eb]">· {r.sheets.join(', ')}</span>}
                          </div>
                        )}
                        {r.warnings.map((w, i) => (
                          <div key={i} className="text-[10px] mt-0.5 ml-6"
                            style={{ color: w.level === 'error' ? '#991b1b' : '#92400e' }}>
                            ⚠ {w.text}
                          </div>
                        ))}
                      </div>
                    )
                  })}
                </div>

                <div className="px-3 py-2 border-t border-black/[0.08] space-y-1.5">
                  {extractRes.scopeNotes && (
                    <div className="text-[11px] text-[#92400e] bg-[#fffbeb] rounded px-2 py-1.5">
                      <strong>Notes:</strong> {extractRes.scopeNotes}
                    </div>
                  )}
                  {extractRes.extractionSummary && (
                    <details open={review.length === 0}>
                      <summary className="text-[11px] text-[#2563eb] cursor-pointer">Room-by-room working</summary>
                      <pre className="text-[10px] whitespace-pre-wrap mt-1.5 text-[#444] max-h-64 overflow-auto">
                        {extractRes.extractionSummary}
                      </pre>
                    </details>
                  )}
                  {extractRes.finishes.length > 0 && (
                    <details>
                      <summary className="text-[11px] text-[#2563eb] cursor-pointer">
                        Finishes schedule ({extractRes.finishes.length})
                      </summary>
                      <button onClick={applyFinishes} className={`${TOOL_BTN} mt-1.5`}>
                        <Check size={12} /> Apply to coating settings
                      </button>
                      <div className="text-[10px] text-[#666] mt-1">
                        Sets the sheen, coats and undercoat per substrate, and names the
                        specified products and colours in the quote.
                      </div>
                      <table className="w-full text-[11px] mt-1.5 border-collapse">
                        <tbody>
                          {extractRes.finishes.map((f, i) => (
                            <tr key={i} className={TR}>
                              <td className="py-1 pr-2 font-medium">{f.area}</td>
                              <td className="py-1 pr-2 text-[#666]">{f.product}</td>
                              <td className="py-1 pr-2 text-[#666]">{f.colour}</td>
                              <td className="py-1 text-[#666] text-center">{f.coats ? `${f.coats}x` : ''}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </details>
                  )}
                  {extractRes.sheetIndex && extractRes.sheetIndex.length > 0 && (
                    <details open={review.length === 0}>
                      <summary className="text-[11px] text-[#2563eb] cursor-pointer">
                        Sheet index ({extractRes.sheetIndex.filter(e => e.relevant).length} of{' '}
                        {extractRes.sheetIndex.length} sheets measured)
                      </summary>
                      <div className="mt-1.5 max-h-56 overflow-auto">
                        {extractRes.sheetIndex.map(e => (
                          <div key={e.page} className="flex gap-2 text-[10px] py-0.5"
                            style={{ color: e.relevant ? '#111' : '#999' }}>
                            <span className="w-8 shrink-0 text-right">p{e.page}</span>
                            <span className="w-14 shrink-0 font-mono">{e.sheetNo || '—'}</span>
                            <span className="flex-1 truncate">{e.title}</span>
                            <span className="text-[#666] shrink-0">{e.kind}</span>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                  {extractRes.model && (
                    <div className="text-[10px] text-[#999]">
                      Read by {extractRes.model}
                      {extractRes.usage && ` · ${Math.round(extractRes.usage.inputTokens / 1000)}k tokens in`}
                    </div>
                  )}
                </div>
              </div>
            )}
            <Field label="Site / Quoting Notes (used by AI in calculations)">
              <textarea value={siteNotes} onChange={e => setSiteNotes(e.target.value)} rows={6}
                placeholder="e.g. Walls in Dulux Antique White USA. Ceiling has water stains — stain block needed. 2 coats throughout."
                className={`${INP} resize-y leading-relaxed`} />
            </Field>
          </Card>

          <Card>
            <div className="flex justify-between items-center mb-2">
              <div className={`${CT} m-0`}>1c. Room Calculator</div>
              <button onClick={() => setRooms(r => [...r, { id: genId('rm'), name: '', w: 0, l: 0, h: 2.4, doors: 0, wins: 0 }])} className={TOOL_BTN}>
                <Plus size={12} /> Add room
              </button>
            </div>
            <div className="text-[11px] text-[#666] mb-2">
              Ceilings and walls in m², cornice and skirting in lineal metres (height defaults
              to 2.4&nbsp;m). Door and window counts are optional — each door deducts 1.89&nbsp;m²
              from the walls and 0.9&nbsp;m from the skirting, each window 1.2&nbsp;m².
            </div>
            {rooms.length > 0 && (
              <table className="w-full border-collapse text-xs mb-2">
                <thead>
                  <tr>{['Room', 'W m', 'L m', 'H m', 'Drs', 'Win', 'Ceil m²', 'Wall m²', 'Corn lm', 'Skirt lm', ''].map(h => (
                    <th key={h} className="text-left px-1.5 py-1 text-[#666] border-b border-black/[0.12] font-medium">{h}</th>
                  ))}</tr>
                </thead>
                <tbody>
                  {rooms.map(r => {
                    const t = roomTotals(r)
                    const upd = (patch: Partial<Room>) => setRooms(x => x.map(y => y.id === r.id ? { ...y, ...patch } : y))
                    return (
                      <tr key={r.id}>
                        <td className="px-1.5 py-1"><input value={r.name} onChange={e => upd({ name: e.target.value })} className="w-full px-1 py-0.5 border border-black/15 rounded text-xs" /></td>
                        {(['w', 'l', 'h'] as const).map(k => (
                          <td key={k} className="px-1.5 py-1">
                            <input type="number" step="0.1" value={r[k] || ''} onChange={e => upd({ [k]: parseFloat(e.target.value) || 0 } as Partial<Room>)}
                              className="w-14 px-1 py-0.5 border border-black/15 rounded text-xs text-right font-mono" />
                          </td>
                        ))}
                        {(['doors', 'wins'] as const).map(k => (
                          <td key={k} className="px-1.5 py-1">
                            <input type="number" min={0} step="1" value={r[k] || ''} placeholder="0"
                              onChange={e => upd({ [k]: parseInt(e.target.value) || 0 } as Partial<Room>)}
                              className="w-11 px-1 py-0.5 border border-black/15 rounded text-xs text-right font-mono" />
                          </td>
                        ))}
                        <td className="px-1.5 py-1 font-mono">{t.ceilings.toFixed(1)}</td>
                        <td className="px-1.5 py-1 font-mono">{t.walls.toFixed(1)}</td>
                        <td className="px-1.5 py-1 font-mono">{t.cornice.toFixed(1)}</td>
                        <td className="px-1.5 py-1 font-mono">{t.skirtings.toFixed(1)}</td>
                        <td className="px-1.5 py-1"><button onClick={() => setRooms(x => x.filter(y => y.id !== r.id))} className="text-[#c0392b]"><Trash2 size={12} /></button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            <div className="flex justify-between items-center gap-2 flex-wrap">
              <div className="text-xs text-[#666]">
                {rooms.length > 0 && (() => {
                  const t = roomsTotal(rooms)
                  return `Ceilings ${t.ceilings.toFixed(1)} m² · walls ${t.walls.toFixed(1)} m²`
                    + ` · cornice ${t.cornice.toFixed(1)} lm · skirting ${t.skirtings.toFixed(1)} lm`
                    + (t.deductedM2 > 0 ? ` (${t.deductedM2.toFixed(1)} m² of openings deducted)` : '')
                })()}
              </div>
              <button onClick={applyRooms} disabled={!rooms.length} className={`${BTN_P} disabled:opacity-50`}>
                <Check size={12} /> Apply to substrates
              </button>
            </div>
          </Card>

          <Card>
            <div className={CT}>1d. Other services in this quote</div>
            <div className="text-[11px] text-[#666] mb-2">
              A quote often covers more than one trade. The job stays filed as
              <b> {jobType.toLowerCase()}</b>; tick anything else in scope and the work
              programme will cover it too.
            </div>
            <div className="flex flex-wrap gap-1.5">
              {JOB_TYPES.filter(t => t !== jobType).map(t => {
                const on = extraServices.includes(t)
                return (
                  <button key={t}
                    onClick={() => setExtraServices(xs =>
                      on ? xs.filter(x => x !== t) : [...xs, t])}
                    className="text-[11px] px-2 py-1 rounded-lg border"
                    style={on
                      ? { background: '#2563eb', color: '#fff', borderColor: '#2563eb' }
                      : { background: '#f5f4f0', color: '#666', borderColor: 'rgba(0,0,0,.15)' }}>
                    {t}
                  </button>
                )
              })}
            </div>
          </Card>

          {/* ── Split the quote, before anything is measured ──
              A client who wants interior and exterior priced separately asks
              at the start, not after the quote is built. Set up here, every
              substrate measured afterwards carries the part it belongs to. */}
          <Card>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={splitOn}
                onChange={e => {
                  setSplitOn(e.target.checked)
                  if (e.target.checked && !splitParts.length) {
                    setSplitParts(presetParts(splitBy, quotedKeys(substrates), jobType, extraServices))
                  }
                }}
                className="w-4 h-4 accent-blue-600" />
              <span className={`${CT} m-0`}>Separate prices</span>
              <span className="text-[11px] font-normal normal-case text-[#666]">
                — interior, exterior, the deck: priced apart, on one quote
              </span>
            </label>

            {splitOn && (
              <div className="mt-2.5">
                <div className="text-[11px] text-[#666] mb-2">
                  Each part is priced from its own work and its own paint. Leave their
                  percentages alone and the parts come to exactly what the quote would have
                  charged undivided; give a part its own waste, contingency, overhead or
                  travel in step 7 and the quote follows the parts instead. The client gets
                  one document with each part listed and priced on its own.
                </div>

                {/*
                  Ticked, and nothing divided.
                  
                  Everything downstream is gated on there being two parts to
                  divide between, so an interior-only job on the Interior /
                  exterior preset resolves to one part and the whole feature
                  silently does nothing — the box is on, steps 3 to 7 look
                  exactly as they did, and there is no way to tell whether it
                  is broken or simply has nothing to do. It has nothing to do,
                  and now says so, with the two ways out rather than the fact
                  alone.
                */}
                {split.parts.length < 2 && (
                  <div className="mb-2 text-[11px] text-[#92400e] bg-[#fef3c7] border border-[#fcd34d] rounded-lg px-2.5 py-2">
                    <b>Nothing to divide yet.</b>{' '}
                    {Object.keys(totals).length === 0 ? (
                      <>Nothing is measured, so there is no work to split. Tick the surfaces in
                      step 2 and put their quantities in — the parts appear as you measure.</>
                    ) : (
                      <>Everything measured so far falls in one part
                      {split.parts[0]?.label ? <> ({split.parts[0].label})</> : null}, so steps 3 to 7
                      stay as one set. Either measure the work that belongs in the other part —
                      exterior surfaces, on <b>Interior / exterior</b> — or switch to{' '}
                      <b>My own parts</b> and add the parts you want to price apart.</>
                    )}
                  </div>
                )}
                <div className="flex items-center gap-1.5 mb-2 flex-wrap">
                  {([['group', 'Interior / exterior'], ['service', 'By service'], ['custom', 'My own parts']] as const)
                    .map(([b, label]) => (
                      <button key={b}
                        onClick={() => {
                          setSplitBy(b)
                          if (b !== 'custom') {
                            setSplitParts(presetParts(b, quotedKeys(substrates), jobType, extraServices))
                          }
                        }}
                        className="text-[11px] px-2 py-1 rounded-lg border"
                        style={splitBy === b
                          ? { background: '#2563eb', color: '#fff', borderColor: '#2563eb' }
                          : { background: '#f5f4f0', color: '#666', borderColor: 'rgba(0,0,0,.15)' }}>
                        {label}
                      </button>
                    ))}
                  <button onClick={() => { setSplitBy('custom'); setSplitParts(ps => [...ps, newPart(`Part ${ps.length + 1}`)]) }}
                    className="text-[11px] px-2 py-1 rounded-lg border border-dashed border-[#2563eb] text-[#2563eb] font-semibold">
                    + Add part
                  </button>
                </div>

                <div className="flex flex-col gap-1.5">
                  {splitParts.map(pt => (
                    <div key={pt.id} className="flex items-center gap-1.5 bg-[#f8f8f6] rounded-lg px-2 py-1.5">
                      <input value={pt.label}
                        onChange={e => { setSplitBy('custom'); setSplitParts(ps => ps.map(x => x.id === pt.id ? { ...x, label: e.target.value } : x)) }}
                        placeholder="Part name — what the client reads"
                        className="flex-1 min-w-[110px] px-1.5 py-1 text-[11px] bg-white border border-black/20 rounded" />
                      <span className="text-[10px] text-[#666] whitespace-nowrap">
                        {pt.keys.length} surface{pt.keys.length === 1 ? '' : 's'}
                      </span>
                      {splitParts.length > 1 && (
                        <button onClick={() => { setSplitBy('custom'); setSplitParts(ps => ps.filter(x => x.id !== pt.id)) }}
                          className="text-[#c0392b]"><Trash2 size={12} /></button>
                      )}
                    </div>
                  ))}
                </div>

                {splitParts.length > 0 && (
                  <div className="text-[11px] text-[#666] mt-2">
                    Set each surface's part as you measure it, on the list below.
                  </div>
                )}
                {/* A surface in no part is charged in no total. Said here as
                    well as at the pricing step, because this is where it is
                    created and where it can be fixed in one click. */}
                {looseKeys(splitParts, quotedKeys(substrates)).length > 0 && (
                  <div className="text-[11px] text-[#92400e] bg-[#fffbeb] border border-[#fde68a] rounded px-2 py-1.5 mt-2">
                    <b>In no part, so in no price:</b>{' '}
                    {looseKeys(splitParts, quotedKeys(substrates)).map(k => SUB_BY_KEY[k]?.label ?? k).join(', ')}.
                  </div>
                )}
              </div>
            )}
          </Card>

          <Card>
            <div className="flex justify-between items-center gap-2 flex-wrap mb-1">
              <div className={`${CT} m-0`}>2. Substrates</div>
              <button onClick={() => setAllSubs(v => !v)} className="text-[11px] text-[#2563eb]">
                {allSubs ? `Only what ${jobType.toLowerCase()} involves` : 'Show every substrate'}
              </button>
            </div>
            <div className="text-[11px] text-[#666] mb-2.5">
              Tick what's in scope, then add a line per type — pick a preset or enter your own,
              so French, solid and panel doors can be priced separately. This is the same list the
              site visit uses, so a visit's takeoff lands here unchanged. Something missing? Copy a
              row with the copy button, or add one at the end of its group — it joins your
              catalogue for good.
            </div>
            <SubstratePicker value={substrates} onChange={setSubstrates} showCoating editable highlight={highlightKey}
              mixed={isMixed}
              parts={splitOn ? splitParts : undefined}
              onAssignPart={(key, partId) => setSplitParts(ps => assignKey(ps, key, partId))}
              groups={allSubs ? undefined : serviceGroups(jobType)} />
            {Object.keys(totals).length > 0 && (
              <div className="mt-3 pt-2.5 border-t border-black/[0.12] text-[11px] text-[#666]">
                {Object.keys(totals).length} substrate{Object.keys(totals).length !== 1 ? 's' : ''} in scope ·
                {' '}{buildSubLines(substrates).length} priced line{buildSubLines(substrates).length !== 1 ? 's' : ''}
              </div>
            )}
          </Card>

          <Card>
            <div className={CT}>3. Condition and Complexity</div>
            {/* The same three questions either way. Written once and called
                twice rather than copied, so the options cannot drift apart
                between the quote's answer and a part's. */}
            {(() => {
              const fields = (v: SharedSettings, set: (f: keyof SharedSettings, x: string) => void) => (
                <div className="flex flex-col gap-2.5">
                  <Field label="Surface condition"><select value={v.prep} onChange={e => set('prep', e.target.value)} className={INP}>{PREP_OPTS.map(o => <option key={o}>{o}</option>)}</select></Field>
                  <Field label="Ceiling height"><select value={v.ceilingHeight} onChange={e => set('ceilingHeight', e.target.value)} className={INP}>{HEIGHT_OPTS.map(o => <option key={o}>{o}</option>)}</select></Field>
                  <Field label="Access complexity"><select value={v.access} onChange={e => set('access', e.target.value)} className={INP}>{ACCESS_OPTS.map(o => <option key={o}>{o}</option>)}</select></Field>
                </div>
              )
              if (!settingParts.length) {
                return fields(sharedSettings, (f, x) => {
                  if (f === 'prep') setPrep(x)
                  else if (f === 'ceilingHeight') setCeilingHeight(x)
                  else setAccess(x)
                })
              }
              return (
                <>
                  <div className="text-[11px] text-[#666] mb-2">
                    Answered per priced part. A part left alone follows the quote, so
                    changing it in one place still reaches every part that agrees with it.
                  </div>
                  <PartBlocks parts={settingParts} settings={partSettings} onReset={resetPart}
                    fields={['prep', 'ceilingHeight', 'access']}>
                    {id => fields(partSet(id), (f, x) => setPart(id, f, x))}
                  </PartBlocks>
                </>
              )
            })()}
          </Card>

          <Card>
            {/* No second column on a phone, so the site comes to the step. */}
            {(visit || railItems.length > 0) && (
              <div className="lg:hidden mb-2.5 flex flex-col gap-2.5">
                {visit && <VisitInfoPanel visit={visit} storageKey="np_quote_visit_step4" />}
                {railItems.length > 0 && (
                  <SiteMediaRail items={railItems} storageKey="np_quote_media_step4" compact />
                )}
              </div>
            )}
            <div className="flex justify-between items-center mb-1 flex-wrap gap-2">
              <div className={`${CT} m-0`}>
                4. Labour — {byQty ? 'Rates per Unit' : 'Processes & Hours'}
              </div>
              <div className="flex gap-1.5 items-center flex-wrap">
                <div className="flex border border-black/[0.18] rounded-md overflow-hidden text-[11px]">
                  {([['process', 'By process'], ['quantity', 'By quantity']] as const).map(([m, l]) => (
                    <button key={m} onClick={() => setPriceMode(m)}
                      className={`px-2.5 py-1 font-semibold ${priceMode === m ? 'bg-blue-600 text-white' : 'bg-[#f5f4f0] text-[#666]'}`}>{l}</button>
                  ))}
                </div>
                {!byQty && (
                  <div className="flex border border-black/[0.18] rounded-md overflow-hidden text-[11px]">
                    {(['hrs', 'days'] as const).map(u => (
                      <button key={u} onClick={() => setProcUnit(u)}
                        className={`px-2.5 py-1 font-semibold ${procUnit === u ? 'bg-blue-600 text-white' : 'bg-[#f5f4f0] text-[#666]'}`}>{u}</button>
                    ))}
                  </div>
                )}
                {!byQty && <>
                  <button onClick={loadWorkflow} className={TOOL_BTN}><ClipboardList size={12} /> Template</button>
                  <button onClick={aiSuggestHours} disabled={suggesting} className={`${TOOL_BTN} disabled:opacity-50`}>
                    {suggesting ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} Write the process
                  </button>
                  <button onClick={() => setProcesses(p => [...p, newStep('')])} className={TOOL_BTN}><Plus size={12} /></button>
                </>}
              </div>
            </div>
            <div className="text-[11px] text-[#666] mb-2.5">
              {byQty
                ? <>A rate per unit against each measured substrate. Rates start from the
                    production rates at your crew&apos;s average of {fmtCurrency(avgRate)}/hr — type over any of them.</>
                : <>Enter time per process step. These exact totals go into the quote — AI does not recalculate them.
                    {baselineHours > 0 && <> Production-rate baseline for your quantities: <strong>{baselineHours.toFixed(1)} hrs</strong>.</>}</>}
            </div>

            {/* What is actually being painted, beside the time being put on it.
                Pricing a step called "Second coat" means nothing without the
                area it covers. */}
            {qtyLines.length > 0 && !byQty && (
              <div className="flex flex-wrap gap-1 mb-2.5">
                {qtyLines.map(l => (
                  <span key={l.key} className="text-[10px] px-1.5 py-0.5 rounded bg-[#eef5ff] text-[#1e40af]">
                    {l.label} <b>{l.qty}</b> {l.unit}
                  </span>
                ))}
              </div>
            )}
            {/* Information, not a factor. It used to be a checkbox that scaled
                the rates below, which moved the money and left the hours and
                the day count alone. */}
            {byQty && cardKeys.length > 0 && (
              <div className="mb-2.5 px-3 py-2 bg-[#f0fdf4] border border-[#86efac] rounded-lg">
                <span className="text-[11px] text-[#166534]">
                  {cardSummary(rateCard?.current)}{' '}
                  <Link to="/rates" className="underline">See the card</Link>
                </span>
              </div>
            )}
            {byQty && calibration != null && cardKeys.length === 0 && (
              <div className="mb-2.5 px-3 py-2 bg-[#f5f4f0] border border-black/[0.12] rounded-lg">
                <span className="text-[11px] text-[#666]">
                  For reference: {jobType.toLowerCase()} has taken you{' '}
                  <b>{calibration.toFixed(2)}×</b> the standard hours
                  {serviceHistory && <> across {serviceHistory.samples} finished job{serviceHistory.samples === 1 ? '' : 's'}</>}.
                  {' '}The rates below are the standard ones — this figure does not change them.
                  {' '}<Link to="/rates" className="underline">See the numbers</Link>
                </span>
              </div>
            )}

            {byQty && (
              qtyLines.length === 0 ? (
                <div className="text-[11px] text-[#666] bg-[#fffbeb] border border-[#fbbf24] rounded-lg px-3 py-2 mb-2.5">
                  Nothing measured yet. Pricing by quantity needs quantities — tick substrates above,
                  use the room calculator, or extract them from drawings.
                </div>
              ) : (
                <div className="border border-black/[0.12] rounded-lg overflow-hidden mb-2.5">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr>{['Substrate', 'Qty', '', 'Rate $/unit', 'Cost', 'Hrs'].map(h => (
                        <th key={h} className="text-left px-2 py-1 text-[#666] border-b border-black/[0.12] font-medium">{h}</th>
                      ))}</tr>
                    </thead>
                    <tbody>
                      {qtyLines.map(l => (
                        <tr key={l.key} className={TR}>
                          <td className="px-2 py-1">{l.label}</td>
                          <td className="px-2 py-1 font-mono text-right">{l.qty}</td>
                          <td className="px-2 py-1 text-[10px] text-[#666]">{l.unit}</td>
                          <td className="px-2 py-1">
                            <input type="number" min={0} step="0.01" value={unitRates[l.key] ?? ''}
                              placeholder={String(defaultUnitRate(l.key))}
                              onChange={e => {
                                const v = e.target.value
                                setUnitRates(r => {
                                  const n = { ...r }
                                  if (v === '') delete n[l.key]; else n[l.key] = parseFloat(v) || 0
                                  return n
                                })
                              }}
                              className="w-20 px-1 py-0.5 border border-black/15 rounded text-xs text-right font-mono" />
                          </td>
                          <td className="px-2 py-1 font-mono text-right">{fmtCurrency(l.cost)}</td>
                          <td className="px-2 py-1 font-mono text-right text-[#666]">{l.hours.toFixed(1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="flex justify-between items-center px-2 py-1.5 bg-[#f5f4f0] text-xs font-bold">
                    <span>{qtyLines.length} substrate{qtyLines.length === 1 ? '' : 's'}</span>
                    <span>{qtyHours.toFixed(1)} hrs · {fmtCurrency(qtyCost)} ex GST</span>
                  </div>
                  {Object.keys(unitRates).length > 0 && (
                    <button onClick={() => setUnitRates({})}
                      className="w-full text-[10px] text-[#2563eb] py-1 border-t border-black/[0.08]">
                      Reset {Object.keys(unitRates).length} edited rate{Object.keys(unitRates).length === 1 ? '' : 's'}
                    </button>
                  )}
                </div>
              )
            )}

            <div className="flex gap-2 mb-2.5 flex-wrap">
              {/* Application method used to live here as one setting for the
                  whole quote, while every substrate already carries its own in
                  its coat settings. Two places to say the same thing, and the
                  per-substrate one is the one that prices the paint. */}
              <div className="flex-1 min-w-[120px]">
                <label className="block text-[10px] uppercase font-bold text-[#666] mb-1">Coats</label>
                <select value={coats} onChange={e => changeCoats(e.target.value)} className={INP}>
                  {['1', '2', '3'].map(c => <option key={c} value={c}>{c} coat{c !== '1' ? 's' : ''}</option>)}
                </select>
              </div>
            </div>

            {newBuildNote && (
              <div className="flex items-center gap-2 bg-[#1d4ed8] text-white rounded-lg px-3.5 py-2 mb-2.5 text-xs font-semibold">
                <Check size={13} /> New build defaults applied — 1 coat Acrylic undercoat (Spray) set on every substrate.
              </div>
            )}

            {/* V16 wf-panel — the template, one programme per priced part when split */}
            {(splitting ? shownParts.length > 0 : !!JOB_WORKFLOWS[jobType]) && (
              <div className="border border-black/10 rounded-lg overflow-hidden mb-2.5">
                <button onClick={() => setWfOpen(o => !o)}
                  className="w-full flex items-center justify-between px-3 py-2 bg-[#f5f4f0] text-left">
                  <span className="text-xs font-bold text-[#2563eb] flex items-center gap-1.5">
                    <ListChecks size={13} />
                    {splitting
                      ? `Workflow Templates — ${shownParts.length} parts`
                      : `Workflow Template — ${jobType}`}
                  </span>
                  <span className="text-[11px] text-[#666]">{wfOpen ? '▴ Hide' : '▾ Show'}</span>
                </button>
                {wfOpen && (
                  <div className="px-3 py-2.5">
                    {splitting ? (
                      <div className="flex flex-col gap-2.5">
                        {shownParts.map(pt => (
                          <div key={pt.id} className="rounded-lg border border-gray-200 bg-[#fafaf8] p-2.5">
                            <div className="flex items-center gap-2 mb-2 flex-wrap">
                              <span className="text-[12px] font-bold text-gray-900">{pt.label}</span>
                              <select value={workflowOf(pt)}
                                onChange={e => setPartWf(pt.id, e.target.value)}
                                title="The workflow this part runs"
                                className="text-[11px] px-1.5 py-0.5 border border-gray-300 rounded bg-white focus:outline-none">
                                {WORKFLOW_TYPES.map(t => <option key={t}>{t}</option>)}
                              </select>
                              {!partWorkflow[pt.id] && (
                                <span className="text-[10px] text-gray-500">chosen from its surfaces</span>
                              )}
                            </div>
                            {wfBody(workflowOf(pt), partScope(pt.id))}
                          </div>
                        ))}
                      </div>
                    ) : wfBody(jobType, '')}
                    <button onClick={loadWorkflow} className={`${BTN_P} w-full justify-center mt-2.5`}>
                      <Download size={13} /> Load Process Steps
                    </button>
                    {/* What loading will leave out, said before it is pressed —
                        the surprise is a missing step, not an extra one. */}
                    <div className="text-[11px] text-[#666] mt-1.5">
                      {scopeNow.size === 0
                        ? 'Nothing is measured yet, so the whole programme loads. Measure the '
                          + 'substrates first and only the phases they call for are loaded.'
                        : 'Only the phases this quote’s surfaces call for are loaded — '
                          + 'no Roof step on a job with no roof measured. Site set up, undercoat, '
                          + 'touch ups and clean up always load.'}
                      {unmeasured.length > 0 && (
                        <span className="block text-[#92400e] mt-1">
                          Ticked but not measured, so nothing loads for {unmeasured.length === 1
                            ? 'it' : 'them'}: {unmeasured.join(', ')}.
                        </span>
                      )}
                    </div>
                    {splitting && (
                      <div className="text-[11px] text-[#92400e] bg-[#fffbeb] border border-[#fbbf24] rounded-lg px-2.5 py-1.5 mt-2">
                        Loading replaces the step list with every part's programme, each step already pinned to its part.
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {!byQty && procNotes && (
              <div className="text-[11px] text-[#166534] bg-[#f0fdf4] border border-[#86efac] rounded-lg px-3 py-2 mb-2.5">
                {procNotes}
              </div>
            )}

            {!byQty && (processes.length === 0 ? (
              <div className="text-[#666] text-xs py-1.5">
                <b>Write the process</b> builds the programme from the services and the
                substrates in scope — every service gets its own phases, sequenced the way
                the work actually happens. It does not guess at times; you put those in.
                <b>Template</b> loads the fixed steps for this job type instead.
              </div>
            ) : (
              <div className="flex flex-col gap-1.5 mb-2.5">
                {processGroups.map(g => (
                <div key={g.key} className={g.label ? 'rounded-lg border border-gray-200 bg-[#fafaf8] p-2 flex flex-col gap-1.5' : 'flex flex-col gap-1.5'}>
                  {g.label && (
                    <div className="text-[11px] font-bold text-gray-900">
                      {g.label}
                      <span className="font-normal text-[#666]"> · {g.rows.length} step{g.rows.length !== 1 ? 's' : ''}</span>
                    </div>
                  )}
                {g.rows.map(({ p, i }) => (
                  <div key={p.id} className="flex items-center gap-1.5">
                    <div className="flex flex-col">
                      <button onClick={() => setProcesses(x => { const n = [...x]; if (i > 0) { [n[i - 1], n[i]] = [n[i], n[i - 1]] } return n })}
                        className="text-[#666] hover:text-gray-900 leading-none"><ArrowUp size={11} /></button>
                      <button onClick={() => setProcesses(x => { const n = [...x]; if (i < n.length - 1) { [n[i + 1], n[i]] = [n[i], n[i + 1]] } return n })}
                        className="text-[#666] hover:text-gray-900 leading-none"><ArrowDown size={11} /></button>
                    </div>
                    <input value={p.name} placeholder="Process step"
                      onChange={e => setProcesses(x => x.map(y => y.id === p.id ? { ...y, name: e.target.value } : y))}
                      className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-white border border-black/20 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500" />
                    <div className="flex items-center gap-1 shrink-0" title="Painters on this step">
                      <Users size={12} className="text-[#666]" />
                      <input type="number" min={1} step={1} value={p.np || painters.length}
                        onChange={e => setProcesses(x => x.map(y => y.id === p.id ? { ...y, np: Math.max(1, parseInt(e.target.value) || 1) } : y))}
                        className="w-10 px-1 py-1.5 text-center text-xs bg-white border border-black/20 rounded-lg focus:outline-none" />
                    </div>
                    <input type="number" step="0.5" min={0}
                      value={procUnit === 'days' ? (p.hours ? (p.hours / rates.hpd).toFixed(2).replace(/\.?0+$/, '') : '') : (p.hours || '')}
                      onChange={e => {
                        const v = parseFloat(e.target.value) || 0
                        setProcesses(x => x.map(y => y.id === p.id ? { ...y, hours: procUnit === 'days' ? v * rates.hpd : v } : y))
                      }}
                      className="w-16 px-1.5 py-1.5 text-right font-mono text-xs bg-white border border-black/20 rounded-lg focus:outline-none" />
                    <span className="text-[10px] text-[#999] w-7">{procUnit}</span>
                    <span className="text-[11px] font-semibold text-[#2563eb] w-16 text-right">
                      {p.hours > 0 ? fmtCurrency(stepCost(p)) : '—'}</span>
                    {/* Which part carries this step, set where you are reading
                        it. The same pin exists in the split panel under Cost
                        Adjustments, but that only appears once an estimate has
                        been generated — so the programme was divided on screen
                        here with no way to change the division from here. */}
                    {splitting && (
                      <select value={p.part ?? ''} title="Which part carries this step"
                        onChange={e => setProcesses(x => x.map(y => y.id === p.id
                          ? { ...y, part: e.target.value || undefined } : y))}
                        className="w-28 px-1 py-1.5 text-[11px] bg-white border border-black/20 rounded-lg focus:outline-none">
                        <option value="">{autoLandLabel(p)}</option>
                        {shownParts.map(pt => <option key={pt.id} value={pt.id}>{pt.label}</option>)}
                      </select>
                    )}
                    <button onClick={() => setProcesses(x => x.filter(y => y.id !== p.id))} className="text-[#c0392b]"><Trash2 size={12} /></button>
                  </div>
                ))}
                </div>
                ))}
              </div>
            ))}

            {totalHours > 0 && (
              <div className="grid grid-cols-3 gap-2 px-3 py-2.5 bg-[#f5f4f0] rounded-lg">
                {([['Total Hours', totalHours.toFixed(1)], ['Labour ex GST', fmtCurrency(labourCost)], ['Est. Days', days.toFixed(1)]] as [string, string][]).map(([l, v], i) => (
                  <div key={l}>
                    <div className="text-[10px] text-[#666] font-semibold uppercase mb-0.5">{l}</div>
                    <div className="text-base font-bold" style={i === 1 ? { color: '#2563eb' } : undefined}>{v}</div>
                  </div>
                ))}
              </div>
            )}
          </Card>



          <Card>
            <div className={CT}>6. Painters and Logistics</div>
            <div className="flex flex-col gap-2.5">
              <Field label="Painters">
                <div className="flex items-center gap-2 mb-2">
                  <input type="number" min={1} max={10} value={painters.length}
                    onChange={e => {
                      const n = Math.max(1, Math.min(10, parseInt(e.target.value) || 1))
                      setPainters(p => n > p.length
                        ? [...p, ...Array.from({ length: n - p.length }, (_, i) => ({ id: genId('p'), name: `Painter ${p.length + i + 1}`, role: 'Standard', rate: rates.standard }))]
                        : p.slice(0, n))
                    }}
                    className="w-16 px-2 py-1.5 text-[13px] bg-white border border-black/20 rounded-lg focus:outline-none" />
                  <span className="text-xs text-[#666]">painters · combined ${rateSum}/hr</span>
                </div>
                {painters.map(p => (
                  <div key={p.id} className="flex items-center gap-2 mb-1.5 flex-wrap">
                    <input value={p.name} onChange={e => setPainters(x => x.map(y => y.id === p.id ? { ...y, name: e.target.value } : y))}
                      className="flex-1 min-w-[90px] px-2 py-1.5 text-xs bg-white border border-black/20 rounded-lg focus:outline-none" />
                    {/* V16: picking a role refills the rate from your settings; Custom leaves it alone */}
                    <select value={p.role ?? 'Standard'}
                      onChange={e => setPainters(x => x.map(y => {
                        if (y.id !== p.id) return y
                        const role = e.target.value
                        const rate = role === 'Lead' ? rates.lead
                          : role === 'Subcontractor' ? rates.sub
                          : role === 'Standard' ? rates.standard : y.rate
                        return { ...y, role, rate }
                      }))}
                      className="px-2 py-1.5 text-xs bg-white border border-black/20 rounded-lg focus:outline-none">
                      {PAINTER_ROLES.map(r => <option key={r}>{r}</option>)}
                    </select>
                    <span className="text-xs text-[#666]">$</span>
                    <input type="number" value={p.rate}
                      onChange={e => setPainters(x => x.map(y => y.id === p.id ? { ...y, rate: parseFloat(e.target.value) || 0 } : y))}
                      className="w-20 px-2 py-1.5 text-right font-mono text-xs bg-white border border-black/20 rounded-lg focus:outline-none" />
                    <span className="text-[10px] text-[#999]">/hr</span>
                  </div>
                ))}
              </Field>
              <Field label="Travel one way km">
                <input type="number" value={travelKm} onChange={e => setTravelKm(e.target.value)} placeholder="e.g. 25" className={INP} />
              </Field>
              <Field label="Site visit notes">
                <textarea value={logisticsNotes} onChange={e => setLogisticsNotes(e.target.value)} rows={3}
                  placeholder="e.g. Premium finish, oil-based previously used, morning access only…" className={`${INP} resize-y`} />
              </Field>
            </div>

            {/* The crew above is who they are and what they cost — one crew,
                one set of rates. What differs per part is how many of them are
                on that part's work: two inside while four are on the scaffold.
                Equipment is already set against a part on its own row below. */}
            {settingParts.length > 0 && (
              <div className="mt-3 pt-3 border-t border-gray-100">
                <div className="text-[11px] text-[#666] mb-2">
                  Per part. A step whose surfaces all sit in one part is costed at that
                  part's crew; one that straddles them keeps the quote's {painters.length}.
                </div>
                <PartBlocks parts={settingParts} settings={partSettings} onReset={resetPart}
                  fields={['painters', 'logisticsNotes']}>
                  {id => {
                    const v = partSet(id)
                    const own = partSettings[id] ?? {}
                    return (
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center gap-2">
                          <label className="text-[10px] uppercase font-bold text-[#666]">Painters</label>
                          <input type="number" min={1} max={10}
                            value={own.painters === undefined ? '' : v.painters}
                            placeholder={String(painters.length)}
                            onChange={e => setPart(id, 'painters',
                              e.target.value === '' ? '' : Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
                            className="w-16 px-2 py-1.5 text-[13px] bg-white border border-black/20 rounded-lg focus:outline-none" />
                          {own.painters === undefined && (
                            <span className="text-[10px] text-[#999]">the quote's {painters.length}</span>
                          )}
                        </div>
                        <textarea rows={2}
                          value={own.logisticsNotes ?? ''}
                          onChange={e => setPart(id, 'logisticsNotes', e.target.value)}
                          placeholder="Notes for this part only — e.g. scaffold up three weeks, rear access only"
                          className={`${INP} resize-y`} />
                      </div>
                    )
                  }}
                </PartBlocks>
              </div>
            )}
          </Card>

        </div>

        {/* RIGHT */}
        {/* Stretched to the row rather than to its own content: the grid is
            items-start, so this column ended where the scope panel ended, and
            a sticky child can only travel as far as its parent goes. That is
            why the rail scrolled away somewhere around step 3 — exactly where
            it starts being wanted. */}
        <div className="lg:self-stretch">
          {/* The site visit, beside the steps and following them down: the
              areas as they were measured, their condition, and every note
              dictated on site. It reached the builder as one flattened
              paragraph in a textarea, which is not something you can price
              from. Capped to the screen and scrolling inside itself, since a
              pinned panel taller than the screen has a bottom nobody can
              reach. */}
          {(visit || railItems.length > 0) && (
            <div className="hidden lg:flex flex-col gap-2.5 sticky top-2 z-20 mb-3.5 max-h-[calc(100vh-1rem)] overflow-y-auto">
              {visit && <VisitInfoPanel visit={visit} storageKey="np_quote_visit_panel" />}
              {railItems.length > 0 && (
                <SiteMediaRail items={railItems} onAdd={addScopePhotos} storageKey="np_quote_media_rail" />
              )}
            </div>
          )}
        </div>
      </div>

      {/* The seam between the two halves. Under both columns rather than at
          the foot of the left one: it acts on everything above it, the site
          included, and what it produces opens directly beneath it. */}
      <button onClick={runQuote} disabled={genBusy}
        className="w-full flex items-center justify-center gap-2 px-3 py-3 mt-3.5 text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50">
        {genBusy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
        {genBusy ? 'Generating estimate…' : 'Generate Quote Estimate'}
      </button>

      {/* Everything the quote turns into — the scope as read, the estimate,
          the breakdown — runs the full width below both columns. It used to
          share the right-hand column with the site, so the two halves of the
          work were in one narrow strip and the evidence was pushed off the
          screen by the output. */}
      <div className="mt-1">
            <div className="flex gap-1 p-1 mb-3.5 bg-[#f5f4f0] rounded-xl">
              {([['scope', `Scope${scopeStat.items ? ` (${scopeStat.items})` : ''}`],
                 ['estimate', 'Estimate']] as const).map(([id, label]) => (
                <button key={id} onClick={() => setRightTab(id)}
                  className={`flex-1 py-2 text-[13px] font-semibold rounded-lg transition-colors ${
                    rightTab === id ? 'bg-white shadow-sm text-gray-900' : 'text-[#666]'}`}>
                  {label}
                  {id === 'scope' && scopeStat.errors > 0 && <span className="ml-1.5 text-[#c0392b]">●</span>}
                </button>
              ))}
            </div>

            {rightTab === 'scope' ? (
              <div className="hidden lg:block">
                <ScopePanel
                  items={scopeItems}
                  photos={scopePhotos}
                  sheetIndex={extractRes?.sheetIndex}
                  scopeNotes={extractRes?.scopeNotes}
                  onQty={(k, id, qty) => patchSubLine(k, id, { qty })}
                  onExclude={excludeSubstrate}
                  onDeleteLine={deleteSubLine}
                  onReveal={revealSubstrate}
                  onTogglePhoto={togglePhotoLink}
                  onAddPhotos={addScopePhotos}
                />
              </div>
            ) : (
              <>
              <Card className="min-h-[300px]">
                <div className={CT}>Quote Estimate</div>
                {genErr && <div className="text-xs text-[#c0392b] bg-[#fef2f2] rounded-lg px-3 py-2 mb-2.5">{genErr}</div>}
                {estimate ? (
                  <div className="text-[13px] leading-relaxed" dangerouslySetInnerHTML={{ __html: renderEstimate(estimate) }} />
                ) : !genErr && (
                  <div className="text-center py-10 text-[#666]">
                    <Sparkles size={36} className="mx-auto mb-3 opacity-25" />
                    Fill in the substrates and details, then click Generate
                  </div>
                )}
              </Card>

              {estimate && (
                <>
                  <Card>
                    <div className={CT}>Cost Adjustments</div>
                    <div className="text-xs text-[#666] mb-3">
                      Base costs come from the estimate above. Adjustments apply live and set the quoted price.
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 mb-3">
                      {([
                        ['Labour ex GST ($)', adjLab, setAdjLab, ''],
                        ['Materials ex GST ($)', adjMat, setAdjMat, ''],
                        ['Waste %', waste, setWaste, 'on materials'],
                        ['Contingency %', contingency, setContingency, 'on labour'],
                        ['Overhead %', overheadPct, setOverheadPct, 'on subtotal'],
                        ['Buffer days', bufDays, setBufDays, ''],
                        ['Buffer hours', bufHrs, setBufHrs, ''],
                        ['Travel expenses ($)', travelCost, setTravelCost, 'ex GST'],
                      ] as [string, number, (n: number) => void, string][]).map(([label, val, set, hint]) => (
                        <div key={label}>
                          <label className="block text-[10px] uppercase font-bold text-[#666] mb-1">
                            {label} {hint && <span className="font-normal normal-case">({hint})</span>}
                          </label>
                          <input type="number" min={0} value={val || ''} placeholder="0"
                            onChange={e => set(parseFloat(e.target.value) || 0)} className={INP} />
                        </div>
                      ))}
                    </div>

                    {/* The four that reach each part's own arithmetic. Labour,
                        materials and the buffers stay the quote's: they are the
                        figures the parts are apportioned FROM, so setting them
                        per part would be setting the same number twice. */}
                    {settingParts.length > 0 && (
                      <div className="mb-3">
                        <div className="text-[11px] text-[#666] mb-2">
                          Per part, where a part differs. An exterior on scaffold for three weeks
                          carries more contingency than the inside of the same house. A part left
                          alone follows the quote above — and once a part sets its own, the quoted
                          total is the sum of the parts rather than the figure at the top.
                        </div>
                        <PartBlocks parts={settingParts} settings={partSettings} onReset={resetPart}
                          fields={['waste', 'contingency', 'overheadPct', 'travelCost']}>
                          {id => {
                            const v = partSet(id)
                            const own = partSettings[id] ?? {}
                            return (
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                {([
                                  ['Waste %', 'waste', v.waste, 'on materials'],
                                  ['Contingency %', 'contingency', v.contingency, 'on labour'],
                                  ['Overhead %', 'overheadPct', v.overheadPct, 'on subtotal'],
                                  ['Travel $', 'travelCost', v.travelCost, 'ex GST'],
                                ] as [string, keyof SharedSettings, number, string][]).map(([label, field, val, hint]) => (
                                  <div key={field}>
                                    <label className="block text-[10px] uppercase font-bold text-[#666] mb-1">
                                      {label}
                                      {(own as any)[field] === undefined && (
                                        <span className="font-normal normal-case text-[#999]"> · quote's</span>
                                      )}
                                    </label>
                                    {/* Empty means "as the quote says", which is why the
                                        field is cleared rather than sent 0 — a 0 here is a
                                        decision that this part carries none. */}
                                    <input type="number" min={0}
                                      value={(own as any)[field] === undefined ? '' : val}
                                      placeholder={String(val)} title={hint}
                                      onChange={e => setPart(id, field,
                                        e.target.value === '' ? '' : (parseFloat(e.target.value) || 0))}
                                      className={INP} />
                                  </div>
                                ))}
                              </div>
                            )
                          }}
                        </PartBlocks>
                      </div>
                    )}
                    {/* ── Split into priced parts ── */}
                    <div className="mb-3 border border-black/[0.12] rounded-lg overflow-hidden">
                      <label className="flex items-center gap-2 px-3 py-2 bg-[#f5f4f0] cursor-pointer">
                        <input type="checkbox" checked={splitOn}
                          onChange={e => {
                            setSplitOn(e.target.checked)
                            // Seed from the preset on the way in, so the parts
                            // are editable from the first click.
                            if (e.target.checked && !splitParts.length) {
                              setSplitParts(presetParts(splitBy, quotedKeys(substrates), jobType, extraServices))
                            }
                          }}
                          className="w-4 h-4 accent-blue-600" />
                        <span className="text-[11px] font-bold uppercase tracking-wide">
                          Split into priced parts
                        </span>
                        <span className="text-[10px] font-normal normal-case text-[#666]">
                          — separate prices for interior, exterior, the deck, on one quote
                        </span>
                      </label>

                      {splitOn && (
                        <div className="px-3 py-2.5">
                          <div className="flex items-center gap-2 mb-2 flex-wrap">
                            {(['group', 'service', 'custom'] as SplitBy[]).map(b => (
                              <button key={b}
                                onClick={() => {
                                  setSplitBy(b)
                                  if (b !== 'custom') {
                                    setSplitParts(presetParts(b, quotedKeys(substrates), jobType, extraServices))
                                  }
                                }}
                                className={`text-[11px] px-2.5 py-1 rounded-lg border ${splitBy === b
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : 'bg-white border-black/[0.15] hover:bg-[#f5f4f0]'}`}>
                                {b === 'group' ? 'By area' : b === 'service' ? 'By service' : 'My own'}
                              </button>
                            ))}
                            <button onClick={() => setSplitParts(p => [...p, newPart()])}
                              className="text-[11px] px-2 py-1 rounded-lg bg-white border border-black/[0.15] hover:bg-[#f5f4f0]">
                              + Part
                            </button>
                            {/* Seeded from how they are currently apportioned, so
                                turning this on changes nothing until you edit it. */}
                            <button
                              onClick={() => setConsByPart(consIndividual
                                ? {}
                                : Object.fromEntries(split.parts.map(x => {
                                    const direct = split.labour + split.materials
                                    const mine = x.labour + x.materials
                                    const share = direct > 0 ? mine / direct : 1 / split.parts.length
                                    return [x.id, Math.round(consTotal * share)]
                                  })))}
                              className="text-[11px] px-2 py-1 rounded-lg bg-white border border-black/[0.15] hover:bg-[#f5f4f0]">
                              {consIndividual ? 'Share consumables again' : 'Consumables per part'}
                            </button>
                          </div>

                          {shownParts.map((part, i) => (
                            <div key={part.id} className="border border-black/[0.1] rounded-lg p-2 mb-1.5">
                              <div className="flex items-center gap-2 mb-1">
                                <input value={part.label}
                                  onChange={e => setSplitParts(ps => ps.map(x =>
                                    x.id === part.id ? { ...x, label: e.target.value } : x))}
                                  className="flex-1 text-[12px] font-semibold px-1.5 py-0.5 border border-black/[0.12] rounded" />
                                <span className="text-[13px] font-bold font-mono whitespace-nowrap"
                                  title={`Labour ${fmtCurrency(part.labour)} · materials ${fmtCurrency(part.materials)} · overhead and travel ${fmtCurrency(part.shared)}`}>
                                  {fmtCurrency(part.total)}
                                </span>
                                <button onClick={() => setSplitParts(ps => ps.filter(x => x.id !== part.id))}
                                  title="Remove this part — its substrates go back to unassigned"
                                  className="text-[#c0392b]"><X size={12} /></button>
                              </div>
                              <div className="flex items-center gap-2 flex-wrap mb-1">
                                <span className="text-[10px] text-[#666] tabular-nums">
                                  Labour {fmtCurrency(part.labour)} · materials {fmtCurrency(part.materials)}
                                  {part.shared > 0 && <> · overhead and travel {fmtCurrency(part.shared)}</>}
                                </span>
                                <label className="flex items-center gap-1 ml-auto text-[10px] text-[#666]">
                                  Consumables $
                                  <input type="number" min={0} step="10"
                                    value={consByPart[part.id] ?? ''}
                                    placeholder={consIndividual ? '0' : 'shared'}
                                    title="Masking a deck costs nothing like masking an interior. Set it here and this group carries its own."
                                    onChange={e => {
                                      const v = e.target.value
                                      setConsByPart(c => {
                                        const n = { ...c }
                                        if (v === '') delete n[part.id]
                                        else n[part.id] = parseFloat(v) || 0
                                        return n
                                      })
                                    }}
                                    className="w-16 px-1 py-0.5 border border-black/[0.15] rounded text-right tabular-nums" />
                                </label>
                              </div>
                              <div className="flex flex-wrap gap-1">
                                {part.keys.map(k => (
                                  <button key={k}
                                    title={i + 1 < split.parts.length ? 'Move to the next part' : 'Move to the first part'}
                                    onClick={() => {
                                      const to = split.parts[(i + 1) % split.parts.length]
                                      setSplitParts(ps => ps.map(x =>
                                        x.id === part.id ? { ...x, keys: x.keys.filter(y => y !== k) }
                                          : x.id === to.id ? { ...x, keys: [...x.keys, k] } : x))
                                    }}
                                    className="text-[10px] px-1.5 py-0.5 rounded bg-[#eef5ff] text-[#1e40af] hover:bg-[#dbeafe]">
                                    {SUB_BY_KEY[k]?.label ?? k}
                                  </button>
                                ))}
                                {!part.keys.length && (
                                  <span className="text-[10px] text-[#666]">
                                    Nothing in this part, so it prices at nothing.
                                  </span>
                                )}
                              </div>

                              {/* What this part's materials money actually buys.
                                  The exterior may be bought three weeks after
                                  the interior is finished, and a client who
                                  drops a part wants to know what comes off
                                  with it. */}
                              {(materials.rows.length > 0 || (extraMatByPart[part.id] ?? 0) > 0) && (
                                <div className="mt-1.5 border-t border-black/[0.06] pt-1.5">
                                  <div className="text-[10px] font-semibold text-[#666] uppercase tracking-wide mb-0.5">
                                    Paint for this part
                                  </div>
                                  <div className="flex flex-col gap-0.5">
                                    {(partPaint.byPart[part.id] ?? []).map(pp => (
                                      <div key={pp.product} className="flex items-baseline gap-2 text-[10px]">
                                        <span className="flex-1 text-[#333]">
                                          {paintLine(pp)}
                                          {pp.pinned && (
                                            <button
                                              title="Allocated to this part by hand — put it back on its surfaces"
                                              onClick={() => setMatPins(ps => {
                                                const n = { ...ps }; delete n[pp.product]; return n
                                              })}
                                              className="ml-1 px-1 rounded bg-[#eef5ff] text-[#1e40af] hover:bg-[#dbeafe]">
                                              all of it ×
                                            </button>
                                          )}
                                        </span>
                                        <span className="tabular-nums text-[#666]">{fmtCurrency(pp.cost)}</span>
                                      </div>
                                    ))}
                                    {!(partPaint.byPart[part.id] ?? []).length && (
                                      <div className="text-[10px] text-[#666]">No paint priced against it.</div>
                                    )}
                                  </div>
                                  {/* A tin bought for one part of the job belongs
                                      to it whole, whichever surfaces it went on.
                                      Pinning moves the money between parts; it
                                      never changes what the quote charges. */}
                                  {materials.rows.length > 0 && (
                                    <select value="" onChange={e => {
                                      const product = e.target.value
                                      if (product) setMatPins(ps => ({ ...ps, [product]: part.id }))
                                    }}
                                      className="mt-1 w-full px-1 py-0.5 text-[10px] border border-black/[0.15] rounded bg-white text-[#666]">
                                      <option value="">Allocate a whole product to this part…</option>
                                      {materials.rows.map(r => (
                                        <option key={r.product} value={r.product}
                                          disabled={matPins[r.product] === part.id}>
                                          {r.product} — {fmtCurrency(r.cost)}
                                          {matPins[r.product] === part.id ? ' (already)' : ''}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>
                              )}

                              {/* Hire and extra materials. A scaffold is the
                                  exterior's whether or not it touched a
                                  surface, so it is pinned by hand or shared
                                  across the parts by cost — there is no
                                  surface to work it out from. */}
                              {pinnable.length > 0 && (
                                <div className="mt-1.5 border-t border-black/[0.06] pt-1.5">
                                  <div className="text-[10px] font-semibold text-[#666] uppercase tracking-wide mb-0.5">
                                    Hire and extras on this part
                                  </div>
                                  <div className="flex flex-col gap-0.5">
                                    {pinnable.filter(r => r.part === part.id).map(r => (
                                      <div key={r.kind + r.id} className="flex items-baseline gap-2 text-[10px]">
                                        <span className="flex-1 text-[#333]">
                                          {pinLabel(r)}
                                          <button
                                            title="Share this across every part instead"
                                            onClick={() => setRowPart(r, undefined)}
                                            className="ml-1 px-1 rounded bg-[#eef5ff] text-[#1e40af] hover:bg-[#dbeafe]">
                                            all of it ×
                                          </button>
                                        </span>
                                        <span className="tabular-nums text-[#666]">{fmtCurrency(r.cost || 0)}</span>
                                      </div>
                                    ))}
                                    {!pinnable.some(r => r.part === part.id) && (
                                      <div className="text-[10px] text-[#666]">
                                        Nothing of its own — hire and extras are shared across the parts by cost.
                                      </div>
                                    )}
                                  </div>
                                  {pinnable.some(r => r.part !== part.id) && (
                                    <select value="" onChange={e => {
                                      const hit = pinnable.find(r => r.kind + r.id === e.target.value)
                                      if (hit) setRowPart(hit, part.id)
                                    }}
                                      className="mt-1 w-full px-1 py-0.5 text-[10px] border border-black/[0.15] rounded bg-white text-[#666]">
                                      <option value="">Allocate hire or an extra to this part…</option>
                                      {pinnable.filter(r => r.part !== part.id).map(r => (
                                        <option key={r.kind + r.id} value={r.kind + r.id}>
                                          {pinLabel(r)} — {fmtCurrency(r.cost || 0)}
                                          {r.part ? ' (on another part)' : ''}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                  {(consByPart[part.id] ?? 0) > 0 && (
                                    <div className="text-[10px] text-[#666] mt-0.5">
                                      Plus {fmtCurrency(consByPart[part.id])} of consumables, set in the
                                      box above.
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          ))}

                          {/* Paint on surfaces that are in no part. It is in the
                              quote's materials figure and in nobody's price. */}
                          {partPaint.unassigned.length > 0 && (
                            <div className="border border-[#fbbf24] bg-[#fffbeb] rounded-lg p-2 mb-1.5">
                              <div className="text-[10px] font-semibold text-[#92400e] mb-0.5">
                                {fmtCurrency(partPaintTotal(partPaint.unassigned))} of paint is on surfaces
                                in no part, so no part is charging for it
                              </div>
                              <div className="text-[10px] text-[#92400e]">
                                {partPaint.unassigned.map(paintLine).join(' · ')}
                              </div>
                            </div>
                          )}

                          {/* Which part each step's labour belongs to.
                              Only in process mode: in quantity mode the labour
                              comes from the surfaces and there are no steps. */}
                          {!byQty && processes.length > 0 && shownParts.length > 1 && (
                            <div className="border border-black/[0.1] rounded-lg p-2 mb-1.5">
                              <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                                <span className="text-[11px] font-semibold">Labour steps</span>
                                <span className="text-[10px] text-[#666]">
                                  Masking and set-up paint nothing, so they spread across every part
                                  until you say whose they are.
                                </span>
                                {processes.some(x => x.service) && (
                                  <button
                                    title="Every step tagged with a service goes to the part of the same name"
                                    onClick={() => setProcesses(ps => ps.map(x => {
                                      const match = shownParts.find(pt =>
                                        x.service && pt.label.toLowerCase().includes(x.service.toLowerCase()))
                                      return match ? { ...x, part: match.id } : x
                                    }))}
                                    className="ml-auto text-[10px] px-2 py-0.5 rounded-lg bg-white border border-black/[0.15] hover:bg-[#f5f4f0]">
                                    Assign by service
                                  </button>
                                )}
                                {processes.some(x => x.part) && (
                                  <button onClick={() => setProcesses(ps => ps.map(x => ({ ...x, part: undefined })))}
                                    className="text-[10px] px-2 py-0.5 rounded-lg bg-white border border-black/[0.15] hover:bg-[#f5f4f0]">
                                    Clear
                                  </button>
                                )}
                              </div>
                              {processes.filter(x => (x.hours || 0) > 0).map(x => {
                                const auto = autoLandsOn(x, shownParts, quotedKeys(substrates))
                                return (
                                  <div key={x.id} className="flex items-center gap-2 py-0.5 text-[10.5px]">
                                    <span className="flex-1 truncate" title={x.name}>{x.name}</span>
                                    <span className="text-[#666] tabular-nums whitespace-nowrap">
                                      {(x.hours || 0).toFixed(1)}h · {fmtCurrency(stepLabour(x, avgRate, painters.length))}
                                    </span>
                                    <select value={x.part ?? ''}
                                      onChange={e => setProcesses(ps => ps.map(y =>
                                        y.id === x.id ? { ...y, part: e.target.value || undefined } : y))}
                                      className={`w-[140px] px-1 py-0.5 border rounded text-[10.5px] ${
                                        x.part ? 'border-[#2563eb] text-[#1e40af]' : 'border-black/[0.15]'}`}>
                                      <option value="">
                                        {auto.spread ? 'Auto — spread' : `Auto — ${auto.part?.label ?? ''}`}
                                      </option>
                                      {shownParts.map(pt => <option key={pt.id} value={pt.id}>{pt.label}</option>)}
                                    </select>
                                  </div>
                                )
                              })}
                            </div>
                          )}

                          {split.unassigned.length > 0 && (
                            <div className="text-[10.5px] text-[#991b1b] bg-[#fee2e2] border border-[#fca5a5] rounded px-2 py-1 mb-1.5">
                              <b>Not in any part:</b>{' '}
                              {split.unassigned.map(k => SUB_BY_KEY[k]?.label ?? k).join(', ')}.
                              Because each part is priced from its own substrates, these are in no
                              price at all — put them in a part or the quote is short.
                            </div>
                          )}

                          <div className="text-[11px] font-semibold text-[#166534] tabular-nums">
                            {shownParts.length} part{shownParts.length === 1 ? '' : 's'} ·{' '}
                            {fmtCurrency(shownParts.reduce((t, p) => t + p.total, 0))}
                            <span className="font-normal text-[#666]">
                              {' '}— labour {fmtCurrency(split.labour)}, materials {fmtCurrency(split.materials)}
                              {split.shared > 0 && <>, overhead and travel {fmtCurrency(split.shared)}</>}
                              {consIndividual && <>. Consumables {fmtCurrency(consEffective)}, set per part</>}
                            </span>
                          </div>

                          {lockedGap !== 0 && (
                            <div className="flex items-center gap-2 flex-wrap mt-1 text-[10.5px] text-[#92400e]">
                              <span>
                                The parts come to {fmtCurrency(split.total)} against your locked price of{' '}
                                {fmtCurrency(lockedPrice as number)}.
                              </span>
                              <button onClick={() => setScaleSplit(v => !v)}
                                className="px-2 py-0.5 rounded border border-[#fbbf24] bg-[#fffbeb] hover:bg-white">
                                {scaleSplit ? 'Use the costed figures' : 'Spread the locked price across them'}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="bg-[#f5f4f0] rounded-lg px-3.5 py-3">
                      <div className="grid grid-cols-3 gap-2.5">
                        {([['Labour (adj)', labAdj], ['Materials+cons (adj)', matAdj],
                           ['Overhead', adjSub * (overheadPct / 100)]] as [string, number][]).map(([l, v]) => (
                          <div key={l}>
                            <div className="text-[10px] text-[#666] font-semibold uppercase mb-0.5">{l}</div>
                            <div className="text-[15px] font-bold">{fmtCurrency(v)}</div>
                          </div>
                        ))}
                      </div>
                      {consTotal > 0 && (
                        <div className="flex justify-between items-center py-1 mt-2 border-t border-black/[0.06]">
                          <span className="text-[10px] text-[#666] font-semibold uppercase">↳ Consumables (incl. in materials)</span>
                          <span className="text-xs text-[#666]">{fmtCurrency(consTotal)}</span>
                        </div>
                      )}
                      {travelCost > 0 && (
                        <div className="flex justify-between items-center py-1 border-t border-black/[0.06]">
                          <span className="text-[10px] text-[#666] font-semibold uppercase">Travel expenses</span>
                          <span className="text-sm font-bold">{fmtCurrency(travelCost)}</span>
                        </div>
                      )}
                      <div className="grid grid-cols-3 gap-2.5 mt-2">
                        {((noGst
                          // A cash job has one figure, so three tiles showing
                          // it, zero and it again is just noise.
                          ? [['Total (cash — no GST)', headlineEx, true]]
                          : [['Total ex GST', headlineEx, true], ['GST (10%)', headlineGst, false],
                             ['Total inc GST', headlineEx + headlineGst, false]]
                        ) as [string, number, boolean][]).map(([l, v, hl]) => (
                          <div key={l}>
                            <div className="text-[10px] text-[#666] font-semibold uppercase mb-0.5">{l}</div>
                            <div className="text-base font-bold" style={hl ? { color: '#2563eb' } : undefined}>{fmtCurrency(v)}</div>
                          </div>
                        ))}
                      </div>
                      {partPriced && (
                        <div className="text-[11px] text-[#1e40af] bg-[#eff6ff] rounded px-2 py-1.5 mt-2">
                          Summed from the parts, because they do not all carry the quote's
                          percentages. On the shared settings alone it would be {fmtCurrency(adjTotalEx)}.
                        </div>
                      )}
                      {(bufDays > 0 || bufHrs > 0) && (
                        <div className="text-xs text-[#666] border-t border-black/[0.08] pt-1.5 mt-1.5">
                          Buffer: {bufDays > 0 && `${bufDays} day${bufDays !== 1 ? 's' : ''} `}
                          {bufHrs > 0 && `${bufHrs} hr${bufHrs !== 1 ? 's' : ''}`} added to schedule
                        </div>
                      )}
                    </div>
                  </Card>

                  <Card>
                    <div className="flex justify-between items-center mb-2.5">
                      <div className={`${CT} m-0`}>Paint Quantity Adjuster</div>
                      <button onClick={() => setPaintRows(r => [...r, newPaintRow('', 0)])} className={TOOL_BTN}>
                        <Plus size={12} /> Add product
                      </button>
                    </div>
                    <div className="text-[11px] text-[#666] mb-2.5">
                      Litres are worked out from the painted area, the coats and the product's coverage
                      — spraying is allowed for. What to buy is yours: choose the tin sizes and how many.
                      {splitting && ' A tin bought for one part only can be put on that part, '
                        + 'instead of being spread across all of them by surface area.'}
                    </div>
                    {/* Until tins are chosen the materials figure is the paint
                        on the wall at the per-litre trade rate. Said plainly,
                        because it is not what the shop will charge. */}
                    {paintRows.length > 0 && paintTotal === 0 && (
                      <div className="text-[11px] text-[#92400e] bg-[#fffbeb] border border-[#fbbf24] rounded-lg px-2.5 py-1.5 mb-2.5">
                        No tins chosen yet, so materials are costed at {fmtCurrency(adjMat)} — the litres at the
                        per-litre rate. Enter the tins you will actually buy and this becomes what they cost.
                      </div>
                    )}
                    {paintRows.map(r => {
                      const t = rowTins(r)
                      return (
                        <div key={r.id} className="border border-black/10 rounded-lg px-3 py-2.5 mb-2">
                          <div className="flex gap-2 items-center mb-2 flex-wrap">
                            <input value={r.product} placeholder="Product name (e.g. Wash and Wear Low Sheen)"
                              onChange={e => patchPaint(r.id, { product: e.target.value })}
                              className="flex-1 min-w-[180px] px-2 py-1.5 text-xs bg-white border border-black/20 rounded-lg focus:outline-none" />
                            <div className="flex items-center gap-1">
                              {/* Changing the litres no longer fills the tins
                                  in: a correction to the volume is not an
                                  instruction to buy differently. */}
                              <input type="number" min={0} step="0.5" value={r.litres || ''}
                                onChange={e => patchPaint(r.id, { litres: parseFloat(e.target.value) || 0 })}
                                className="w-16 px-1.5 py-1.5 text-center text-xs bg-white border border-black/20 rounded-lg focus:outline-none" />
                              <span className="text-[11px] text-[#666]">L needed</span>
                            </div>
                            <button onClick={() => patchPaint(r.id, { qty: suggestTins(r.litres) })} className={TOOL_BTN}
                              title="Fill the tins in from the litres — biggest first. A starting point, not an answer.">
                              <Sparkles size={11} /> Suggest tins
                            </button>
                            {t.tins > 0 && (
                              <button onClick={() => patchPaint(r.id, { qty: noTins() })} className={TOOL_BTN}
                                title="Clear the tins on this row">
                                <RotateCcw size={11} /> Clear
                              </button>
                            )}
                            {/* Only when there is a split to assign to. An
                                unsplit quote has one part and the question
                                does not arise. */}
                            {splitting && (
                              <select value={r.part ?? ''} className={`${INP} w-auto max-w-[170px] text-xs py-1`}
                                onChange={e => patchPaint(r.id, { part: e.target.value || undefined })}
                                title="Put these tins on one part, or leave them shared">
                                <option value="">Shared across parts</option>
                                {shownParts.map(sp => (
                                  <option key={sp.id} value={sp.id}>All of it on {sp.label}</option>
                                ))}
                              </select>
                            )}
                            <button onClick={() => setPaintRows(x => x.filter(y => y.id !== r.id))} className="text-[#c0392b]"><Trash2 size={12} /></button>
                          </div>
                          <div className="overflow-x-auto">
                            <table className="w-full text-xs border-collapse min-w-[420px]">
                              <thead>
                                <tr className="bg-[#f5f4f0]">
                                  {TIN_SIZES.map(s => <th key={s} className="px-2 py-1.5 text-center font-semibold">{TIN_LABEL[s]}</th>)}
                                  <th className="px-2 py-1.5 text-right font-semibold">Total L</th>
                                  <th className="px-2 py-1.5 text-right font-semibold">Cost ex GST</th>
                                </tr>
                              </thead>
                              <tbody>
                                <tr>
                                  {TIN_SIZES.map(s => (
                                    <td key={s} className="px-1 py-1.5 text-center">
                                      <div className="flex flex-col gap-1 items-center">
                                        <input type="number" min={0} value={r.qty[s] || 0}
                                          onChange={e => patchPaint(r.id, { qty: { ...r.qty, [s]: parseInt(e.target.value) || 0 } })}
                                          className="w-11 px-1 py-1 text-center text-xs bg-white border border-black/20 rounded focus:outline-none" />
                                        <input type="number" min={0} step="0.01" value={r.price[s] || ''} placeholder="$"
                                          onChange={e => patchPaint(r.id, { price: { ...r.price, [s]: parseFloat(e.target.value) || 0 } })}
                                          className="w-14 px-1 py-1 text-center text-[11px] text-[#666] bg-white border border-black/20 rounded focus:outline-none" />
                                      </div>
                                    </td>
                                  ))}
                                  <td className="px-2 py-1.5 text-right font-semibold whitespace-nowrap">
                                    {t.litres.toFixed(1)} L
                                    {/* Over or short against what the surfaces
                                        need, which is the thing the tins are
                                        being chosen against. */}
                                    {t.tins > 0 && r.litres > 0 && (
                                      <div className={`text-[10px] font-normal ${
                                        litresSpare(t.litres, r.litres) < 0 ? 'text-[#c0392b]' : 'text-[#666]'}`}>
                                        {litresSpare(t.litres, r.litres) < 0
                                          ? `${Math.abs(litresSpare(t.litres, r.litres))} L short`
                                          : `${litresSpare(t.litres, r.litres)} L spare`}
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-2 py-1.5 text-right font-bold text-[#2563eb]">{fmtCurrency(t.cost)}</td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )
                    })}
                    {paintRows.length > 0 && (
                      <div className="flex justify-between items-center mt-2.5 px-3 py-2.5 bg-[#f5f4f0] rounded-lg">
                        <span className="text-xs text-[#666]">
                          {paintTotal > 0 ? 'Total tins ex GST' : 'Total tins ex GST — none chosen'}
                          {/* What is on a part and what is still shared, because
                              the difference is what the other parts carry. */}
                          {paintAssigned > 0 && (
                            <div className="text-[10.5px] text-[#666] mt-0.5">
                              {fmtCurrency(paintAssigned)} on named parts
                              {paintTotal - paintAssigned > 0.005
                                ? `, ${fmtCurrency(paintTotal - paintAssigned)} shared across the rest`
                                : ' — all of it'}
                            </div>
                          )}
                        </span>
                        <span className="font-bold text-base text-[#2563eb]">{fmtCurrency(paintTotal)}</span>
                      </div>
                    )}
                  </Card>

                  <Card>
                    <div className={CT}>Labour Calculator</div>
                    <div className="text-[11px] text-[#666] mb-2.5">
                      Break down labour days by phase. Rates auto-fill from your painters above.
                    </div>
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5 mb-2.5">
                      {([['Hrs per day', laHpd, setLaHpd], ['Days — Prep', laPrep, setLaPrep],
                         ['Days — Top coats', laTop, setLaTop], ['Buffer days', laBufD, setLaBufD],
                         ['Buffer hours', laBufH, setLaBufH]] as [string, number, (n: number) => void][]).map(([l, v, set]) => (
                        <div key={l}>
                          <label className="block text-[10px] uppercase font-bold text-[#666] mb-1">{l}</label>
                          <input type="number" min={0} step="0.5" value={v || ''} placeholder="0"
                            onChange={e => set(parseFloat(e.target.value) || 0)} className={INP} />
                        </div>
                      ))}
                    </div>
                    <div className="mb-2.5">
                      {painters.map((p, i) => (
                        <div key={p.id} className="flex items-center gap-2 mb-1.5 text-xs">
                          <span className="w-24 text-[#666] truncate">{p.name || `Painter ${i + 1}`}</span>
                          <span className="text-[#666]">$</span>
                          <input type="number" min={0} value={laRates[i] ?? p.rate}
                            onChange={e => setLaRates(r => {
                              const n = painters.map((q, j) => r[j] ?? q.rate)
                              n[i] = parseFloat(e.target.value) || 0
                              return n
                            })}
                            className="w-16 px-1.5 py-1 text-xs bg-white border border-black/20 rounded-lg focus:outline-none" />
                          <span className="text-[10px] text-[#999]">/hr</span>
                        </div>
                      ))}
                    </div>
                    <div className="bg-[#f5f4f0] rounded-lg px-3 py-2.5">
                      <div className="grid grid-cols-3 gap-2">
                        {([['Total days', (laPrep + laTop).toFixed(1)],
                           ['Buffer', laBufD > 0 || laBufH > 0 ? `${laBufD > 0 ? laBufD + 'd ' : ''}${laBufH > 0 ? laBufH + 'h' : ''}` : '—'],
                           ['Total hours', laTotalHrs.toFixed(1)]] as [string, string][]).map(([l, v]) => (
                          <div key={l}>
                            <div className="text-[10px] text-[#666] font-semibold uppercase mb-0.5">{l}</div>
                            <div className="text-[15px] font-bold">{v}</div>
                          </div>
                        ))}
                      </div>
                      <div className="flex justify-between items-center pt-2 mt-2 border-t border-black/[0.08]">
                        <span className="text-xs text-[#666]">Labour cost ex GST</span>
                        <span className="text-lg font-bold text-[#2563eb]">{fmtCurrency(laCost)}</span>
                      </div>
                    </div>
                  </Card>

                  {compJobs.length > 0 && (
                    <Card>
                      <div className={CT}>Comparable Past Jobs</div>
                      <div className="text-xs text-[#666] mb-2.5">
                        Found {compJobs.length} comparable finished job{compJobs.length !== 1 ? 's' : ''} — sorted by
                        relevance. Margins calculated from logged materials &amp; labour.
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs border-collapse">
                          <thead>
                            <tr className="bg-[#f5f4f0]">
                              <th className="px-2 py-1.5 text-left font-semibold">Job</th>
                              <th className="px-2 py-1.5 text-right font-semibold">Agreed</th>
                              <th className="px-2 py-1.5 text-right font-semibold">Real Cost</th>
                              <th className="px-2 py-1.5 text-right font-semibold">Margin</th>
                              <th className="px-2 py-1.5 text-center font-semibold">Sub Match</th>
                            </tr>
                          </thead>
                          <tbody>
                            {compJobs.map(c => (
                              <tr key={c.job.id} className={TR}>
                                <td className="px-2 py-1.5">
                                  <div className="font-medium">{c.job.client || '—'}</div>
                                  <div className="text-[10px] text-[#666]">
                                    {c.job.type || ''} · {(c.job.address || '').split(',')[0]}
                                  </div>
                                </td>
                                <td className="px-2 py-1.5 text-right font-semibold">{fmtCurrency(c.job.agreed_ex_gst)}</td>
                                <td className="px-2 py-1.5 text-right text-[#666]">{c.realCost > 0 ? fmtCurrency(c.realCost) : '—'}</td>
                                <td className="px-2 py-1.5 text-right font-semibold"
                                  style={{ color: c.margin === null ? '#666' : c.margin >= 30 ? '#27ae60' : c.margin >= 15 ? '#e67e22' : '#c0392b' }}>
                                  {c.margin !== null ? `${c.margin.toFixed(1)}%` : '—'}
                                </td>
                                <td className="px-2 py-1.5 text-center">
                                  <span className="text-[10px] bg-[#2563eb]/[0.13] text-[#2563eb] rounded-full px-1.5 py-0.5 font-semibold">
                                    {c.matchPct > 0 ? `${c.matchPct}%` : 'type only'}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {compJobs.some(c => c.realCost === 0) && (
                        <div className="text-[11px] text-[#666] mt-2 pt-1.5 border-t border-black/[0.06] flex items-center gap-1">
                          <Info size={11} /> Log materials &amp; labour against a job to see real cost and margin.
                        </div>
                      )}
                    </Card>
                  )}

            {/* Consumables, extra materials and hire sit here rather than in the
                estimating column: they are what you add once the estimate exists
                and you know what the job needs. Each can be one figure for the
                whole quote, or set against individual parts. */}
            <Card>
              <div className={CT}>5. Consumables</div>
              <div className="text-[11px] text-[#666] mb-2.5">
                AI estimates masking tape, plastic, sandpaper, caulk, cloths, thinners and other consumables
                based on your substrates and prep level.
              </div>
              <div className="flex gap-2 items-end mb-2.5 flex-wrap">
                <div className="flex-1 min-w-[180px]">
                  <label className="block text-[10px] uppercase font-bold text-[#666] mb-1">Prep Level</label>
                  <select value={consPrep} onChange={e => setConsPrep(e.target.value)} className={INP}>
                    {CONS_PREP.map(c => <option key={c.v} value={c.v}>{c.l}</option>)}
                  </select>
                </div>
                <button onClick={runConsAI} disabled={consBusy} className={`${BTN_P} whitespace-nowrap disabled:opacity-50`}>
                  {consBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Estimate
                </button>
              </div>
              {consNotes && <div className="mb-2.5 px-3 py-2.5 bg-[#f5f4f0] rounded-lg text-xs text-[#666] leading-relaxed">{consNotes}</div>}
              <div className="flex items-center gap-2">
                <span className="text-[13px] text-[#666] font-semibold">Total consumables (ex GST)</span>
                <div className="flex items-center gap-1 ml-auto">
                  <span className="text-[15px] text-[#666]">$</span>
                  <input type="number" min={0} value={consIndividual ? consEffective : (consTotal || '')}
                    placeholder="0" disabled={consIndividual}
                    onChange={e => setConsTotal(parseFloat(e.target.value) || 0)}
                    className="w-24 text-base font-bold text-[#2563eb] border-2 border-[#2563eb] rounded-lg px-2 py-1.5 bg-[#f5f4f0] focus:outline-none disabled:opacity-70" />
                </div>
              </div>
              {consIndividual && (
                <div className="text-[11px] text-[#666] mt-1.5">
                  Some parts carry their own figure, set in the split panel. Those are
                  theirs; the rest share what is left of this number. Clear the per-part
                  figures to go back to one number for the job.
                </div>
              )}
            </Card>

            <Card>
              <div className="flex justify-between items-center mb-2">
                <div className={`${CT} m-0`}>5b. Extra Materials</div>
                <button onClick={() => setExtraMats(m => [...m, { id: genId('em'), name: '', cost: 0 }])} className={TOOL_BTN}><Plus size={12} /> Add</button>
              </div>
              {extraMats.length === 0 ? <div className="text-[#666] text-xs">None added.</div> : groupByPart(extraMats).map(g => (
              <div key={g.key} className={g.label ? 'rounded-lg border border-gray-200 bg-[#fafaf8] p-2 mb-1.5' : ''}>
                {g.label && <div className="text-[11px] font-bold text-gray-900 mb-1">{g.label}</div>}
                {g.rows.map(m => (
                <div key={m.id} className="flex items-center gap-2 mb-1.5">
                  <input value={m.name} placeholder="e.g. Stain blocker, specialty primer"
                    onChange={e => setExtraMats(x => x.map(y => y.id === m.id ? { ...y, name: e.target.value } : y))}
                    className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-white border border-black/20 rounded-lg focus:outline-none" />
                  <input type="number" value={m.cost || ''} placeholder="0"
                    onChange={e => setExtraMats(x => x.map(y => y.id === m.id ? { ...y, cost: parseFloat(e.target.value) || 0 } : y))}
                    className="w-20 px-2 py-1.5 text-right font-mono text-xs bg-white border border-black/20 rounded-lg focus:outline-none" />
                  {splitting && (
                    <select value={m.part ?? ''} title="Which part carries this"
                      onChange={e => setExtraMats(x => x.map(y => y.id === m.id
                        ? { ...y, part: e.target.value || undefined } : y))}
                      className="w-28 px-1 py-1.5 text-[11px] bg-white border border-black/20 rounded-lg focus:outline-none">
                      <option value="">All parts</option>
                      {split.parts.map(pt => <option key={pt.id} value={pt.id}>{pt.label}</option>)}
                    </select>
                  )}
                  <button onClick={() => setExtraMats(x => x.filter(y => y.id !== m.id))} className="text-[#c0392b]"><Trash2 size={12} /></button>
                </div>
                ))}
              </div>
              ))}
            </Card>

            <Card>
              <div className={CT}>Access and equipment hire</div>
              <div className="text-[11px] text-[#666] mb-2">
                Scaffold, lifts, trestles. Assign a line to a part and that part carries it;
                leave it on all parts and it is shared across them by cost.
              </div>
              <div>
              <div className="flex justify-between items-center mb-1">
                <label className="text-xs font-medium text-gray-500">Access &amp; Equipment Hire</label>
                <button onClick={() => setEquip(x => [...x, { id: genId('eq'), name: '', cost: 0 }])} className={TOOL_BTN}><Plus size={11} /> Add</button>
              </div>
              {groupByPart(equip).map(g => (
              <div key={g.key} className={g.label ? 'rounded-lg border border-gray-200 bg-[#fafaf8] p-2 mb-1.5' : ''}>
                {g.label && <div className="text-[11px] font-bold text-gray-900 mb-1">{g.label}</div>}
                {g.rows.map(eq => (
                <div key={eq.id} className="flex items-center gap-2 mb-1.5">
                  <input value={eq.name} placeholder="e.g. Scaffold hire, boom lift"
                    onChange={e => setEquip(x => x.map(y => y.id === eq.id ? { ...y, name: e.target.value } : y))}
                    className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-white border border-black/20 rounded-lg focus:outline-none" />
                  <input type="number" value={eq.cost || ''} placeholder="0"
                    onChange={e => setEquip(x => x.map(y => y.id === eq.id ? { ...y, cost: parseFloat(e.target.value) || 0 } : y))}
                    className="w-20 px-2 py-1.5 text-right font-mono text-xs bg-white border border-black/20 rounded-lg focus:outline-none" />
                  {splitting && (
                    <select value={eq.part ?? ''} title="Which part carries this"
                      onChange={e => setEquip(x => x.map(y => y.id === eq.id
                        ? { ...y, part: e.target.value || undefined } : y))}
                      className="w-28 px-1 py-1.5 text-[11px] bg-white border border-black/20 rounded-lg focus:outline-none">
                      <option value="">All parts</option>
                      {split.parts.map(pt => <option key={pt.id} value={pt.id}>{pt.label}</option>)}
                    </select>
                  )}
                  <button onClick={() => setEquip(x => x.filter(y => y.id !== eq.id))} className="text-[#c0392b]"><Trash2 size={12} /></button>
                </div>
                ))}
              </div>
              ))}
              {equipTotal > 0 && (
                <div className="flex justify-between items-center px-2.5 py-2 bg-[#f5f4f0] rounded-[7px] text-xs mt-1">
                  <span className="text-[#666]">Equipment hire total (ex GST)</span>
                  <span className="font-bold text-sm text-[#2563eb]">{fmtCurrency(equipTotal)}</span>
                </div>
              )}
                </div>
            </Card>
                </>
              )}

              </>
            )}


            <Card>
              <div className={CT}>Running Totals</div>
              {([
                ['Labour ex GST', labourCost],
                ['Materials ex GST', materials.total],
                ['Consumables ex GST', consEffective],
                ['Equipment hire ex GST', equipTotal],
                ['Subtotal ex GST', subtotal],
                ['GST 10%', gst],
                ['TOTAL inc GST', subtotal + gst],
              ] as [string, number][]).map(([l, v], i) => (
                <div key={l} className={`flex justify-between py-1.5 ${i >= 4 ? 'border-t border-black/[0.12] font-bold' : 'border-b border-black/[0.06]'}`}>
                  <span className="text-[13px]">{l}</span>
                  <span className="text-[13px]" style={l.startsWith('TOTAL') ? { color: '#0a7c4e' } : undefined}>{fmtCurrency(v)}</span>
                </div>
              ))}
            </Card>

            <Card>
              <div className={CT}>Actions</div>
              {Object.keys(totals).length === 0 && (
                <div className="flex items-start gap-2 bg-[#fffbeb] border border-[#fbbf24] rounded-lg px-3 py-2 mb-3 text-[11px] text-[#92400e]">
                  <AlertTriangle size={13} className="shrink-0 mt-px" />
                  <span>
                    No substrates have a quantity yet, so the exported quote will have no
                    Coating System table. Tick the substrates and enter quantities first.
                  </span>
                </div>
              )}
              <div className="bg-[#f5f4f0] rounded-[10px] px-3.5 py-3 mb-3">
                <div className="text-[11px] font-bold uppercase text-[#666] mb-2 tracking-wide">Locked Price (ex GST)</div>
                <div className="flex gap-2 items-center">
                  <span className="text-[15px] text-[#666]">$</span>
                  <input type="number" min={0} step="0.01" value={lockedPrice}
                    onChange={e => setLockedPrice(e.target.value === '' ? '' : parseFloat(e.target.value) || 0)}
                    placeholder="Enter final agreed price…"
                    className="flex-1 min-w-0 text-base font-bold text-[#2563eb] border-2 border-[#2563eb] rounded-lg px-2.5 py-2 bg-white focus:outline-none" />
                  <Lock size={14} className="text-[#666]" />
                </div>
                {typeof lockedPrice === 'number' && lockedPrice > 0 && (
                  <div className="text-[11px] text-[#666] mt-1.5">
                    {fmtCurrency(lockedPrice)} ex GST · {fmtCurrency(incOf(lockedPrice))} inc GST
                    {adjTotalEx > 0 && <> · {lockedPrice >= adjTotalEx ? '+' : ''}{(((lockedPrice - adjTotalEx) / adjTotalEx) * 100).toFixed(1)}% vs calculated</>}
                  </div>
                )}
              </div>
              <div className="flex gap-2 flex-wrap">
                <button onClick={() => lockAndSave.mutate()} disabled={!client.trim() || lockAndSave.isPending}
                  className={`${BTN_P} disabled:opacity-50`}>
                  {lockAndSave.isPending ? <Loader2 size={13} className="animate-spin" /> : <Lock size={13} />}
                  {quoteId ? 'Update saved quote' : 'Lock & Save'}
                </button>
                <button onClick={exportQuote} className={BTN_P}><FileDown size={13} /> Export Quote</button>
                <button onClick={() => saveJob.mutate()} disabled={!client.trim() || saveJob.isPending}
                  className={`${BTN_P} disabled:opacity-50`}>
                  {saveJob.isPending ? <Loader2 size={13} className="animate-spin" /> : <Hammer size={13} />} Save as Job
                </button>
                <button onClick={saveDraft} className={TOOL_BTN}><Save size={13} /> Save Draft</button>
                <button onClick={clearAll} className={TOOL_BTN}><RefreshCw size={13} /> New</button>
              </div>
              <div className="text-[11px] text-[#666] mt-2">
                {!client.trim()
                  ? 'Enter a client name to save this quote.'
                  : <>Lock &amp; Save keeps this quote permanently in <button onClick={() => nav('/quotes')} className="text-[#2563eb] underline">Saved Quotes</button> — reviewable and re-openable later. Drafts are a scratchpad and get replaced.</>}
              </div>
            </Card>

            <Card>
              <div className={CT}>Pricing benchmarks</div>
              <table className="w-full text-xs">
                <tbody>
                  {BENCHMARKS.map(([t, r]) => (
                    <tr key={t}>
                      <td className="px-2 py-1.5 border-b border-black/[0.06]">{t}</td>
                      <td className="px-2 py-1.5 border-b border-black/[0.06] font-semibold text-[#0a7c4e]">{r}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
      </div>

      {/* On a phone the right column lands after nine cards, so the panel gets
          its own bar and opens as a sheet rather than being scrolled to. */}
      {scopeItems.length > 0 && (
        <button onClick={() => setScopeOpen(true)}
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 flex items-center gap-2 px-4 py-3
                     bg-[#166534] text-white text-[13px] font-semibold shadow-lg">
          <ClipboardList size={15} />
          <span className="flex-1 text-left">{scopeSummary(scopeStat)}</span>
          <span className="text-[11px] opacity-80">View scope</span>
        </button>
      )}

      <Modal open={scopeOpen} onClose={() => setScopeOpen(false)} size="xl" title="Painting scope">
        <ScopePanel
          items={scopeItems}
          photos={scopePhotos}
          sheetIndex={extractRes?.sheetIndex}
          scopeNotes={extractRes?.scopeNotes}
          onQty={(k, id, qty) => patchSubLine(k, id, { qty })}
          onExclude={excludeSubstrate}
          onDeleteLine={deleteSubLine}
          onReveal={revealSubstrate}
          onTogglePhoto={togglePhotoLink}
          onAddPhotos={addScopePhotos}
        />
      </Modal>
    </div>
  )
}

// ── Print quote HTML — V16 _buildQuoteHTML() ─────────────────
/** V16 doExportQuote() — the full quotation document, section for section.
 *  The body stays contenteditable as in V16 so the doc can be tweaked before
 *  printing. Letterhead images come from /public, the convention Invoices.tsx
 *  already uses, rather than V16's inline base64. */
/** V16 nextQuoteNo() — DDMMYY. */
