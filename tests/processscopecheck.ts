// The programme is only the work that is in the quote.
//
// Loading the process used to emit every phase of the job type's workflow, so
// an interior repaint of ceilings and walls came with a Trims and doors step
// and an exterior with no roof measured came with Roof and Gutters. An hour
// typed against one of those is money quoted for work nobody is doing, and it
// does not look like a mistake — it looks like part of the standard programme.
//
// Three things are protected here:
//
//   · a phase that names surfaces loads only if one of them is being priced,
//   · a phase that names none always loads, because site set-up, undercoat and
//     clean-up are work on the job rather than on a surface, and
//   · nothing is measured yet means the whole programme, not an empty one.

import {
  PHASE_SUBSTRATES, scopedKeys, tickedUnmeasured, phaseInScope, inScopeSteps,
} from '@/lib/processScope'
import { SUB_BY_KEY, newSubLine, type SubEntry } from '@/lib/substrates'
import { JOB_WORKFLOWS, workflowStepNames } from '@/lib/quoteData'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b),
     `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

/** Ticked and measured. */
const sub = (qty: number): SubEntry => ({ inc: true, lines: [{ ...newSubLine(), qty }] })
/** Ticked and left at nothing — the case that reads as in scope and is not. */
const ticked = (): SubEntry => ({ inc: true, lines: [newSubLine()] })
const off = (qty = 50): SubEntry => ({ inc: false, lines: [{ ...newSubLine(), qty }] })

// ── What counts as in scope ─────────────────────────────────
{
  const subs = {
    ceilings: sub(120), walls: sub(300),
    doors_i: ticked(),          // ticked, never measured
    skirtings: off(80),         // measured, then unticked
  }
  eq([...scopedKeys(subs)].sort(), ['ceilings', 'walls'],
     'in scope is ticked and measured — both halves, because a ticked substrate with no '
     + 'number against it prices nothing')
  eq(tickedUnmeasured(subs), ['Doors interior'],
     'and the ticked-but-empty one is named, so a missing step is explained before it is missed')
  eq([...scopedKeys({})], [], 'an untouched quote has nothing in scope')
  eq([...scopedKeys(null)], [], 'and neither does nothing at all')

  // A line with a quantity on an unticked substrate is a measurement the
  // estimator took back. It must not keep a phase alive.
  ok(!scopedKeys(subs).has('skirtings'), 'unticking a measured substrate takes it out of scope')
}

// ── Which phases survive ────────────────────────────────────
{
  const scope = scopedKeys({ ceilings: sub(120), walls: sub(300) })

  ok(phaseInScope('ceilings', scope), 'the ceilings phase loads, because ceilings are measured')
  ok(phaseInScope('walls', scope), 'and so does walls')
  ok(!phaseInScope('trims', scope), 'trims does not — nothing it works on is in the quote')
  ok(!phaseInScope('roof', scope) && !phaseInScope('gutters', scope),
     'and neither do roof or gutters')

  // The phases that are work on the job, not on a surface.
  for (const id of ['prep', 'undercoat', 'gapping', 'primer', 'sealer', 'topcoats',
                    'touchups', 'cleanup', 'base', 'coating', 'prime_new']) {
    ok(phaseInScope(id, scope), `${id} always loads — it covers no particular surface`)
  }

  // One substrate of a group is enough: the walls phase covers nine keys and
  // needs any one of them.
  ok(phaseInScope('walls', scopedKeys({ render: sub(90) })),
     'rendered walls alone keep the walls phase')
  ok(phaseInScope('trims_i', scopedKeys({ skirtings: sub(60) })),
     'and skirtings alone keep the interior trims phase')
}

// ── Loading the template ────────────────────────────────────
{
  const levels = {}
  const whole = workflowStepNames('Exterior repaint', levels)
  const scope = scopedKeys({ weatherboards: sub(180), fascia: sub(40) })
  const kept = workflowStepNames('Exterior repaint', levels, '',
    id => phaseInScope(id, scope))

  ok(kept.length < whole.length, 'a part-measured exterior loads fewer steps than the full template')
  ok(kept.some(n => n.startsWith('Walls')), 'the walls step is there — weatherboards are measured')
  ok(kept.includes('Fascia boards'), 'and the fascia step')
  ok(!kept.includes('Roof'), 'the roof step is not, because no roof was measured')
  ok(!kept.includes('Gutters'), 'nor the gutters step')
  ok(kept.includes('Clean up and pack up') && kept.includes('Touch ups'),
     'while clean up and touch ups load as always')

  // Prep is never filtered: its own level already says whether it is in.
  const prepOnly = (ns: string[]) => ns.filter(n => n.startsWith('Prep — '))
  eq(prepOnly(kept), prepOnly(whole), 'every prep item loads exactly as it did before')

  // The default, so nothing that passes no scope changes behaviour.
  eq(workflowStepNames('Exterior repaint', levels), whole,
     'and a caller that passes no scope still gets the whole programme')
}

// ── Nothing measured means everything ───────────────────────
{
  // The empty-scope fallback lives in the quote builder, but the rule it
  // depends on is here: an empty scope matches no surface phase at all, so a
  // caller that applied it blindly would load a programme of prep and
  // clean-up. That is why the builder checks the size first.
  const empty = scopedKeys({ walls: ticked() })
  eq(empty.size, 0, 'a quote where nothing is measured has an empty scope')
  ok(!phaseInScope('walls', empty), 'which matches no surface phase')
  ok(phaseInScope('cleanup', empty), 'only the ones that name no surface')
}

// ── The AI-written programme ────────────────────────────────
{
  const scope = scopedKeys({ ceilings: sub(100), walls: sub(250) })
  const steps = [
    { name: 'Site set up', covers: [] },
    { name: 'Paint ceilings', covers: ['ceilings'] },
    { name: 'Paint walls', covers: ['walls', 'feature'] },
    { name: 'Doors and frames', covers: ['doors_i', 'architraves'] },
    { name: 'Clean up', covers: undefined },
  ]
  eq(inScopeSteps(steps, scope).map(s => s.name),
     ['Site set up', 'Paint ceilings', 'Paint walls', 'Clean up'],
     'a step whose surfaces are all out of scope is dropped, and one that covers none is kept')
  eq(inScopeSteps(steps, scope).find(s => s.name === 'Paint walls')?.covers,
     ['walls', 'feature'],
     'a step kept by one of its surfaces keeps its whole covers list — the hours it logs still '
     + 'spread by book hours, which is zero for a substrate not in the quote')
  eq(inScopeSteps([], scope), [], 'no steps filter to no steps')
}

// ── The mapping itself ──────────────────────────────────────
{
  // A typo in a substrate key would silently drop a phase for ever, because an
  // unknown key is simply never in scope.
  const bad = Object.entries(PHASE_SUBSTRATES)
    .flatMap(([id, keys]) => keys.filter(k => !SUB_BY_KEY[k]).map(k => `${id}:${k}`))
  eq(bad, [], 'every substrate key in the mapping is a real substrate')

  // And a phase id that is in no workflow maps nothing and would never be
  // consulted — equally silent, in the other direction.
  const phaseIds = new Set(
    Object.values(JOB_WORKFLOWS).flatMap(w => w.phases.map(p => p.id)))
  eq(Object.keys(PHASE_SUBSTRATES).filter(id => !phaseIds.has(id)), [],
     'and every mapped phase id belongs to a workflow')

  // The surface-naming phases of the shipped workflows are all mapped. Listed
  // out rather than inferred from the name: this is the check that a workflow
  // gaining a phase does not quietly gain an unfilterable one.
  for (const id of ['ceilings', 'walls', 'walls_i', 'walls_e', 'roof', 'gutters',
                    'fascia', 'eaves', 'gables', 'floors', 'trims', 'trims_i',
                    'trims_e', 'limewash']) {
    ok(!!PHASE_SUBSTRATES[id], `${id} is mapped to the surfaces it works on`)
  }
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
