// AI utilities — calls Anthropic Claude API directly from the browser
// using the key stored in business settings (np_settings key='business')

import {
  TAKEOFF_TOOL, substrateDoc, SUB_KEYS,
  type TakeoffRow, type FinishRow, type RowConfidence,
} from './takeoffSchema'
import { SUB_BY_KEY, type SubUnit } from './substrates'
import { shrinkImage } from './image'
import { pdfPageCount, pdfSubset, pdfChunks, PdfReadError } from './pdfPages'
import { normaliseLineItems, reconcileGst, type InvoiceLineItem } from './utils'
import { incOf } from '@/lib/utils'
import { offBooksInvoice } from '@/lib/cashBooks'

export type { InvoiceLineItem }

export interface InvoiceExtraction {
  supplier: string
  description: string
  date: string
  receipt_no: string
  cost_ex_gst: number | null
  gst: number | null
  total_inc_gst: number | null
  category: string
  notes: string
  /** Delivery or site address printed on the invoice, used to auto-match a job. */
  job_address: string
  items: InvoiceLineItem[]
}

/**
 * A Claude 5 model. The generation is the number straight after the family,
 * so claude-opus-4-5 and claude-haiku-4-5 are NOT this — they end in a five
 * but are the 4.5 generation, and they still take a temperature.
 */
const isGen5 = (model: string) => /^claude-(opus|sonnet|haiku|fable)-5(|-)/.test(model)

export interface CallUsage {
  model: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  /**
   * 'max_tokens' means the answer was cut off mid-sentence. A truncated tool
   * call still arrives as a tool_use block, just with its arguments
   * incomplete, so without this a cut-off takeoff is indistinguishable from
   * one that genuinely found nothing.
   */
  stopReason: string
}

export interface Tool { name: string; description: string; input_schema: any }

export interface RequestOpts {
  model?: string
  maxTokens?: number
  temperature?: number
  /** Every tool the model may call this turn. */
  tools?: Tool[]
  /** Omitted means `auto` when tools are present. */
  toolChoice?: { type: 'tool'; name: string } | { type: 'auto' }
  thinking?: { budgetTokens: number }
  /** Cache the system prompt — worth it when it is long and byte-stable. */
  cacheSystem?: boolean
  onUsage?: (u: CallUsage) => void
}

/**
 * One trip to the Messages API, returning the raw reply.
 *
 * Everything that must not be duplicated lives here: the direct-from-browser
 * header, the error message the takeoff's model ladder parses, the Claude 5
 * temperature rule, and the usage callback. `callClaude` is the single-tool,
 * string-returning wrapper the extraction calls use; the agent loop needs the
 * content blocks and several tools, so it calls this instead.
 */
export async function request(
  apiKey: string, messages: any[], system?: string, opts?: RequestOpts,
): Promise<any> {
  const model = opts?.model ?? 'claude-haiku-4-5-20251001'
  const sysText = system ?? 'You are a helpful assistant for a painting business in Australia.'
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      max_tokens: opts?.maxTokens ?? 1024,
      system: opts?.cacheSystem
        ? [{ type: 'text', text: sysText, cache_control: { type: 'ephemeral' } }]
        : sysText,
      messages,
      // Temperature cannot be set alongside extended thinking.
      // temperature is deprecated on the Claude 5 models and sending it is a
      // 400, not a warning. Thinking also rules it out. These are all forced
      // tool calls answering from a schema, so dropping it changes nothing
      // that matters.
      ...(opts?.temperature != null && !opts?.thinking && !isGen5(model)
        ? { temperature: opts.temperature } : {}),
      ...(opts?.thinking
        ? { thinking: { type: 'enabled', budget_tokens: opts.thinking.budgetTokens } }
        : {}),
      ...(opts?.tools?.length
        ? {
            tools: opts.tools,
            tool_choice: opts.toolChoice ?? { type: 'auto' },
          }
        : {}),
    }),
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    const detail = (err as any)?.error?.message
    // The status is kept in the message: the takeoff tries a ladder of models
    // and decides whether to step down by reading it, and a 404 whose body
    // does not happen to contain the word "model" would otherwise stop it.
    throw new Error(detail ? `${detail} (HTTP ${res.status}, ${model})` : `API error ${res.status} (${model})`)
  }

  const data = await res.json()

  opts?.onUsage?.({
    model: data.model ?? model,
    inputTokens: data.usage?.input_tokens ?? 0,
    outputTokens: data.usage?.output_tokens ?? 0,
    cacheReadTokens: data.usage?.cache_read_input_tokens ?? 0,
    stopReason: data.stop_reason ?? '',
  })

  return data
}

/** The text of a reply, whichever block it arrived in. */
export const replyText = (data: any): string =>
  data?.content?.find((c: any) => c.type === 'text')?.text ?? data?.content?.[0]?.text ?? ''

async function callClaude(
  apiKey: string, messages: any[], system?: string,
  opts?: Omit<RequestOpts, 'tools' | 'toolChoice'> & {
    /** Forces the reply through a schema, so the result is always valid JSON. */
    tool?: Tool
    /** Return the text instead of throwing when no tool block comes back. */
    toolOptional?: boolean
  },
): Promise<string> {
  /**
   * Forcing a tool is rejected alongside extended thinking, so a thinking call
   * declares its tool and leaves the choice automatic — with one tool and a
   * system prompt that demands it, it is called. `toolOptional` covers the
   * case where it is not.
   */
  const forceTool = !!opts?.tool && !opts?.thinking
  const data = await request(apiKey, messages, system, {
    ...opts,
    tools: opts?.tool ? [opts.tool] : undefined,
    toolChoice: opts?.tool
      ? (forceTool ? { type: 'tool', name: opts.tool.name } : { type: 'auto' })
      : undefined,
  })

  if (opts?.tool) {
    const block = data.content?.find((c: any) => c.type === 'tool_use')
    if (block) return JSON.stringify(block.input ?? {})
    if (opts.toolOptional) return replyText(data)
    throw new Error('AI did not return structured data. Try again.')
  }
  return replyText(data)
}

// Convert a File (image or PDF first-page) to base64 data URL parts
async function fileToBase64(file: File): Promise<{ base64: string; mediaType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result as string
      const [header, base64] = result.split(',')
      const mediaType = header.replace('data:', '').replace(';base64', '')
      resolve({ base64, mediaType })
    }
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

export interface QuoteInput {
  client: string
  address: string
  jobType: string
  terms: string
  method: string
  coats: string
  prep: string
  ceilingHeight: string
  access: string
  travelKm: string
  equipText: string
  equipTotal: number
  substrates: string          // "Ceilings: 120 m2" lines
  labourBreakdown: string     // "Prep: 12.0 hrs ($960)" lines
  totalHours: number
  labourCost: number
  days: number
  consumables: number
  materialsBreakdown: string
  materialsTotal: number
  painterDesc: string         // "2 painters @ $65, $75/hr"
  overheadPct: number
  hoursPerDay: number
  tradePrices: string
  benchmarks: string
  siteNotes: string
  logisticsNotes: string
  /** Products and colours named by the architect's finishes schedule. */
  finishesSchedule?: string
  photos?: Array<{ dataUrl: string; tag?: string; caption?: string }>
}

const money = (v: number) => '$' + Math.round(v).toLocaleString('en-AU')

export async function generateQuote(apiKey: string, q: QuoteInput): Promise<string> {
  const system = `You are a quoting assistant for Northern Painters, Byron Bay NSW. Dulux accredited.
IMPORTANT: Labour hours AND materials costs have been PRE-CALCULATED by the estimator. Do NOT recalculate or change either. Present them exactly as given.
PAINTERS: ${q.painterDesc}. Overhead: ${q.overheadPct}%. Hrs/day: ${q.hoursPerDay}.
TRADE PRICES: ${q.tradePrices}
${q.benchmarks}
RESPOND WITH THESE SECTIONS ONLY:
## Scope of Work
Write 2–4 sentences describing what will be done. Then list the exact phases from the PRE-CALCULATED LABOUR BREAKDOWN below, in order, as a numbered list. Do not add, remove or rename any phase — use the exact phase names as given.
## Job Plan
Reproduce the PRE-CALCULATED LABOUR BREAKDOWN as a table, exactly as given:
[table: Phase / Process | Hours | Cost ex GST]
Total: ${q.totalHours.toFixed(1)} hrs = ${money(q.labourCost)} ex GST over ~${q.days.toFixed(1)} days
## Paint Materials (pre-calculated — do not change)
[table: Product | Litres needed | Tins | Trade cost]
${q.materialsTotal ? `Total materials: ${money(q.materialsTotal)} ex GST` : ''}
## Quote Summary
[table showing: Labour ex GST | Materials ex GST | Consumables ex GST | Equipment hire ex GST | Subtotal ex GST | GST 10% | TOTAL inc GST]
## Suggested Price Range
Low / Mid / High ex GST (±10% variance)
## Assumptions and Exclusions
## Benchmark Check
${q.finishesSchedule ? `
SPECIFIED FINISHES: this job has an architect's finishes schedule. The products and colours below are contractual — name them in the Scope of Work and in the Paint Materials table, and do not substitute. If a specified product has no trade price above, price it as given and say so under Assumptions rather than quietly swapping it for something we stock.` : ''}`

  const user = `Quote for: ${q.client || 'Unknown'} at ${q.address || 'TBC'}
Job type: ${q.jobType}
Terms: ${q.terms}
Application: ${q.method}, ${q.coats} coats
Prep: ${q.prep}
Ceiling height: ${q.ceilingHeight}
Access: ${q.access}
Travel: ${q.travelKm || '?'}km one way
Equipment hire: ${q.equipText}${q.equipTotal > 0 ? ` — ${money(q.equipTotal)} ex GST` : ''}

SUBSTRATES:
${q.substrates}

PRE-CALCULATED LABOUR BREAKDOWN (use exactly — do not recalculate):
${q.labourBreakdown || 'No breakdown available'}
TOTAL LABOUR: ${q.totalHours.toFixed(1)} hours = ${money(q.labourCost)} ex GST

CONSUMABLES (pre-estimated): ${money(q.consumables)} ex GST
${q.equipTotal > 0 ? `EQUIPMENT HIRE: ${money(q.equipTotal)} ex GST` : ''}
${q.siteNotes ? 'SITE/SCOPE NOTES: ' + q.siteNotes : ''}
${q.logisticsNotes ? 'LOGISTICS NOTES: ' + q.logisticsNotes : ''}
${q.finishesSchedule ? `SPECIFIED FINISHES (from the finishes schedule — contractual):\n${q.finishesSchedule}` : ''}

PRE-CALCULATED MATERIALS BREAKDOWN (present in ## Paint Materials exactly — do not recalculate):
${q.materialsBreakdown}`

  // Site visit photos give the model surface condition and access context
  let content: any = user
  if (q.photos?.length) {
    const blocks: any[] = [{
      type: 'text',
      text: `${user}\n\nSITE PHOTOS (${q.photos.length} taken during site visit — use these to assess surface condition, prep requirements, access, and scope):`,
    }]
    q.photos.forEach((p, i) => {
      blocks.push({ type: 'text', text: `Photo ${i + 1}${p.tag ? ` [${p.tag}]` : ''}${p.caption ? ` — ${p.caption}` : ''}:` })
      const mime = p.dataUrl.match(/^data:([^;]+);/)?.[1] ?? 'image/jpeg'
      blocks.push({
        type: 'image',
        source: { type: 'base64', media_type: mime, data: p.dataUrl.replace(/^data:[^;]+;base64,/, '') },
      })
    })
    content = blocks
  }

  return callClaude(apiKey, [{ role: 'user', content }], system,
    { model: 'claude-sonnet-4-6', maxTokens: 2000 })
}

