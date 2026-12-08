// Adding a substrate from the quote builder.
//
// The write path itself is a React hook and is not tested here; what is
// testable, and what actually goes wrong, is the record the form produces:
// a copy must inherit the rates it was copied for, a new entry must never
// take a shipped substrate's key, and a saved entry must survive the
// registration that puts it in the catalogue — because a substrate that
// registers wrongly is one measured against a rate of zero without saying so.

import {
  draftFrom, blankDraft, keyFor, registerCustomSubstrates, cleanCustoms,
  isCustomKey, missingRates, type CustomSubstrate,
} from '@/lib/customSubstrates'
import { SUBSTRATES, SUB_BY_KEY, BUILTIN_SUBSTRATES, AREA_PER_UNIT } from '@/lib/substrates'
import { PROD_RATES } from '@/lib/quoteData'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b),
     `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

const keyed = (d: ReturnType<typeof blankDraft>, taken: string[] = []): CustomSubstrate =>
  ({ ...d, key: keyFor(d.label, taken) })

// ── A copy inherits what it was copied for ──────────────────
{
  const d = draftFrom('weatherboards')
  ok(!!d, 'a shipped substrate can be copied')
  eq(d!.unit, SUB_BY_KEY.weatherboards.unit, 'the copy measures in the same unit')
  eq(d!.group, 'Exterior', 'and sits in the same group')
  eq(d!.hoursPerUnit, PROD_RATES.weatherboards, 'with the hours per unit it was copied for')
  eq(d!.areaPerUnit, AREA_PER_UNIT.weatherboards, 'and the painted area per unit')
  eq(d!.label, 'Weatherboards',
     'the name comes across as the original, for the estimator to type over — '
     + 'the form refuses to save it unchanged')

  eq(draftFrom('x_not_a_real_key'), null, 'and a key that is not in the catalogue copies to nothing')
}

// A counted substrate, where the two rates are the whole reason to copy one.
{
  const d = draftFrom('doors_i')!
  eq(d.unit, 'qty', 'doors are counted')
  eq(d.hoursPerUnit, PROD_RATES.doors_i, 'so an hour a door is inherited, not guessed at')
  ok((d.areaPerUnit ?? 0) > 0, 'and so is the paint one door takes')
}

// ── A new one from blank ────────────────────────────────────
{
  const d = blankDraft('Specialty')
  eq(d.group, 'Specialty', 'a blank draft opens in the group it was started from')
  eq([d.areaPerUnit, d.hoursPerUnit], [null, null],
     'with no rates invented — a plausible wrong figure is never looked at again, a blank one is')
  eq(missingRates(keyed({ ...d, label: 'Pool fence', unit: 'qty' })),
     ['paint', 'hours'], 'and a counted one reports both gaps')
  eq(missingRates(keyed({ ...d, label: 'Feature wall', unit: 'sqm', hoursPerUnit: 0.07 })),
     [], 'while an m² substrate with hours is complete — its area per unit is one by definition')
}

// ── Keys never collide with a shipped substrate ─────────────
{
  const k = keyFor('Ceilings')
  ok(isCustomKey(k), 'your own entry is prefixed')
  ok(k !== 'ceilings' && !BUILTIN_SUBSTRATES.some(s => s.key === k),
     'so naming one after a built-in cannot shadow it')
  eq(keyFor('Pool fence', ['x_pool_fence']), 'x_pool_fence_2',
     'and a name used already this session is numbered rather than overwriting')
  eq(keyFor('   '), 'x_substrate', 'a nameless one still gets a usable key')
}

// ── It survives registration ────────────────────────────────
{
  const shipped = SUBSTRATES.length
  const copy = keyed({ ...draftFrom('weatherboards')!, label: 'Shiplap (wide)' })
  const saved = registerCustomSubstrates([copy])

  eq(saved.length, 1, 'one substrate was added')
  eq(SUBSTRATES.length, shipped + 1, 'and the catalogue is one longer, not rebuilt from scratch')
  ok(!!SUB_BY_KEY[copy.key], 'it is reachable by key, which is how the quote stores a measurement')
  eq(SUB_BY_KEY[copy.key].label, 'Shiplap (wide)', 'under its own name')
  eq(PROD_RATES[copy.key], PROD_RATES.weatherboards, 'with the hours it was copied from')
  eq(AREA_PER_UNIT[copy.key], AREA_PER_UNIT.weatherboards, 'and the same paint per unit')

  // It must sit with its group, not in a block at the end: the picker renders
  // SUBSTRATES in order within each group.
  const i = SUBSTRATES.findIndex(s => s.key === copy.key)
  eq(SUBSTRATES[i].group, 'Exterior', 'and it lands among the exterior substrates')

  // A blank-draft entry with no product reads as priced on the quote rather
  // than as an empty cell in the document.
  registerCustomSubstrates([copy, keyed({ ...blankDraft('Interior'), label: 'Niche' }, [copy.key])])
  eq(SUB_BY_KEY.x_niche.paint, 'Priced on the quote', 'a substrate with no product says so')
  eq(PROD_RATES.x_niche, 0, 'and contributes no hours until one is filled in')

  // Registering is idempotent, which the picker relies on: it re-registers on
  // every settings change and on every save.
  registerCustomSubstrates([copy])
  eq(SUBSTRATES.length, shipped + 1, 'registering again does not accumulate duplicates')
  ok(!SUB_BY_KEY.x_niche, 'and a substrate no longer in the list is gone from the catalogue')
  eq(PROD_RATES.x_niche, undefined, 'rate and all, so a deleted one cannot come back')

  registerCustomSubstrates([])
  eq(SUBSTRATES.length, shipped, 'and clearing them leaves the shipped list exactly as it was')
}

// ── What the form hands over is storable ────────────────────
{
  // cleanCustoms is the gate everything read back from settings passes
  // through; a draft the form produced must pass it unchanged.
  const c = keyed({ ...draftFrom('doors_i')!, label: 'French doors (tall)' })
  const back = cleanCustoms([c])
  eq(back.length, 1, 'a saved draft reads back')
  eq(back[0].key, c.key, 'with the key it was stored under — a quote measures against that key')
  eq(back[0].hoursPerUnit, c.hoursPerUnit, 'and its rates intact')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
