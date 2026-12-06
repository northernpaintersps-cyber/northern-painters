// A programme per priced part.
//
// The interior is two coats over sound paint and the exterior is a scrape,
// prime and three coats off a scaffold. They are not one programme with a
// shared prep level, and quoting them as one means the sanding either costs
// what the inside needs or what the outside needs, never both.
//
// What is protected here is the thing that made this impossible before: both
// workflows have a prep item called the same thing, so on an unscoped key the
// exterior's answer silently overwrote the interior's.

import {
  workflowStepNames, defaultPrepLevels, prepKey, partScope, workflowForPart,
  JOB_WORKFLOWS, WORKFLOW_TYPES,
} from '@/lib/quoteData'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

// ── Two parts, two sets of prep levels ──────────────────────
{
  const INT = 'grp-Interior', EXT = 'grp-Exterior'
  const levels = {
    ...defaultPrepLevels('Interior repaint', partScope(INT)),
    ...defaultPrepLevels('Exterior repaint', partScope(EXT)),
  }

  const intKeys = Object.keys(levels).filter(k => k.startsWith(partScope(INT)))
  const extKeys = Object.keys(levels).filter(k => k.startsWith(partScope(EXT)))
  ok(intKeys.length > 0 && extKeys.length > 0, 'each part gets its own prep levels')
  ok(!intKeys.some(k => extKeys.includes(k)),
     'and not one key in common, which is what used to make the second part overwrite the first')

  // The collision, demonstrated: unscoped, the two workflows share keys.
  const bare = Object.keys(defaultPrepLevels('Interior repaint'))
  const bareExt = Object.keys(defaultPrepLevels('Exterior repaint'))
  ok(bare.some(k => bareExt.includes(k)),
     'unscoped, the two workflows really do share a key — this is the bug being prevented')
}

// ── A level set on one part reaches only that part ──────────
{
  const INT = 'p1', EXT = 'p2'
  const wf = JOB_WORKFLOWS['Interior repaint']
  const prep = wf.phases.find(p => p.isPrep)!
  const item = prep.items![0]

  // Set explicitly on both, because the interior items default to None: an
  // item nobody asked for is absent from either programme, which would make
  // this pass for the wrong reason.
  const levels: Record<string, string> = {
    ...defaultPrepLevels('Interior repaint', partScope(INT)),
    ...defaultPrepLevels('Interior repaint', partScope(EXT)),
    [prepKey(prep.id, item.id, partScope(INT))]: 'Medium',
    [prepKey(prep.id, item.id, partScope(EXT))]: 'None',
  }

  const intSteps = workflowStepNames('Interior repaint', levels, partScope(INT))
  const extSteps = workflowStepNames('Interior repaint', levels, partScope(EXT))

  ok(intSteps.some(s => s.includes(item.label)),
     'the part that kept the item still has it in its programme')
  ok(!extSteps.some(s => s.includes(item.label)),
     'and the part that set it to None does not — the two no longer share one answer')
  ok(intSteps.length === extSteps.length + 1,
     'exactly one step apart, so nothing else moved with it')
}

// ── Each part gets its own workflow ─────────────────────────
{
  eq(workflowStepNames('Interior repaint', {}, partScope('a')).length > 0, true,
     'a scoped call with no stored levels falls back to each item’s default')
  const int = workflowStepNames('Interior repaint', {})
  const ext = workflowStepNames('Exterior repaint', {})
  ok(JSON.stringify(int) !== JSON.stringify(ext),
     'the interior and exterior programmes are genuinely different lists')
  ok(ext.some(s => /scaffold|prime|primer|wash|scrape|sand/i.test(s)),
     'and the exterior one carries exterior work')
}

// ── What a part starts on ───────────────────────────────────
{
  eq(workflowForPart(['Interior'], 'Full repaint interior and exterior'), 'Interior repaint',
     'a part of nothing but interior surfaces wants the interior programme')
  eq(workflowForPart(['Exterior'], 'Full repaint interior and exterior'), 'Exterior repaint',
     'and an exterior part the exterior one, whatever the job type says about the house')
  eq(workflowForPart(['Interior', 'Interior'], 'Interior repaint'), 'Interior repaint',
     'several surfaces of one group are still one group')

  eq(workflowForPart(['Interior'], 'New build full', true), 'New build interior',
     'on a new build it is the new-build programme, because there is no existing paint')
  eq(workflowForPart(['Exterior'], 'New build full', true), 'New build exterior', 'both ways')

  // Nothing better to guess from.
  eq(workflowForPart(['Interior', 'Exterior'], 'Full repaint interior and exterior'),
     'Full repaint interior and exterior',
     'a part that mixes inside and outside keeps the quote’s own job type')
  eq(workflowForPart([], 'Interior repaint'), 'Interior repaint',
     'and so does a part with nothing measured in it yet')
  eq(workflowForPart(['Specialty'], 'Limewash and specialty'), 'Limewash and specialty',
     'specialty has no programme of its own, so the quote’s stands rather than the wrong trade’s')
}

// ── Every offered workflow actually exists ──────────────────
{
  ok(WORKFLOW_TYPES.length > 4, 'there are workflows to choose between')
  ok(WORKFLOW_TYPES.every(t => (JOB_WORKFLOWS[t]?.phases?.length ?? 0) > 0),
     'and every one offered has phases, so picking it cannot produce an empty programme')
  for (const t of ['Interior repaint', 'Exterior repaint']) {
    ok(WORKFLOW_TYPES.includes(t), `${t} is offered, since it is what a split part most often needs`)
  }
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