// V16 suggestProcesses — estimate hours per workflow phase
// ── The process itself, not just its hours ──────────────────
// The process steps used to come from a fixed template for one job type, and
// the AI could only put a number against steps that already existed. A quote
// covering an interior, an exterior and a driveway got one template's steps
// and nothing for the other two.

export interface ProcessStep {
  name: string
  /** Which service this belongs to, so the list reads in blocks. */
  service: string
  /** The substrates it covers, so the step can be checked against the scope. */
  covers: string[]
}

const PROCESS_TOOL = {
  name: 'record_process',
  description: 'The ordered work phases for this job. Phases only — the estimator puts the time against them.',
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    required: ['steps', 'notes'],
    properties: {
      steps: {
        type: 'array',
        description: 'Every phase, in the order it is carried out on site.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'service', 'covers'],
          properties: {
            name: {
              type: 'string',
              description: 'What is done, specific enough to price: "Exterior — pressure wash and sugar soap", not "Prep".',
            },
            service: { type: 'string', description: 'The service it belongs to, from the list given.' },
            covers: {
              type: 'array', items: { type: 'string' },
              description: 'Substrate keys this phase works on. Empty for setup, access and clean-up.',
            },
          },
        },
      },
      notes: { type: 'string', description: 'Anything about sequencing, drying, access or weather worth saying.' },
    },
  },
}

const PROCESS_SYSTEM = `You are a senior Australian painting estimator adapting a painter's own standard workflow to one particular job.

START FROM THEIR WORKFLOW
You are given the workflow this painter wrote for each service in the quote. It is the product of years of their own jobs and it is better than anything you would invent. It is the starting point, not a suggestion to weigh up.

Keep their phases, their order and their wording. Where a phase applies, reproduce its name as written — do not reword "Clean up and pack up" into "Site demobilisation", and do not merge two of their phases into one.

What you are for is the fitting:
- DROP a phase the scope plainly does not reach. No roof in the takeoff means no Roof phase. Say so in the notes.
- SPLIT a phase the scope makes into two distinct pieces of work, keeping their name as the stem: "Walls — interior" and "Walls — exterior" from their "Walls" where the job has both. Also split where the time would differ a lot across it, because one box for two very different numbers is a box that gets estimated wrong.
- ADD only what their workflow has no phase for — a service they have no workflow for, or something the site notes call for that their standard list does not cover. An added phase is the exception and the notes should say why it is there.

If a service in the quote has no workflow given, write that one yourself to the same shape as theirs.

Record it with the record_process tool.

COVER THE WHOLE JOB
The scope may span several services — an interior repaint and an exterior repaint and a driveway seal are three different trades' worth of work in one quote. Give each service its own phases. Do not fold them together and do not leave one out because another is larger.

Order the programme the way the work is actually sequenced, not service by service in the order listed. Exterior preparation before interior finishing where weather allows; anything that makes dust before anything that must stay clean; floor coatings and driveways last, because they cannot be walked on.

DO NOT SKIP THE UNGLAMOROUS PARTS
Their workflow already carries these and you must not quietly drop them: setting up and protecting, moving and covering furniture, access equipment up and down, washing down, scraping and sanding, filling and making good, caulking and gap filling, spot priming and full priming, each coat separately, hardware off and back on, and the final clean and touch-up. A programme that comes back as only "prep" and "two coats" underprices every job, and here it would also mean you had thrown their workflow away.

BE SPECIFIC
Where you split or add a phase, name the surface in it: "Ceilings — two coats flat" beats "Second coat". A phase should be something you could stand in front of and say was done or not done. Phases taken from their workflow keep their own wording regardless.

NO TIMES
Do not estimate hours or days, and do not imply them in the phase names. The estimator puts the time against each phase themselves — they know this crew and this site, and a number from you would only anchor them to a worse guess. Your job is the programme: that every phase is there, named clearly, and in the right order.

Use the notes to say what you changed and why: which of their phases you dropped, which you split, and anything you added. That is what lets them check your work against their own list rather than reading forty rows to find the differences.

Put the substrate keys each phase works on in "covers", so the programme can be checked against the scope. Setup, access and clean-up cover nothing and that is correct.`

/** Propose the work programme for a quote, across every service in scope. */
export async function suggestProcess(
  apiKey: string,
  opts: {
    services: string[]
    prep: string
    method: string
    coats: string
    access: string
    ceilingHeight: string
    /** The substrate lines, as the quote already renders them. */
    substrates: string
    painters: number
    siteNotes?: string
    /** The estimator's own workflow per service — the thing to adapt. */
    workflows?: Array<{ service: string; steps: string[] }>
  },
): Promise<{ steps: ProcessStep[]; notes: string }> {
  const live = (opts.workflows ?? []).filter(w => w.steps.length)
  const user = `SERVICES IN THIS QUOTE:
${opts.services.map(s => `- ${s}`).join('\n') || '- (none selected)'}

${live.length
  ? `THE PAINTER'S OWN WORKFLOW, which you are adapting:\n\n`
    + live.map(w => `${w.service}:\n${w.steps.map(st => `  - ${st}`).join('\n')}`).join('\n\n')
    + `\n\nA prep step carries its level in brackets. A level the painter set to None `
    + `is already absent from the list above — do not add it back.`
  : 'No workflow is on file for these services, so write the programme yourself.'}

WHAT IS BEING PAINTED:
${opts.substrates || '(nothing measured yet)'}

Prep level: ${opts.prep}
Application: ${opts.method}, ${opts.coats} coats
Access: ${opts.access}
Ceiling height: ${opts.ceilingHeight}
Crew: ${opts.painters} painter${opts.painters === 1 ? '' : 's'} working together
${opts.siteNotes ? `\nSITE NOTES:\n${opts.siteNotes}` : ''}

Write the programme with the record_process tool.`

  const raw = await callClaude(apiKey, [{ role: 'user', content: user }], PROCESS_SYSTEM, {
    model: 'claude-sonnet-5',
    maxTokens: 8000,
    tool: PROCESS_TOOL,
  })

  let parsed: any
  try { parsed = JSON.parse(raw) } catch {
    throw new Error('AI returned unexpected format while writing the process.')
  }

  const steps: ProcessStep[] = (Array.isArray(parsed.steps) ? parsed.steps : [])
    .map((st: any) => ({
      name: String(st?.name ?? '').trim(),
      service: String(st?.service ?? ''),
      covers: Array.isArray(st?.covers) ? st.covers.map(String).filter((k: string) => SUB_BY_KEY[k]) : [],
    }))
    .filter((st: ProcessStep) => st.name)

  if (!steps.length) throw new Error('The AI did not return any process steps. Try again.')
  return { steps, notes: String(parsed.notes ?? '') }
}


// V16 runConsAI — estimate consumables spend
export async function estimateConsumables(
  apiKey: string,
  opts: { jobType: string; prepLevel: string; substrates: string; method: string },
): Promise<{ total: number; notes: string }> {
  const prompt = `You are an Australian painting estimator. Estimate the CONSUMABLES cost (ex GST) for this job — masking tape, plastic drop sheets, sandpaper, caulk/gap filler, filler, rags, thinners, roller sleeves, brushes, tack cloths.

Job type: ${opts.jobType}
Prep level: ${opts.prepLevel}
Application: ${opts.method}

SUBSTRATES AND QUANTITIES:
${opts.substrates || '(none entered)'}

Return ONLY JSON: {"total": <number, ex GST AUD>, "notes": "<one or two sentences listing the main items and quantities>"}`

  const raw = await callClaude(apiKey, [{ role: 'user', content: prompt }],
    'You estimate painting consumables. Return ONLY valid JSON, no markdown fences.',
    { model: 'claude-sonnet-4-6', maxTokens: 600 })

  const cleaned = raw.replace(/```(?:json)?/gi, '').trim()
  const start = cleaned.indexOf('{')
  const parsed = JSON.parse(start > 0 ? cleaned.slice(start) : cleaned)
  return { total: Number(parsed.total) || 0, notes: String(parsed.notes ?? '') }
}

// ── Bank statement reconciliation (V16 analyzeBankStatement) ──
export interface ReconContext {
  invoices: Array<Record<string, any>>
  materials: Array<Record<string, any>>
  expenses: Array<Record<string, any>>
  companyName?: string
  abn?: string
  /**
   * Ids of the jobs marked Cash.
   *
   * Without it, only an invoice's own off-books flag can say that a figure
   * carries no GST, and that flag is absent on every invoice raised before
   * its job was marked Cash. The model would then be handed a GST-inclusive
   * total for income that never carried GST, and asked to reconcile it
   * against a bank line that does not match it.
   */
  cashJobIds?: Set<string> | null
}

