// Splitting a quote before the quantities are typed, not after.
//
// A client asks for interior and exterior priced separately, and asks before
// anyone has measured anything. What matters once the parts exist is that
// they stay true while the quote is being typed: a surface added later must
// land somewhere, because a surface in no part is a cost in no total, and
// that is the failure here that loses money rather than merely looking
// untidy.

import {
  assignKey, absorbUnassigned, looseKeys, partsByGroup, partSections, newPart,
} from '@/lib/quoteSplit'
import { emptySubstrates, newSubLine, unitLabel, type SubEntry } from '@/lib/substrates'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

const subs = (q: Record<string, number>): Record<string, SubEntry> => {
  const b = emptySubstrates()
  for (const [k, v] of Object.entries(q)) b[k] = { ...b[k], inc: true, lines: [{ ...newSubLine(), qty: v }] }
  return b
}

const shape = (parts: any[]) => parts.map(p => [p.label, [...p.keys].sort()])

// ── Moving one surface between parts ────────────────────────
{
  const parts = partsByGroup(['ceilings', 'walls', 'eaves', 'fascia'])
  eq(shape(parts), [['Interior', ['ceilings', 'walls']], ['Exterior', ['eaves', 'fascia']]],
     'the preset puts interior and exterior work in their own parts')

  const moved = assignKey(parts, 'eaves', parts[0].id)
  eq(shape(moved), [['Interior', ['ceilings', 'eaves', 'walls']], ['Exterior', ['fascia']]],
     'a surface moved to another part leaves the one that held it')
  eq(moved.flatMap(p => p.keys).filter(k => k === 'eaves').length, 1,
     'and is never in two parts at once, which would charge it twice')

  const loose = assignKey(parts, 'eaves', '')
  eq(looseKeys(loose, ['ceilings', 'walls', 'eaves', 'fascia']), ['eaves'],
     'assigning to nothing takes it out of every part, and it reads as loose')
  eq(looseKeys(parts, ['ceilings', 'walls', 'eaves', 'fascia']), [],
     'while a complete split has nothing loose')
}

// ── A surface measured after the split was set up ───────────
{
  // The case this exists for: parts agreed with the client on the phone,
  // then the deck gets measured on site.
  const parts = partsByGroup(['ceilings', 'eaves'])
  const after = absorbUnassigned(parts, ['ceilings', 'eaves', 'decks'], 'group', 'Exterior repaint')
  eq(looseKeys(after, ['ceilings', 'eaves', 'decks']), [],
     'a substrate measured after the split lands in a part rather than in none')
  ok(after.some(p => p.keys.includes('decks')), 'specifically, the deck is now priced')
}
{
  // A part the estimator renamed must not come back under its preset name.
  const parts = partsByGroup(['ceilings']).map(p => ({ ...p, label: 'Inside the house' }))
  const after = absorbUnassigned(parts, ['ceilings', 'walls'], 'group', 'Interior repaint')
  eq(after.length, 1, 'the renamed part absorbs the new surface instead of a duplicate appearing')
  eq(after[0].label, 'Inside the house', 'and keeps the name it was given')
  eq([...after[0].keys].sort(), ['ceilings', 'walls'], 'with both surfaces in it')
}
{
  // A deliberate move is a decision, and the preset does not get to undo it.
  const parts = assignKey(partsByGroup(['ceilings', 'eaves']), 'eaves', 'grp-Interior')
  const after = absorbUnassigned(parts, ['ceilings', 'eaves'], 'group', 'Interior repaint')
  ok(after.find(p => p.id === 'grp-Interior')!.keys.includes('eaves'),
     'a surface moved by hand stays where it was put')
  ok(!after.some(p => p.id !== 'grp-Interior' && p.keys.includes('eaves')),
     'and is not also put back where the preset wanted it')
}
{
  const parts = partsByGroup(['ceilings'])
  eq(absorbUnassigned(parts, ['ceilings'], 'group', 'Interior repaint'), parts,
     'with nothing loose, nothing changes')
  eq(absorbUnassigned([], ['ceilings', 'eaves'], 'group', 'Interior repaint').length, 2,
     'and starting from no parts at all builds them')
}
{
  // Custom parts have no preset to consult, so new work falls back to the
  // group split rather than being dropped.
  const custom = [{ ...newPart('Stage 1'), keys: ['ceilings'] }]
  const after = absorbUnassigned(custom, ['ceilings', 'eaves'], 'custom', 'Full repaint interior and exterior')
  eq(looseKeys(after, ['ceilings', 'eaves']), [],
     'a custom split still absorbs new work rather than leaving it uncharged')
  eq(after[0].label, 'Stage 1', 'without disturbing the parts already arranged')
}

// ── What the document prints ────────────────────────────────
{
  const s = subs({ ceilings: 120, walls: 300, eaves: 45 })
  const priced = [
    { ...partsByGroup(['ceilings', 'walls'])[0], labour: 0, materials: 0, shared: 0, total: 11500 },
    { ...partsByGroup(['eaves'])[0], labour: 0, materials: 0, shared: 0, total: 8200 },
  ] as any
  const out = partSections(priced, s, unitLabel)

  eq(out.length, 2, 'one block per part')
  eq(out[0].label, 'Interior', 'named as the client agreed it')
  eq(out[0].items.map(i => i.desc), ['Ceilings', 'Walls'],
     'listing what that part actually covers, so the price answers a question')
  eq(out[0].items[0].qty, '120 m²', 'with the quantity in the unit it was measured in')
  eq(out[0].total, 11500, 'and the price on the part')
  eq(out[1].items.map(i => i.desc), ['Eaves and soffits'], 'the second part covers its own work')
  eq(out.reduce((t, p) => t + p.total, 0), 19700,
     'and the blocks come to the quote total — one document, one figure to sign')
}
{
  // A substrate in a part but never measured must not print as a line the
  // client thinks they are buying.
  const s = subs({ ceilings: 120 })
  const priced = [{ id: 'a', label: 'Interior', keys: ['ceilings', 'walls'], labour: 0, materials: 0, shared: 0, total: 900 }] as any
  eq(partSections(priced, s, unitLabel)[0].items.map(i => i.desc), ['Ceilings'],
     'a part lists only the surfaces that carry a quantity')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
