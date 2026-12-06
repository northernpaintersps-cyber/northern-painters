// A part that is quoted on its own terms.
//
// The inside of a house is a medium prep off ladders and the outside is a
// heavy prep off full scaffold. Quoted from one shared answer, one of the two
// is wrong. What is protected here is the fallback: a part that says nothing
// must take the quote's answer, a part that says something must keep it, and
// "nothing" must never leak into the merge as a blank that wipes the quote's.

import {
  overridesOf, settingsFor, setPartField, overriddenFields, anyOverrides,
  clearPart, pruneParts, partDiffText,
  type PartSettingsMap, type SharedSettings,
} from '@/lib/partSettings'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

const shared: SharedSettings = {
  prep: 'Medium', ceilingHeight: 'Standard 2.4m', access: 'Ladders only',
  painters: 2, logisticsNotes: 'Keys from the builder',
  waste: 5, contingency: 10, overheadPct: 12, travelCost: 0,
}

// ── Falling back, and not ───────────────────────────────────
{
  const map: PartSettingsMap = { ext: { prep: 'Heavy', access: 'Full scaffold' } }

  eq(settingsFor(map, 'ext', shared).prep, 'Heavy', 'a part keeps what it answered for itself')
  eq(settingsFor(map, 'ext', shared).access, 'Full scaffold', 'and each field it answered')
  eq(settingsFor(map, 'ext', shared).ceilingHeight, 'Standard 2.4m',
     'while the fields it said nothing about come from the quote')
  eq(settingsFor(map, 'ext', shared).overheadPct, 12, 'percentages included')

  eq(settingsFor(map, 'int', shared), shared,
     'a part with nothing of its own is costed exactly as the quote is')
  eq(settingsFor(undefined, 'int', shared), shared, 'and so is every part before anybody splits anything')
}

// ── An unanswered field must not blank the quote's ──────────
{
  // The quiet version of the bug: an object carrying `access: undefined`
  // spread over the shared settings leaves the quote with no access at all.
  const map: PartSettingsMap = { ext: { prep: 'Heavy', access: undefined, waste: undefined } }
  eq(settingsFor(map, 'ext', shared).access, 'Ladders only',
     'an undefined override is unanswered, not an answer of nothing')
  eq(settingsFor(map, 'ext', shared).waste, 5, 'including a number the quote has and the part does not')
  eq(overridesOf({ prep: '', painters: undefined }), {},
     'and a blank string is unanswered too, so clearing a field hands it back')
}

// ── A deliberate zero is an answer ──────────────────────────
{
  const map: PartSettingsMap = { int: { contingency: 0, travelCost: 0 } }
  eq(settingsFor(map, 'int', shared).contingency, 0,
     'no contingency on this part is a decision and survives the merge')
  eq(settingsFor(map, 'int', shared).travelCost, 0, 'and so is no travel')
  eq(settingsFor(map, 'int', shared).waste, 5, 'without disturbing what it left alone')
}

// ── Setting and clearing one field ──────────────────────────
{
  let map: PartSettingsMap = {}
  map = setPartField(map, 'ext', 'prep', 'Heavy')
  eq(overriddenFields(map, 'ext'), ['prep'], 'a field set on a part is recorded against that part')
  ok(!overriddenFields(map, 'int').length, 'and against no other')

  map = setPartField(map, 'ext', 'painters', 3)
  eq(overriddenFields(map, 'ext').sort(), ['painters', 'prep'], 'fields accumulate')

  map = setPartField(map, 'ext', 'prep', '')
  eq(overriddenFields(map, 'ext'), ['painters'], 'clearing one field hands just that one back to the quote')

  map = setPartField(map, 'ext', 'painters', '')
  eq(map, {}, 'a part with nothing of its own is not an entry at all')
  ok(!anyOverrides(map), 'so the quote reads as shared again')
}
{
  const map = setPartField({}, 'ext', 'contingency', 0)
  eq(overriddenFields(map, 'ext'), ['contingency'],
     'setting a field to zero records it rather than treating it as cleared')
}

// ── Parts that stop existing ────────────────────────────────
{
  // The split preset is rebuilt whenever the grouping changes, so settings
  // keyed to an id nothing references would be invisible and still saved.
  const map: PartSettingsMap = { int: { prep: 'Light' }, ext: { prep: 'Heavy' } }
  eq(Object.keys(pruneParts(map, ['int'])), ['int'], 'a regrouped split drops settings for parts that are gone')
  eq(pruneParts(map, ['int', 'ext']), map, 'and keeps every part that is still there')
  eq(pruneParts(map, []), {}, 'turning the split off leaves nothing behind')
  eq(Object.keys(clearPart(map, 'ext')), ['int'], 'and one part can be handed back on its own')
}

// ── What the estimate is told ───────────────────────────────
{
  const map: PartSettingsMap = { ext: { prep: 'Heavy', access: 'Full scaffold', painters: 3 } }
  const text = partDiffText(map, 'ext', 'Exterior', shared)
  ok(text.includes('Exterior'), 'the part is named, so the model knows which work this describes')
  ok(text.includes('Heavy') && text.includes('Full scaffold') && text.includes('3'),
     'carrying every way it differs')
  ok(!text.includes('Standard 2.4m'),
     'and not the fields it shares with the quote, which would crowd out the scope')

  eq(partDiffText({}, 'int', 'Interior', shared), '',
     'a part quoted on the quote’s own terms adds nothing to say')
  eq(partDiffText({ int: { prep: 'Medium' } }, 'int', 'Interior', shared), '',
     'and neither does one whose override happens to match the quote')
  ok(partDiffText({ ext: { logisticsNotes: 'Scaffold up 3 weeks' } }, 'ext', 'Exterior', shared)
       .includes('Scaffold up 3 weeks'),
     'while notes written against a part are passed on')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