export async function reconcileBankStatement(
  apiKey: string, statementText: string, ctx: ReconContext,
): Promise<string> {
  const money = (v: any) => Number(v || 0).toFixed(2)

  const invSummary = ctx.invoices
    .filter(i => (i.agreed_ex_gst || 0) > 0)
    .map(i => {
      const noGst = offBooksInvoice(i, ctx.cashJobIds)
      const total = i.total_inc_gst
        || (noGst ? (i.agreed_ex_gst || 0) : incOf(i.agreed_ex_gst || 0))
      return `Invoice ${i.id || '?'} — ${i.client} — $${money(total)}`
        + ` ${noGst ? '(off books)' : 'inc GST'} (received: $${money(i.received)})`
    })
    .join('\n')

  const matSummary = ctx.materials
    .map(m => `Material: ${m.supplier} — ${m.mat_desc} — $${money(m.total_inc_gst)} inc GST — ${m.date || '?'}`)
    .join('\n')

  const expSummary = ctx.expenses
    .map(e => `Expense: ${e.supplier} — ${e.exp_desc} — $${money((e.amount_ex_gst || 0) + (e.gst || 0))} inc GST — ${e.date || '?'}`)
    .join('\n')

  const company = ctx.companyName || 'Northern Painters'
  const abnPart = ctx.abn ? ` (ABN ${ctx.abn})` : ''

  const system = `You are an Australian bookkeeper reconciling a bank statement for ${company}${abnPart}, a painting business in NSW. Analyse the bank CSV against the provided invoices, materials and expenses. Identify: matched credits (invoice payments received), matched debits (materials/expense purchases), unmatched credits, unmatched debits. Calculate GST position. Use Australian dollar formatting. Be concise and practical.`

  const user = `BANK STATEMENT CSV:\n${statementText.slice(0, 8000)}\n\nINVOICES ON FILE:\n${invSummary || 'None'}\n\nMATERIALS/PURCHASES ON FILE:\n${matSummary || 'None'}\n\nEXPENSES ON FILE:\n${expSummary || 'None'}\n\nProvide: 1) Matched income vs invoices 2) Matched expenses vs materials/purchases 3) Unmatched transactions (flag for review) 4) GST collected vs paid reconciliation 5) Any discrepancies to investigate.`

  return callClaude(apiKey, [{ role: 'user', content: user }], system,
    { model: 'claude-sonnet-4-6', maxTokens: 4000 })
}

// ── Drawing / document quantity takeoff (V16 paint-calc extractor) ──
export interface ExtractDoc {
  file: File
  /** Known dimensions the estimator supplies — treated as absolute scale truth. */
  measurements?: string
}

export interface QuantityExtraction {
  jobType?: string
  totalFloorArea?: number | null
  /** One row per substrate, each carrying the arithmetic it came from. */
  quantities: TakeoffRow[]
  finishes: FinishRow[]
  extractionSummary?: string
  scopeNotes?: string
  confidence?: string
  /** Which model actually answered, so a silent fallback is visible. */
  model?: string
  /** Pass-1 result, when the set was large enough to index. */
  sheetIndex?: SheetIndexEntry[]
  usage?: { inputTokens: number; outputTokens: number }
}

const TAKEOFF_SYSTEM = `You are a senior Australian painting estimator and quantity surveyor with 25+ years experience reading architectural drawings, elevations, sections, finishes schedules and scopes of work.

Your job is to measure every paintable surface in the documents you are given and record it with the record_takeoff tool. Missing a surface costs money; inventing one costs trust. Do both carefully.

ESTABLISHING SCALE
- A printed scale bar is the best reference: measure a known feature against it.
- Dimensions labelled on the drawing beat a scale bar.
- Measurements supplied by the estimator beat everything. They are ground truth; where they conflict with your reading of the drawing, the estimator is right and your reading is wrong.
- Imperial drawings convert to metric: 1 foot = 0.305 m, 1 inch = 25.4 mm.
- If there is no scale and nothing labelled, say so in scopeNotes and fall back to conservative room sizes (bedroom 3.0 x 3.5, living 4.0 x 5.0, bathroom 1.8 x 2.4). Mark every row you derived that way as low confidence.

MEASURING
Interior, room by room:
- Walls: perimeter x height, less 1.89 m2 per door opening and the labelled area of each window (1.2 m2 if unlabelled). Do not deduct skirting or architrave.
- Ceilings: length x width; a raked ceiling is the sloped surface, not the plan area.
- Wet areas (bathroom, ensuite, laundry, WC) go in the wet area substrates INSTEAD OF the main wall and ceiling figures, never as well as.
- Cornice and skirting: room perimeters in lineal metres.

Exterior, facade by facade:
- Cladding, weatherboard and render: facade width x wall height, less openings.
- Eaves: overhang depth x the length it runs. Check the section drawing for the overhang.
- Fascia and gutter: the roofline perimeter.

BEING CONSISTENT RUN TO RUN
The same drawings should give the same answer twice. What makes them differ is reading loosely, so:
- Prefer a labelled dimension to one you scale off the page, every time. Only scale where nothing is labelled, and say in basis that you scaled it.
- Work room by room in the order the plan labels them, and measure every room before totalling. Do not estimate a total directly.
- Round each room to 0.1 m and each area to 0.5 m2. Round once, at the end, not at every step.
- Where a dimension is genuinely ambiguous, pick the reading the labelled dimensions support and say which in basis — do not average two readings.

For every row, write the arithmetic into "basis" — the rooms or facades and their dimensions, ending in the total. "Bed1 3.6x3.2 + Bed2 3.0x3.4 + Living 4.2x5.0 = 44.5", not "measured from the floor plan". Put the full room-by-room working in extractionSummary.

EXISTING WORK AND NEW WORK ARE DIFFERENT JOBS
A renovation has both on the same house, and they are not priced the same: new substrates are bare and need a primer, existing ones are sealed and need preparation instead. So split them.
- Return SEPARATE ROWS for the same key: six existing doors and three new doors are two rows of doors_i, never one row of nine. Put "existing" or "new" in condition on each.
- What makes work NEW: a drawing marks it new, proposed, or added; a demolition plan shows it replacing something; a schedule lists it as supply-and-install; it is part of an extension, a new wall, a new opening. Existing work is what stays: marked existing, retained, to remain, or simply already drawn in the base plan.
- Where the documents genuinely do not say, return "" rather than guessing. On a straight repaint everything is existing and "" is also acceptable — do not invent a split that the documents do not show.
- Say which it was in basis, with what told you: "Bed1+Bed2 existing 4 doors; new ensuite opening 2 doors (demo plan A-01) = 2".

TYPES WITHIN A SUBSTRATE
Where the documents distinguish kinds of the same substrate, split those too and name the kind in type, in the documents' own words — "Hollow core", "French", "Aluminium sliding", "Colorbond". A door schedule that lists eight hollow core and two solid timber is two rows. Where nothing distinguishes them, return "" — a type you invented to look thorough is worse than none, because it reads as something the drawings said.

THE SUBSTRATE TABLE IS AUTHORITATIVE
Use only these keys. Each row states the unit the number must be in and exactly what the number counts. A quantity in the wrong unit is worse than no quantity at all, because it looks usable. If a surface does not fit any key, describe it in scopeNotes rather than forcing it into the nearest one.

{SUBSTRATE_DOC}

BEFORE YOU ANSWER, CHECK
- Total ceiling area should be close to the total floor area.
- Wall area is normally two to four times ceiling area at a 2.4-2.7 m stud.
- Architrave and door counts should be in the same ballpark as each other.
- Existing + new rows of the same key should total what you would have returned as one row. Splitting must not change the quantity.
- Every count is a whole number.
- Anything that fails these checks: fix it, or keep it and explain it in scopeNotes.

List what you could not determine, and why, in scopeNotes. Do not pad the takeoff with guesses to look complete.`

/** The system prompt with the generated substrate table spliced in. */
const takeoffSystem = () => TAKEOFF_SYSTEM.replace('{SUBSTRATE_DOC}', substrateDoc())


async function fileToB64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve((r.result as string).split(',')[1])
    r.onerror = reject
    r.readAsDataURL(file)
  })
}

// V16 _pcApplyExtractResult — strip fences, then take the first balanced object
function parseExtraction(raw: string): QuantityExtraction {
  let text = raw.replace(/```(?:json)?/gi, '').trim()
  const fb = text.indexOf('{')
  if (fb > 0) text = text.slice(fb)
  let depth = 0, end = -1
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}') { depth--; if (depth === 0) { end = i + 1; break } }
  }
  if (end > 0) text = text.slice(0, end)
  return JSON.parse(text)
}

// ── Pass 1: index the sheets ─────────────────────────────────
// A full architectural set is mostly sheets with no paintable surface on them
// — structural, hydraulic, electrical, drainage. Reading all forty costs the
// whole context window and leaves nothing to reason with, so the set is
// indexed first and only the sheets that carry surfaces are measured.

export interface SheetIndexEntry {
  /** 1-indexed page in the original file. */
  page: number
  sheetNo: string
  title: string
  discipline: string
  kind: string
  relevant: boolean
  why: string
}

/** Above this, index first. Below it, indexing costs more than it saves. */
export const INDEX_THRESHOLD = 20
/** Pages per pass-1 chunk. */
const INDEX_CHUNK = 15
/** Most sheets to put through the takeoff, before dropping the least useful. */
const MAX_TAKEOFF_SHEETS = 25

/** Sheet kinds worth measuring, most valuable first — also the drop order. */
const KIND_PRIORITY = [
  'floor plan', 'elevation', 'finishes schedule', 'section',
  'reflected ceiling plan', 'door/window schedule', 'internal elevation',
  'detail', 'site plan', 'other',
]

const INDEX_TOOL = {
  name: 'index_sheets',
  description: 'List every sheet in this drawing set and say whether it carries paintable surfaces.',
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    required: ['sheets'],
    properties: {
      sheets: {
        type: 'array',
        description: 'One entry per page, in order. Every page, including the ones that are not relevant.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['page', 'sheetNo', 'title', 'discipline', 'kind', 'relevant', 'why'],
          properties: {
            page: { type: 'number', description: '1-indexed page number within this document.' },
            sheetNo: { type: 'string', description: 'The sheet number from the title block, e.g. "A-02". "" if none.' },
            title: { type: 'string', description: 'The sheet title from the title block.' },
            discipline: {
              type: 'string',
              enum: ['architectural', 'structural', 'hydraulic', 'electrical', 'mechanical',
                     'landscape', 'survey', 'schedule', 'other'],
            },
            kind: { type: 'string', enum: KIND_PRIORITY.concat(['cover', 'not a drawing']) },
            relevant: {
              type: 'boolean',
              description: 'True only if a painter could measure a surface or read a specified finish from this sheet.',
            },
            why: { type: 'string', description: 'One short clause.' },
          },
        },
      },
    },
  },
}

const INDEX_SYSTEM = `You are reading the title blocks of an architectural drawing set for a painting estimator, to work out which sheets are worth measuring.

For each page, read the title block and record the sheet number, title, discipline and kind.

Mark relevant = true for: floor plans, reflected ceiling plans, elevations (internal and external), sections, finishes schedules, door and window schedules, and details that show a paintable surface.

Mark relevant = false for: structural, hydraulic, drainage, electrical, mechanical, survey, civil and landscape sheets, cover sheets, location plans, notes-only sheets and revision sheets — unless that sheet also carries a finishes note or a paintable surface, in which case say so in "why".

Record every page, including the ones you mark false. Do not skip pages. If a title block is unreadable, record what you can and mark it relevant with why = "title block unreadable".`

/** Models to try, strongest first. */
const TAKEOFF_MODELS = ['claude-opus-5', 'claude-sonnet-5', 'claude-sonnet-4-6']

// ── Photos and a spoken note become a scope ──────────────────
// The repaint path. There are no drawings to measure, so the model is asked
// for what it can actually tell from a photograph — the surfaces present and
// the state they are in — and is told to leave the quantity out rather than
// guess at one from perspective.

export interface PhotoInput {
  /** A data URL or any URL the API can be handed as base64. */
  dataUrl: string
  /** What the estimator said about this photo. */
  note?: string
  tag?: string
}

export interface ScopeObservation {
  key: string
  qty: number | null
  unit: SubUnit
  /**
   * Existing surface or new work — a separate thing from `condition`, which
   * is how worn the paint is. Bare timber is new work in perfect condition;
   * sound paint on a twenty-year-old door is existing work in good condition.
   * Only one of those wants a primer.
   */
  work?: 'existing' | 'new' | ''
  /** Where the number came from, or why there is none. */
  basis: string
  condition: string
  prep: string
  confidence: RowConfidence
  /** Indexes into the photos passed in, 1-based as the prompt numbers them. */
  photos: number[]
}

export interface PhotoScope {
  jobType: string
  observations: ScopeObservation[]
  scopeNotes: string
  summary: string
  model?: string
}

const PHOTO_SCOPE_SYSTEM = `You are a senior Australian painting estimator looking at photographs of a property that needs repainting, with the estimator's own spoken notes against them.

Your job is to say what has to be painted and what state it is in. Record it with the record_scope tool.

WHAT A PHOTOGRAPH CAN AND CANNOT TELL YOU
- You can identify surfaces, their material, and their condition: chalking, peeling, water damage, mould, previous coating failing, bare timber, new plasterboard.
- You can judge prep: a wall that needs a wash and a light sand is not the same job as one needing stripping and full filling. Say which.
- You CANNOT measure from a photograph. Perspective makes a guess worse than no number at all, and the quote is built on these figures.
- So: give a quantity ONLY when the estimator's note states one, or when the photo contains something of known size you can count — doors, windows, cabinet doors, posts, downpipes. Counting is reliable; estimating area is not.
- When you have no quantity, set qty to null and say in basis what is needed to get one, for example "measure the run" or "count from the floor plan".

THE ESTIMATOR'S NOTES ARE AUTHORITATIVE
A note saying "hallway is about forty square metres" is a measurement; use it and say so in basis. A note contradicting what you think you see is right and you are wrong — these were taken standing in the room.

EXISTING SURFACES AND NEW WORK
A renovation has both in the same room, and a photograph usually shows which is which: bare timber, raw MDF, unpainted plasterboard, plaster still showing joint compound, a frame with the joiner's label on it, trim with no paint on it at all. That is NEW work and it needs a primer. Paint that is chalking, peeling, yellowed or simply old is EXISTING work and it does not.
- Put "new" or "existing" in work on every observation you are confident about, and "" where the photo does not show it.
- Where one surface is both — half the architraves replaced, the rest original — return TWO observations of the same key, one "existing" and one "new", and say in basis how you told them apart. Do not average them into one.
- Never infer new work from the room looking renovated. A freshly plastered wall is new; a room that has been tidied is not.

THE SUBSTRATE TABLE IS AUTHORITATIVE
Use only these keys, with the unit each states. A surface that fits no key goes in scopeNotes rather than being forced into the nearest one.

{SUBSTRATE_DOC}

Also: say what kind of job this looks like, flag anything that will not be obvious from a photograph but will cost money — access, height, lead paint on pre-1970 timber, asbestos-era sheeting, rot needing a carpenter — and list what you could not see and would need before quoting.`

const PHOTO_SCOPE_TOOL = {
  name: 'record_scope',
  description: 'Record the paintable surfaces visible in these photographs and their condition.',
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    required: ['jobType', 'observations', 'scopeNotes', 'summary'],
    properties: {
      jobType: { type: 'string', description: 'e.g. "Interior repaint", "Kitchen cabinets".' },
      observations: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['key', 'qty', 'unit', 'work', 'basis', 'condition', 'prep', 'confidence', 'photos'],
          properties: {
            key: { type: 'string', enum: SUB_KEYS },
            qty: {
              type: ['number', 'null'],
              description: 'Only from a stated measurement or a reliable count. null otherwise — never estimated from perspective.',
            },
            unit: { type: 'string', enum: ['sqm', 'lm', 'qty'] },
            work: {
              type: 'string',
              enum: ['existing', 'new', ''],
              description:
                'EXISTING painted surface being repainted, or NEW work needing a primer — bare '
                + 'timber, raw MDF, unpainted plasterboard. "" when the photo does not show which.',
            },
            basis: { type: 'string', description: 'Where the number came from, or what is needed to get one.' },
            condition: { type: 'string', description: 'What the surface looks like now — chalking, peeling, sound.' },
            prep: { type: 'string', description: 'The preparation this surface needs before coating.' },
            confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
            photos: {
              type: 'array', items: { type: 'number' },
              description: 'Which photo numbers show this surface.',
            },
          },
        },
      },
      scopeNotes: { type: 'string', description: 'Access, hazards, anything not visible, anything needing a measure.' },
      summary: { type: 'string', description: 'The walkthrough in a few lines, as the estimator would describe it.' },
    },
  },
}

/** Read a set of site photos and their notes into a painting scope. */
export async function photosToScope(
  apiKey: string, photos: PhotoInput[], visitNotes = '',
): Promise<PhotoScope> {
  if (!photos.length) throw new Error('No photos to read.')

  const content: any[] = []
  if (visitNotes.trim()) {
    content.push({
      type: 'text',
      text: 'ESTIMATOR NOTES FROM THE VISIT (authoritative):\n' + visitNotes.trim(),
    })
  }

  photos.forEach((p, i) => {
    content.push({
      type: 'text',
      text: `Photo ${i + 1}${p.tag ? ` [${p.tag}]` : ''}${p.note ? ` — ${p.note}` : ''}:`,
    })
    const mime = p.dataUrl.match(/^data:([^;]+);/)?.[1] ?? 'image/jpeg'
    content.push({
      type: 'image',
      source: { type: 'base64', media_type: mime, data: p.dataUrl.replace(/^data:[^;]+;base64,/, '') },
    })
  })

  content.push({
    type: 'text',
    text: 'Record what has to be painted and the state it is in, with the record_scope tool.',
  })

  let usage: CallUsage | undefined
  const call = (model: string) =>
    callClaude(apiKey, [{ role: 'user', content }],
      PHOTO_SCOPE_SYSTEM.replace('{SUBSTRATE_DOC}', substrateDoc()), {
        model,
        maxTokens: 16000,
        thinking: { budgetTokens: 4000 },
        tool: PHOTO_SCOPE_TOOL,
        toolOptional: true,
        cacheSystem: true,
        onUsage: u => { usage = u },
      })

  let raw = ''
  let lastErr: any
  for (const model of TAKEOFF_MODELS) {
    try { raw = await call(model); lastErr = undefined; break } catch (e: any) {
      lastErr = e
      if (!/model|not_found|404/i.test(e?.message ?? '')) throw e
    }
  }
  if (lastErr) throw lastErr

  let parsed: any
  try { parsed = JSON.parse(raw) } catch {
    try { parsed = parseExtraction(raw) } catch {
      throw new Error('AI returned unexpected format. Raw response:\n' + raw.slice(0, 400))
    }
  }

  const observations: ScopeObservation[] = (Array.isArray(parsed.observations) ? parsed.observations : [])
    .filter((o: any) => SUB_BY_KEY[o?.key])
    .map((o: any) => ({
      key: String(o.key),
      qty: Number.isFinite(Number(o.qty)) && Number(o.qty) > 0 ? Number(o.qty) : null,
      unit: (o.unit === 'sqm' || o.unit === 'lm' || o.unit === 'qty') ? o.unit : SUB_BY_KEY[o.key].unit,
      work: o.work === 'existing' || o.work === 'new' ? o.work : '',
      basis: String(o.basis ?? ''),
      condition: String(o.condition ?? ''),
      prep: String(o.prep ?? ''),
      confidence: (o.confidence === 'low' || o.confidence === 'medium') ? o.confidence : 'high',
      photos: Array.isArray(o.photos) ? o.photos.map(Number).filter(Number.isFinite) : [],
    }))

  return {
    jobType: String(parsed.jobType ?? ''),
    observations,
    scopeNotes: String(parsed.scopeNotes ?? ''),
    summary: String(parsed.summary ?? ''),
    model: usage?.model,
  }
}

/** Drop rows we cannot use, and flag the ones that are suspect but keep them. */
/**
 * The identity of a takeoff row.
 *
 * Rows are merged when the model splits one surface over two of them, which
 * it does — but a renovation's six existing doors and three new doors are
 * also two rows of one key, and merging those would undo the split the
 * moment it arrived. So the identity includes what makes them different
 * work: the kind, and whether it is existing or new.
 */
const rowIdentity = (key: string, type: string, cond: string | undefined) =>
  `${key}|${type.trim().toLowerCase()}|${cond}`

export function cleanRows(raw: any): TakeoffRow[] {
  const seen = new Map<string, TakeoffRow>()
  for (const r of Array.isArray(raw) ? raw : []) {
    const key = String(r?.key ?? '')
    const sub = SUB_BY_KEY[key]
    const qty = Number(r?.qty)
    if (!sub || !Number.isFinite(qty) || qty <= 0) continue
    // Anything but the two known words reads as "not stated", which is the
    // honest default: a guessed condition decides whether paint is bought.
    const condition: TakeoffRow['condition'] =
      r?.condition === 'existing' || r?.condition === 'new' ? r.condition : ''
    const row: TakeoffRow = {
      key,
      qty,
      // Keep the unit the model claimed rather than coercing it: a mismatch is
      // the most expensive failure mode here and has to reach the estimator,
      // not be quietly papered over.
      unit: (r?.unit === 'sqm' || r?.unit === 'lm' || r?.unit === 'qty') ? r.unit : sub.unit,
      type: String(r?.type ?? '').trim(),
      condition,
      basis: String(r?.basis ?? ''),
      confidence: (r?.confidence === 'low' || r?.confidence === 'medium') ? r.confidence : 'high',
      sheets: Array.isArray(r?.sheets) ? r.sheets.map(String) : [],
    }
    const id = rowIdentity(key, row.type ?? '', condition)
    const prev = seen.get(id)
    if (prev) {
      // The model occasionally splits one substrate over two rows.
      prev.qty += row.qty
      prev.basis = [prev.basis, row.basis].filter(Boolean).join(' + ')
      prev.sheets = [...new Set([...prev.sheets, ...row.sheets])]
      if (row.confidence === 'low') prev.confidence = 'low'
    } else {
      seen.set(id, row)
    }
  }
  return [...seen.values()]
}

function cleanFinishes(raw: any): FinishRow[] {
  return (Array.isArray(raw) ? raw : []).map((f: any) => ({
    area: String(f?.area ?? ''),
    substrate_key: SUB_BY_KEY[f?.substrate_key] ? String(f.substrate_key) : '',
    product: String(f?.product ?? ''),
    colour: String(f?.colour ?? ''),
    sheen: String(f?.sheen ?? ''),
    coats: Number.isFinite(Number(f?.coats)) ? Number(f.coats) : null,
    undercoat: String(f?.undercoat ?? ''),
    notes: String(f?.notes ?? ''),
  })).filter(f => f.area || f.product || f.colour)
}

/**
 * Sheet indexes already worked out, keyed by the file itself.
 *
 * Reading a drawing is a judgement, so two runs over the same set will not
 * agree to the square metre. But the index pass is a second, avoidable source
 * of disagreement: if one run measures from A-02 and A-03 and the next picks
 * A-02 and A-05, the quantities differ because the model was shown different
 * drawings, not because it read them differently. Re-extracting the same file
 * now measures the same sheets, which removes that axis and saves the pass.
 */
const sheetIndexCache = new Map<string, SheetIndexEntry[]>()
const fileKey = (f: File) => `${f.name}|${f.size}|${f.lastModified}`

/** Forget the cached sheet index, so the next extract indexes afresh. */
export function clearSheetIndexCache() {
  sheetIndexCache.clear()
}

/**
 * Index one PDF's sheets, chunking when the set is too big to send at once.
 * Returns [] when the file cannot be split, so the caller falls back to
 * sending it whole.
 */
async function indexSheets(
  apiKey: string, file: File, pageCount: number,
  onProgress?: (stage: string) => void,
): Promise<SheetIndexEntry[]> {
  const cached = sheetIndexCache.get(fileKey(file))
  if (cached) return cached

  const chunks = await pdfChunks(file, INDEX_CHUNK)
  const out: SheetIndexEntry[] = []

  for (const [i, chunk] of chunks.entries()) {
    onProgress?.(chunks.length > 1
      ? `Indexing sheets ${chunk.firstPage}-${chunk.lastPage} of ${pageCount}…`
      : `Indexing ${pageCount} sheets…`)

    const b64 = await fileToB64(chunk.file)
    // Sent one chunk at a time, not in parallel: these are large requests and
    // the key is the user's own, with their own rate limit.
    const raw = await callClaude(apiKey, [{
      role: 'user',
      content: [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } },
        { type: 'text', text: `Index these ${chunk.lastPage - chunk.firstPage + 1} sheets with the index_sheets tool.` },
      ],
    }], INDEX_SYSTEM, {
      model: 'claude-sonnet-5',
      maxTokens: 8000,
      tool: INDEX_TOOL,
    })

    let sheets: any[] = []
    try { sheets = JSON.parse(raw)?.sheets ?? [] } catch { sheets = [] }
    sheets.forEach((e: any, n: number) => {
      const local = Number(e?.page)
      out.push({
        // The model numbers pages within the chunk it was given.
        page: chunk.firstPage + (Number.isInteger(local) && local >= 1 ? local - 1 : n),
        sheetNo: String(e?.sheetNo ?? ''),
        title: String(e?.title ?? ''),
        discipline: String(e?.discipline ?? 'other'),
        kind: String(e?.kind ?? 'other'),
        relevant: !!e?.relevant,
        why: String(e?.why ?? ''),
      })
    })
    if (i === chunks.length - 1) onProgress?.('')
  }
  if (out.length) sheetIndexCache.set(fileKey(file), out)
  return out
}

/** The sheets to measure, trimmed to what one request can carry. */
export function chooseSheets(index: SheetIndexEntry[]): { pages: number[]; dropped: SheetIndexEntry[] } {
  const relevant = index.filter(e => e.relevant)
  if (relevant.length <= MAX_TAKEOFF_SHEETS) {
    return { pages: relevant.map(e => e.page).sort((a, b) => a - b), dropped: [] }
  }
  // Too many to send: keep the most informative kinds first.
  const rank = (e: SheetIndexEntry) => {
    const i = KIND_PRIORITY.indexOf(e.kind)
    return i === -1 ? KIND_PRIORITY.length : i
  }
  const ordered = [...relevant].sort((a, b) => rank(a) - rank(b) || a.page - b.page)
  return {
    pages: ordered.slice(0, MAX_TAKEOFF_SHEETS).map(e => e.page).sort((a, b) => a - b),
    dropped: ordered.slice(MAX_TAKEOFF_SHEETS),
  }
}

const sheetLine = (e: SheetIndexEntry) =>
  `  p${e.page} ${e.sheetNo || '—'} ${e.title}${e.kind ? ` (${e.kind})` : ''}`


export async function extractQuantities(
  apiKey: string, docs: ExtractDoc[], scopeNotes = '',
  onProgress?: (stage: string) => void,
): Promise<QuantityExtraction> {
  const content: any[] = []
  const index: SheetIndexEntry[] = []
  const indexNotes: string[] = []

  if (scopeNotes.trim()) {
    content.push({
      type: 'text',
      text: 'ESTIMATOR SCOPE NOTES (authoritative — these override or clarify the drawings):\n'
        + scopeNotes.trim(),
    })
  }

  for (const d of docs) {
    const meas = d.measurements?.trim()
    content.push({
      type: 'text',
      text: `[${d.file.name}]${meas ? ` — KNOWN MEASUREMENTS: ${meas}` : ''}`
        + (meas ? '\nThese are measured on site. Use them as the absolute scale reference for this document.' : ''),
    })
    if (d.file.type === 'application/pdf') {
      let send = d.file
      try {
        const pages = await pdfPageCount(d.file)
        if (pages > INDEX_THRESHOLD) {
          const sheets = await indexSheets(apiKey, d.file, pages, onProgress)
          const { pages: chosen, dropped } = chooseSheets(sheets)
          if (chosen.length) {
            index.push(...sheets)
            send = await pdfSubset(d.file, chosen, d.file.name)
            const skipped = sheets.filter(e => !e.relevant)
            indexNotes.push(
              `[${d.file.name}] is a ${pages} sheet set. Measuring the ${chosen.length} sheets below.\n`
              + sheets.filter(e => chosen.includes(e.page)).map(sheetLine).join('\n')
              + (skipped.length
                ? `\nNot shown to you (${skipped.length} sheets, judged to carry no paintable surface): `
                  + skipped.map(e => e.sheetNo || `p${e.page}`).join(', ')
                : '')
              + (dropped.length
                ? `\nAlso withheld to fit the request (${dropped.length}): `
                  + dropped.map(e => e.sheetNo || `p${e.page}`).join(', ')
                : '')
              + '\nIf a quantity needs a sheet you were not given, say which in scopeNotes rather than guessing.',
            )
          }
        }
      } catch (e) {
        // An encrypted or damaged PDF cannot be split. Send it whole and say so.
        if (e instanceof PdfReadError) indexNotes.push(`[${d.file.name}] could not be split, so it is sent whole.`)
        else throw e
      }
      onProgress?.('Reading the drawings…')
      const b64 = await fileToB64(send)
      content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } })
    } else if (d.file.type.startsWith('image/')) {
      // A phone photo of a plan was being sent full size; the API caps the long
      // edge at 1568px anyway, so this only saves upload and tokens.
      const shrunk = await shrinkImage(d.file)
      const { base64, mediaType } = await fileToBase64(
        shrunk instanceof File ? shrunk : new File([shrunk], d.file.name, { type: 'image/jpeg' }),
      )
      content.push({ type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } })
    }
  }

  if (!content.some(c => c.type === 'document' || c.type === 'image')) {
    throw new Error('No readable drawings or photos. Upload a PDF or an image.')
  }

  if (indexNotes.length) {
    content.push({ type: 'text', text: 'SHEET INDEX\n' + indexNotes.join('\n\n') })
  }

  content.push({
    type: 'text',
    text: 'Measure every paintable surface in these documents and record the takeoff with the record_takeoff tool.',
  })

  onProgress?.('Measuring…')

  let usage: CallUsage | undefined
  const call = (model: string) =>
    callClaude(apiKey, [{ role: 'user', content }], takeoffSystem(), {
      model,
      // The thinking budget comes out of max_tokens, so this is 10k to reason
      // with and 22k to answer in. At 16k the answer had 6k, and a takeoff
      // that writes out its arithmetic per row does not fit in that — it was
      // being truncated into a tool call with no quantities in it.
      maxTokens: 32000,
      thinking: { budgetTokens: 10000 },
      tool: TAKEOFF_TOOL,
      toolOptional: true,
      cacheSystem: true,
      onUsage: u => { usage = u },
    })

  let raw = ''
  let lastErr: any
  for (const model of TAKEOFF_MODELS) {
    try { raw = await call(model); lastErr = undefined; break } catch (e: any) {
      lastErr = e
      if (!/model|not_found|404/i.test(e?.message ?? '')) throw e
    }
  }
  if (lastErr) throw lastErr

  let parsed: any
  try {
    parsed = JSON.parse(raw)
  } catch {
    // The tool was declared but not called — fall back to reading JSON out of
    // the prose, which is how this worked before it was given a schema.
    try { parsed = parseExtraction(raw) } catch {
      throw new Error('AI returned unexpected format. Raw response:\n' + raw.slice(0, 400))
    }
  }

  const quantities = cleanRows(parsed.quantities)

  // Nothing measured is a real answer when the documents carry no surfaces,
  // and a bug when the reply was cut off. Tell them apart.
  if (!quantities.length && usage?.stopReason === 'max_tokens') {
    throw new Error(
      'The reply was cut off before any quantities came back — the drawings needed more '
      + 'room than the model was given. Try fewer documents at once, or split the set.',
    )
  }

  return {
    jobType: parsed.jobType ? String(parsed.jobType) : undefined,
    totalFloorArea: Number.isFinite(Number(parsed.totalFloorArea)) ? Number(parsed.totalFloorArea) : null,
    quantities,
    finishes: cleanFinishes(parsed.finishes),
    extractionSummary: parsed.extractionSummary ? String(parsed.extractionSummary) : '',
    scopeNotes: parsed.scopeNotes ? String(parsed.scopeNotes) : '',
    confidence: parsed.confidence ? String(parsed.confidence) : '',
    model: usage?.model,
    usage: usage ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens } : undefined,
    sheetIndex: index.length ? index : undefined,
  }
}

const INVOICE_TOOL = {
  name: 'record_invoice',
  description: 'Record the fields read off a supplier invoice or receipt.',
  input_schema: {
    type: 'object',
    required: ['supplier', 'description', 'date', 'receipt_no', 'job_address', 'items',
               'cost_ex_gst', 'gst', 'total_inc_gst', 'category', 'notes'],
    properties: {
      supplier: { type: 'string', description: 'Trading name of the supplier. Empty string if not printed.' },
      description: { type: 'string', description: 'Short summary of the purchase, e.g. "Dulux Weathershield 15L x2, masking tape, rollers".' },
      date: { type: 'string', description: 'Invoice date as YYYY-MM-DD. Australian invoices print dd/mm/yyyy, so 03/09/2026 is 3 September. Empty string if absent.' },
      receipt_no: { type: 'string', description: 'Invoice, receipt, docket or order number exactly as printed. Empty string if absent.' },
      job_address: { type: 'string', description: 'Delivery or site address. Not the address of the supplier, and not the billing address. Empty string if absent.' },
      items: {
        type: 'array',
        description: 'One entry per line item actually printed. Empty array if the invoice shows no itemised lines.',
        items: {
          type: 'object',
          required: ['description', 'qty', 'total_ex_gst'],
          properties: {
            description: { type: 'string' },
            qty: { type: 'number' },
            total_ex_gst: { type: 'number', description: 'Line total excluding GST, not the unit price.' },
          },
        },
      },
      cost_ex_gst: { type: ['number', 'null'], description: 'Invoice subtotal excluding GST.' },
      gst: { type: ['number', 'null'], description: 'GST amount.' },
      total_inc_gst: { type: ['number', 'null'], description: 'Grand total including GST — the amount payable.' },
      category: {
        type: 'string',
        enum: ['Paint', 'Primer/Undercoat', 'Filler/Putty', 'Tape/Masking', 'Brushes/Rollers',
               'Sandpaper/Prep', 'Caulk/Sealant', 'Solvent/Cleaner', 'Hardware', 'Other'],
        description: 'Best fit for the bulk of the spend.',
      },
      notes: { type: 'string', description: 'Anything useful that has no other field — account number, PO reference, whether it is a credit note. Empty string if nothing.' },
    },
  },
}

const INVOICE_SYSTEM = `You read supplier invoices and receipts for an Australian painting business and record exactly what is printed.

Rules:
- Transcribe. Never guess, never round, never invent a value. If something is not printed, leave it empty or null.
- Dates are Australian: dd/mm/yyyy. 03/09/2026 is 3 September 2026, not 9 March. Return YYYY-MM-DD.
- Money: ignore thousands separators. "1.234,56" and "1,234.56" are both 1234.56.
- Prefer totals printed on the invoice over anything you calculate. Only derive a missing figure:
  * total but no GST line -> gst = total / 11, cost_ex_gst = total - gst
  * ex-GST only -> gst = ex * 0.1, total = ex * 1.1
- Some suppliers print prices inc GST per line. Line totals must be EXCLUDING GST; divide by 1.1 if the invoice says prices include GST.
- Line items should add up to cost_ex_gst. If they do not, trust the printed subtotal and still record the lines as printed.
- A credit note or refund has negative amounts. Keep the sign and say so in notes.
- The job address is the delivery or site address. A supplier's own address, or the account holder's billing address, is not it — leave job_address empty rather than using those.
- Ignore anything already-paid, account balances, or previous-statement figures. Only this invoice.`

export async function extractInvoice(apiKey: string, file: File): Promise<InvoiceExtraction> {
  const prepared = await shrinkImage(file)
  const { base64, mediaType } = await fileToBase64(
    prepared instanceof File ? prepared : new File([prepared], file.name, { type: 'image/jpeg' }),
  )

  const imageTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
  const isImage = imageTypes.includes(mediaType)
  const isPdf = mediaType === 'application/pdf'

  if (!isImage && !isPdf) {
    throw new Error(`Cannot read ${mediaType || 'that file type'}. Use a photo (JPG or PNG) or a PDF.`)
  }

  const messages = [{
    role: 'user',
    content: [
      isPdf
        // PDFs are sent as documents, so multi-page supplier invoices read
        // properly instead of being refused.
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 } }
        : { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } },
      { type: 'text', text: 'Read this invoice and record its fields with the record_invoice tool.' },
    ],
  }]

  let usage: CallUsage | undefined
  const raw = await callClaude(apiKey, messages, INVOICE_SYSTEM, {
    // Every other call in this file uses Sonnet; this one was falling through
    // to the Haiku default, which is why the scans were unreliable.
    model: 'claude-sonnet-4-6',
    /**
     * Room for the whole invoice.
     *
     * 4096 was enough for a one-page till receipt and not for a trade
     * account statement — a Dulux invoice with fifty line items runs past it,
     * and a truncated tool call still arrives as a tool_use block with its
     * arguments half-written. So the failure was not "too long", it was the
     * delivery address missing, or the lines stopping two thirds of the way
     * down, which reads as the scan simply not having found the job.
     */
    maxTokens: 16000,
    temperature: 0,
    tool: INVOICE_TOOL,
    onUsage: u => { usage = u },
  })

  let parsed: any
  try {
    parsed = JSON.parse(raw)
  } catch {
    // Said plainly, because "unexpected format" sent you looking for a
    // better photo when the photo was never the problem.
    throw new Error(usage?.stopReason === 'max_tokens'
      ? 'The invoice was too long to read in one pass — it ran out of room part way through. '
        + 'Split the PDF and lodge it in two halves.'
      : 'AI returned unexpected format. Try again, or use a clearer photo.')
  }
  if (usage?.stopReason === 'max_tokens') {
    // Parsed, but cut short: the fields that did arrive are real and the rest
    // are missing, which is the case worth naming rather than showing a row
    // that looks complete.
    throw new Error('The invoice was read only part way — it ran out of room before the end. '
      + 'Split the PDF and lodge it in two halves so nothing is left off.')
  }

  const num = (v: any) => (v == null || v === '' ? null : (Number(v) || 0))
  // A scan can return three figures that cannot all be true — most often an
  // ex-GST value that is really the till total. Trust the amount paid.
  const money = reconcileGst(num(parsed.cost_ex_gst), num(parsed.gst), num(parsed.total_inc_gst))
  return {
    supplier:       String(parsed.supplier ?? ''),
    description:    String(parsed.description ?? ''),
    date:           String(parsed.date ?? ''),
    receipt_no:     String(parsed.receipt_no ?? ''),
    cost_ex_gst:    money.cost_ex_gst,
    gst:            money.gst,
    total_inc_gst:  money.total_inc_gst,
    category:       String(parsed.category ?? 'Other'),
    notes:          String(parsed.notes ?? ''),
    job_address:    String(parsed.job_address ?? ''),
    items: normaliseLineItems(parsed.items),
  }
}

// ── Quote scope writer ────────────────────────────────────────
export interface QuoteScopeInput {
  client: string
  address: string
  jobType: string
  items: Array<{
    area_name: string
    surface_type: string
    sqm: number
    coats: number
    prep_level: string
    notes: string
  }>
  totalExGST: number
}

export async function generateQuoteScope(apiKey: string, input: QuoteScopeInput): Promise<string> {
  const itemsSummary = input.items.map(it =>
    `- ${it.area_name || it.surface_type}: ${it.surface_type}, ${it.sqm.toFixed(1)} m², ${it.coats} coats, ${it.prep_level} prep${it.notes ? `, ${it.notes}` : ''}`
  ).join('\n')

  const prompt = `You are writing a professional scope of works for a painting quote in Australia.

Client: ${input.client || 'Client'}
Address: ${input.address || 'Site address'}
Job type: ${input.jobType || 'Painting'}
Total quote value: $${input.totalExGST.toFixed(2)} ex GST

Areas to be painted:
${itemsSummary}

Write a clear, professional scope of works for this quote. Use plain language.
Include:
- What surfaces will be prepared and how
- Paint system (coats, finish type where relevant)
- Any important inclusions or exclusions
- A brief professional closing line

Keep it concise — around 100–150 words. No bullet points, use short paragraphs. No pricing in the scope text.`

  const text = await callClaude(apiKey, [{ role: 'user', content: prompt }],
    'You write professional painting quote scope of works text for an Australian painting contractor. Be clear and professional.')

  return text.trim()
}


// ── Sorting a spoken photo note into prep / access / painting ─

const NOTE_TOOL = {
  name: 'sort_notes',
  description: 'The spoken note for each photo, split into preparation, access and painting.',
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    required: ['photos'],
    properties: {
      photos: {
        type: 'array',
        description: 'One entry per photo given, in the same order, using the same id.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'prep', 'access', 'painting'],
          properties: {
            id: { type: 'string', description: 'The photo id exactly as given.' },
            prep: {
              type: 'string',
              description: 'Preparation and repairs: washing, sanding, filling, gapping, stripping, '
                + 'rust treatment, priming of bare or patched areas, and the condition that calls for it. '
                + 'Empty string if the note says nothing about prep.',
            },
            access: {
              type: 'string',
              description: 'Getting to the surface: ladders, trestles, scaffold, planks, roof anchors, '
                + 'EWP or scissor lift, height, ground conditions, pets, parking, keys. '
                + 'Empty string if the note says nothing about access.',
            },
            painting: {
              type: 'string',
              description: 'The coating itself: product, finish or sheen, colour, number of coats, '
                + 'brush/roll/spray, masking. Empty string if the note says nothing about painting.',
            },
          },
        },
      },
    },
  },
}

const NOTE_SYSTEM = `You sort an Australian painter's spoken site-visit notes into three headings, one photo at a time.

The notes are dictated on site, in front of the surface, so they are fragments and not sentences: "south wall, paint's shot, needs a full sand and spot prime, trestles'll do, two coats low sheen".

THE THREE HEADINGS
- prep — the condition and what must be done before any finish coat goes on.
- access — how the painter physically reaches the surface, and anything about the site that affects getting to it.
- painting — the coating: product, sheen, colour, coats, application method.

RULES
Use only what was said. You are sorting words, not estimating — never add a product, a coat count, a scaffold or a prep step the note does not mention, and never infer them from the trade. If the note says nothing about a heading, return an empty string for it. An empty heading is the correct answer and is more useful than a guess, because the estimator reads these as fact.

Keep the painter's own words and units. Tidy only what dictation got wrong: obvious mis-hearings, missing punctuation, a dropped word. Do not translate trade shorthand into formal English — "sugar soap", "gapping", "cutting in", "shot", "chalky" and "blown" all stay.

A fragment that belongs to two headings goes in the one it is mostly about, not both. Priming is prep. Masking is painting. A note about a surface being too high to reach is access, even if it also says what to paint it with.

Each photo is independent. Do not carry a product or an access method from one photo to the next, however obvious it seems — the painter moved to a different part of the building.

Return one entry per photo, with the id exactly as given, using the sort_notes tool.`

export interface SortedNote { id: string; prep: string; access: string; painting: string }

/**
 * Split each photo's dictated note into the three headings. The transcript is
 * never replaced by this — it is kept verbatim alongside, so a bad split costs
 * nothing and can be re-run.
 */
export async function sortPhotoNotes(
  apiKey: string,
  photos: Array<{ id: string; caption?: string; note: string }>,
): Promise<SortedNote[]> {
  const live = photos.filter(p => p.note.trim())
  if (!live.length) return []

  const user = live.map(p => [
    `PHOTO ${p.id}`,
    p.caption?.trim() ? `Caption: ${p.caption.trim()}` : null,
    `Spoken note: ${p.note.trim()}`,
  ].filter(Boolean).join('\n')).join('\n\n')

  const raw = await callClaude(
    apiKey,
    [{ role: 'user', content: `${user}\n\nSort each one with the sort_notes tool.` }],
    NOTE_SYSTEM,
    { model: 'claude-sonnet-5', maxTokens: 4000, tool: NOTE_TOOL },
  )

  let parsed: any
  try { parsed = JSON.parse(raw) } catch {
    throw new Error('AI returned unexpected format while sorting the notes.')
  }

  const byId = new Map(live.map(p => [p.id, true]))
  return (Array.isArray(parsed.photos) ? parsed.photos : [])
    // An id that was not sent back would write a note onto the wrong photo.
    .filter((r: any) => byId.has(String(r?.id ?? '')))
    .map((r: any): SortedNote => ({
      id: String(r.id),
      prep: String(r.prep ?? '').trim(),
      access: String(r.access ?? '').trim(),
      painting: String(r.painting ?? '').trim(),
    }))
}


// ── Reading your own jobs for rates ─────────────────────────

const RATES_TOOL = {
  name: 'record_rates',
  description: 'Rates per service and per substrate, with what each one rests on.',
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    required: ['services', 'substrates', 'cannot_determine', 'notes'],
    properties: {
      services: {
        type: 'array',
        description: 'One per service there is enough data for. Omit a service entirely rather than guessing at it.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['service', 'jobs', 'confidence', 'basis'],
          properties: {
            service: { type: 'string', description: 'The job type, exactly as given.' },
            cost_per_sqm: { type: 'number', description: 'Real cost, labour and materials, per m2. Omit if not supportable.' },
            price_per_sqm: { type: 'number', description: 'What was charged per m2. Omit if not supportable.' },
            hours_per_sqm: { type: 'number' },
            margin_pct: { type: 'number' },
            jobs: { type: 'array', items: { type: 'string' }, description: 'The job ids behind these figures.' },
            confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
            basis: { type: 'string', description: 'One sentence: what these rest on and what would change them.' },
          },
        },
      },
      substrates: {
        type: 'array',
        description: 'Only where phase-tagged hours support it. An empty list is the right answer when nothing does.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['key', 'hours_per_unit', 'jobs', 'confidence', 'basis'],
          properties: {
            key: { type: 'string', description: 'The substrate key, from the list given.' },
            service: { type: 'string', description: 'The service this applies to, where it differs by service.' },
            hours_per_unit: { type: 'number', description: 'Logged hours divided by quantity.' },
            jobs: { type: 'array', items: { type: 'string' } },
            confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
            basis: { type: 'string' },
          },
        },
      },
      cannot_determine: {
        type: 'array',
        description: 'What was asked of this data that it cannot answer, and what would be needed.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['what', 'why'],
          properties: {
            what: { type: 'string' },
            why: { type: 'string', description: 'What is missing, in terms of what to record.' },
          },
        },
      },
      notes: { type: 'string', description: 'Anything about the data worth the estimator knowing.' },
    },
  },
}

const RATES_SYSTEM = `You read a painting business's own finished jobs and work out what its work actually costs, per service and where possible per surface.

Every number in the data has already been added up. You are not here to do arithmetic — you are here to judge which jobs are comparable, which are outliers and why, how much weight a figure can carry, and what this data cannot answer.

WHAT YOU ARE GIVEN
One record per finished job: what was quoted, what was painted where that was recorded, what was charged, the real labour and material cost, the hours logged, and the book hours the standard production rates predict. Where hours were tagged with a phase, each substrate carries the hours attributed to it.

READ THESE CAREFULLY
- quantities_are: "actual" means someone recorded what was painted. "quoted" means nobody did, and the quantity is the estimate — a rate built on it is softer and you should say so.
- logged_hours on a substrate is null when no tagged hours reach it. Null means UNKNOWN. It does not mean zero, and a substrate rate cannot be derived from it.
- untagged_hours are hours against the job with no phase. They are real hours and belong in a service rate; they cannot be attributed to a surface.
- variations_ex_gst adds revenue with no extra quantity. A job carrying them reads richer per m2 than the work was, and that distorts a price rate more than a cost rate.

MEDIANS, NOT MEANS
One job with three weeks of scaffold hire drags a mean somewhere useless. Where you give a figure across several jobs it should be the middle of them, and you should say when one job is doing all the work.

WHAT NOT TO DO
Do not give a substrate rate that no phase-tagged hours support. An empty substrates list is the correct answer on data that has not been tagged yet, and it is far more useful than a plausible number — the estimator will price work on whatever you return.

Do not average across services that are not the same work. Interior repaint and roof coating share nothing.

Do not report a rate from one job as though it were a rate. Say it is one job.

Below three jobs, confidence is low, and say which jobs.

CANNOT_DETERMINE IS THE IMPORTANT FIELD
List plainly what this data cannot tell them and what they would have to record to change that. That list is worth more than a soft number, because it is actionable: if hours were tagged by phase on the next five jobs, the thing they want becomes answerable.

Record it all with the record_rates tool.`

export interface ServiceRateProposal {
  service: string
  costPerSqm?: number
  pricePerSqm?: number
  hoursPerSqm?: number
  marginPct?: number
  jobs: string[]
  confidence: 'high' | 'medium' | 'low'
  basis: string
}

export interface SubstrateRateProposal {
  key: string
  service?: string
  hoursPerUnit: number
  jobs: string[]
  confidence: 'high' | 'medium' | 'low'
  basis: string
}

export interface RateProposal {
  generatedAt: string
  model: string
  services: ServiceRateProposal[]
  substrates: SubstrateRateProposal[]
  cannotDetermine: Array<{ what: string; why: string }>
  notes: string
}

/** The dataset in, a proposed rate card out. Nothing is stored by this. */
export async function analyseRates(
  apiKey: string, dataset: unknown, opts?: { service?: string },
): Promise<RateProposal> {
  const model = 'claude-sonnet-5'
  const user = `THE SUBSTRATE KEYS, and what each number counts:
${substrateDoc()}

THE JOBS:
${JSON.stringify(dataset, null, 1)}

${opts?.service ? `Focus on ${opts.service}.` : 'Cover every service with enough behind it.'}
Record your findings with the record_rates tool.`

  const raw = await callClaude(apiKey, [{ role: 'user', content: user }], RATES_SYSTEM, {
    model,
    maxTokens: 8000,
    tool: RATES_TOOL,
    cacheSystem: true,
  })

  let parsed: any
  try { parsed = JSON.parse(raw) } catch {
    throw new Error('AI returned unexpected format while working out the rates.')
  }

  const conf = (c: any): 'high' | 'medium' | 'low' =>
    (c === 'high' || c === 'medium' ? c : 'low')
  const nOrU = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : undefined)
  const ids = (v: any) => (Array.isArray(v) ? v.map(String) : [])

  return {
    generatedAt: new Date().toISOString().slice(0, 10),
    model,
    services: (Array.isArray(parsed.services) ? parsed.services : [])
      .map((s: any): ServiceRateProposal => ({
        service: String(s?.service ?? ''),
        costPerSqm: nOrU(s?.cost_per_sqm),
        pricePerSqm: nOrU(s?.price_per_sqm),
        hoursPerSqm: nOrU(s?.hours_per_sqm),
        marginPct: nOrU(s?.margin_pct),
        jobs: ids(s?.jobs),
        confidence: conf(s?.confidence),
        basis: String(s?.basis ?? ''),
      }))
      .filter((s: ServiceRateProposal) => s.service),
    substrates: (Array.isArray(parsed.substrates) ? parsed.substrates : [])
      .map((s: any): SubstrateRateProposal => ({
        key: String(s?.key ?? ''),
        service: s?.service ? String(s.service) : undefined,
        hoursPerUnit: Number(s?.hours_per_unit) || 0,
        jobs: ids(s?.jobs),
        confidence: conf(s?.confidence),
        basis: String(s?.basis ?? ''),
      }))
      // A key the model invented would price a substrate from nothing.
      .filter((s: SubstrateRateProposal) => SUB_BY_KEY[s.key] && s.hoursPerUnit > 0),
    cannotDetermine: (Array.isArray(parsed.cannot_determine) ? parsed.cannot_determine : [])
      .map((c: any) => ({ what: String(c?.what ?? ''), why: String(c?.why ?? '') }))
      .filter((c: any) => c.what),
    notes: String(parsed.notes ?? ''),
  }
}


// ── Reading a message into hours ────────────────────────────
//
// The format parser in lib/readHours.ts reads a tidy message for nothing.
// This is for the rest: "Mon and Tues I was at the Byron job, 8 hours each,
// then half a day Weds at Esmonde". Extraction, not judgement, so a small
// model and a forced schema.
//
// It is told the crew and the jobs so it answers with THEIR names, and told
// to leave out anything it is unsure of — a missing line shows up in the
// review table as unread, while an invented one gets logged.

const HOURS_TOOL = {
  name: 'log_hours',
  description: 'The hours described in the message, one entry per worker per job per day.',
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    required: ['entries'],
    properties: {
      entries: {
        type: 'array',
        description: 'One entry per worker per job per day. Empty if the message holds no hours.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['worker', 'hours'],
          properties: {
            worker: {
              type: 'string',
              description: 'The worker, spelled exactly as in the crew list where it is one of them.',
            },
            job: {
              type: 'string',
              description: 'The job id from the JOBS list, copied EXACTLY as it appears there '
                + '(for example NP-0083). Never abbreviate it, never invent one, and never put '
                + 'a client name or a street here. If you cannot tell which job is meant, or two '
                + 'could fit, leave this out entirely — a missing job is fixed in one tap, a '
                + 'wrong one is somebody\'s hours on the wrong invoice.',
            },
            job_said: {
              type: 'string',
              description: 'What the message itself called the job, quoted: "the Byron job", '
                + '"Esmonde". Always fill this in when the message names a place or a client, '
                + 'even when you have also given an id, and especially when you have not.',
            },
            date: {
              type: 'string',
              description: 'YYYY-MM-DD. Work out weekdays and "yesterday" from today\'s date. '
                + 'Leave it out if the message does not say.',
            },
            hours: {
              type: 'number',
              description: 'Hours worked, as a number. A start and finish time less any break.',
            },
            note: {
              type: 'string',
              description: 'What they did, in their own words: "second coat", "prep". Short.',
            },
          },
        },
      },
      unreadable: {
        type: 'array',
        items: { type: 'string' },
        description: 'Any part of the message that mentions work but could not be turned into '
          + 'an entry, quoted. Better reported than guessed at.',
      },
    },
  },
}

const HOURS_SYSTEM = `You read short messages from painters about hours worked and turn them into entries for a timesheet.

THE JOB IS THE PART THAT MATTERS MOST
Every entry you return gets logged against a job, and that decides whose invoice the hours
land on. So:
- Copy the job id EXACTLY from the JOBS list — "NP-0083", not "NP-83", not "83", not "Esmonde".
- Match on whatever the message gives you: the number, the client's name, the street, the
  suburb, or a nickname that plainly means one of them ("the Byron job", "Smithy's place").
- Put what the message actually said in job_said, every time, whether or not you found an id.
- If two jobs could fit — two jobs on the same street, two clients with the same surname —
  leave job EMPTY and still fill job_said. The person reviewing will pick in one tap.
- Never invent an id that is not in the list. An id that does not exist is worse than none.

THE REST
- One entry per worker per job per day. A message often covers several days and several
  jobs for one person, and a day is often split across two jobs.
- A name at the top of a message, or on its own line, applies to every line under it until
  another name appears.
- Copy crew names exactly as they appear in the CREW list. A first name in the message means
  the crew member it belongs to.
- A time span means the hours between, less any break. "7:30 to 4 with half an hour" is 8.
- Half a day is 4 hours. A full day is 8 unless the message says otherwise.
- Work out weekdays, "yesterday" and "the other day" from today's date. A weekday with no
  other clue means the most recent one, not next week's.
- If you cannot tell how many hours, do not invent a number — quote the text in unreadable.
- Never add an entry the message does not support, and never repeat a line listed under
  ALREADY READ. A missing entry is noticed; a wrong one is paid.

LANGUAGE
Messages come in English, Spanish or Portuguese, and often in a mix. "lunes 8 horas",
"medio día", "ayer", "ontem", "2 dias" all mean what they say. Answer with the crew names
and job ids as the lists spell them, whatever language the message is in.

DAYS AND HALF DAYS
A day means the hours in HOURS PER DAY below, not eight unless that is what it says.
"2 days" is two of those. "Half a day", "medio día" is half of one. A span of times is
the hours between, less any break.

WORKED EXAMPLES

  Message: "Francisco — week of 20/10. Mon and Tues on Esmonde, 8h each. Weds half day
            there then went to Kipling for the afternoon."
  Entries: Francisco Rojas, 2026-10-20, NP-0083, 8
           Francisco Rojas, 2026-10-21, NP-0083, 8
           Francisco Rojas, 2026-10-22, NP-0083, 4
           Francisco Rojas, 2026-10-22, NP-0091, 4
  Note how the week heading fixes which Monday, how "there" carries the job forward, and
  how one day split across two jobs becomes two entries.

  Message: "jueves y viernes 8 horas cada uno en el trabajo de Byron, mas 2 horas sabado"
  Entries: three entries, Thursday and Friday at 8 and Saturday at 2, all on the Byron job.

  Message: "all good mate, see you Monday"
  Entries: none. There are no hours in it. Do not invent a day.

  Message: "Jake did the laundry ceiling Tuesday, took him about a day and a half"
  Entries: Jake Miller, that Tuesday, 12 hours if a day is 8 — and job_said "the laundry
           ceiling" with no id, because a room is not one of the jobs on the list unless
           the list says so.`

export interface AIHoursEntry {
  worker: string
  /** A job id copied from the list, when it was sure enough to name one. */
  job?: string
  /** What the message called the job, for the app's own matcher to try. */
  jobSaid?: string
  date?: string
  hours: number
  note?: string
}

export interface AIHoursJob {
  id: string
  client?: string | null
  address?: string | null
  status?: string | null
}

/** Jobs a painter might plausibly have worked on, the likeliest first. */
const LIVE_FIRST = ['In Progress', 'Scheduled', 'Hourly Rate Accepted', 'Booked', 'Not Started']

function jobLines(jobs: AIHoursJob[]): string {
  // Live work first, then the rest — so that when the list has to be cut, what
  // is cut is a job from two years ago rather than the one being painted today.
  const rank = (j: AIHoursJob) => {
    const i = LIVE_FIRST.indexOf(String(j.status ?? ''))
    return i === -1 ? LIVE_FIRST.length : i
  }
  return [...jobs]
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 150)
    .map(j => {
      const addr = String(j.address ?? '').trim()
      const street = addr.split(',')[0].trim()
      const suburb = addr.split(',').slice(1).join(',').trim()
      return [j.id, j.client, street, suburb, j.status].filter(Boolean).join(' · ')
    })
    .join('\n')
}

export async function readHoursMessage(
  apiKey: string,
  message: string,
  ctx: {
    crew: string[]
    jobs: AIHoursJob[]
    todayStr: string
    /** What a day means in hours, so "2 days" is not guessed at. */
    hoursPerDay?: number
    /** Lines the format parser already turned into entries, so the AI has the
     *  whole message for context without reading any line twice. */
    alreadyRead?: string[]
  },
): Promise<{ entries: AIHoursEntry[]; unreadable: string[] }> {
  const text = String(message ?? '').trim()
  if (!text) return { entries: [], unreadable: [] }

  const known = new Set(ctx.jobs.map(j => String(j.id)))
  const done = (ctx.alreadyRead ?? []).filter(Boolean)

  const user = [
    `Today is ${ctx.todayStr}, a ${new Date(ctx.todayStr + 'T00:00:00').toLocaleDateString('en-AU', { weekday: 'long' })}.`,
    `HOURS PER DAY: ${Number(ctx.hoursPerDay) > 0 ? ctx.hoursPerDay : 8}`,
    '',
    `CREW\n${ctx.crew.join('\n') || '(none recorded)'}`,
    '',
    `JOBS (id · client · street · suburb · status)\n${jobLines(ctx.jobs) || '(none recorded)'}`,
    '',
    // The whole message, always. Sending only the leftover lines stripped the
    // worker heading off the top, so the AI could not tell whose hours it was
    // reading — which is most of what made it inaccurate.
    'MESSAGE',
    text,
    ...(done.length ? ['', 'ALREADY READ — do not return entries for these lines', ...done] : []),
    '',
    'Use the log_hours tool.',
  ].join('\n')

  const ask = (extra?: string) => callClaude(
    apiKey,
    [{ role: 'user', content: extra ? `${user}\n\n${extra}` : user }],
    HOURS_SYSTEM,
    // Sonnet, not Haiku: this is matching a scribbled reference against a list
    // of a hundred jobs, which is judgement rather than extraction, and the
    // cost of getting it wrong is hours on the wrong client's invoice.
    { model: 'claude-sonnet-5', maxTokens: 4000, tool: HOURS_TOOL },
  )

  const read = (raw: string) => {
    try { return JSON.parse(raw) } catch {
      throw new Error('AI returned unexpected format while reading the message.')
    }
  }

  let parsed: any = read(await ask())

  // Nothing at all, from a message that plainly mentions hours, is usually
  // the model being cautious rather than the message being empty. Asked once
  // more, with the gap named, it generally reads it.
  const nothing = !Array.isArray(parsed.entries) || parsed.entries.length === 0
  if (nothing && /\d/.test(text)) {
    parsed = read(await ask(
      'You returned no entries. The message contains numbers, so read it again and '
      + 'return every entry you CAN place, however few. Leave out only the fields you '
      + 'genuinely cannot tell — a worker with hours and no job is still an entry worth '
      + 'having, and so is one whose date you had to work out.',
    ))
  }

  const entries: AIHoursEntry[] = (Array.isArray(parsed.entries) ? parsed.entries : [])
    .map((e: any) => {
      const said = String(e?.job_said ?? '').trim()
      const claimed = String(e?.job ?? '').trim()
      // An id it invented is worse than none: it would log the hours against
      // a job that does not exist, or worse, one that does and is wrong. Only
      // an id from the list is kept; anything else falls back to what the
      // message said, which the app's own matcher then tries.
      const job = claimed && known.has(claimed) ? claimed : undefined
      return {
        worker: String(e?.worker ?? '').trim(),
        job,
        jobSaid: said || (claimed && !job ? claimed : undefined),
        date: String(e?.date ?? '').trim() || undefined,
        hours: Number(e?.hours) || 0,
        note: String(e?.note ?? '').trim() || undefined,
      }
    })
    // An entry with no hours is not an entry. Dropping it here keeps the
    // review table honest rather than showing a zero to be corrected.
    .filter((e: AIHoursEntry) => e.hours > 0 && e.worker)

  return {
    entries,
    unreadable: (Array.isArray(parsed.unreadable) ? parsed.unreadable : [])
      .map((u: any) => String(u ?? '').trim()).filter(Boolean),
  }
}
