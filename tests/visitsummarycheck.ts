// The site visit, read back for the builder.
//
// The visit is stored as a JSON blob written by a version of the app that may
// no longer be the one reading it, in a row that can also be half-empty — a
// draft abandoned after two photos. None of that may take down the panel the
// estimator is pricing from, so everything here is about what a missing,
// malformed or half-written visit turns into.

import { visitSummary, parseVisitState, areaDims } from '@/lib/visitSummary'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

const state = {
  client: 'Jenny and Garry', address: '12 Ridge Rd, Goonellabah',
  jobType: 'Interior repaint', status: 'Complete', notes: 'Dog on site, keep the gate shut.',
  areas: [
    { id: 'a1', name: 'Living', l: 4.2, w: 3, h: 2.7, condition: 'Fair', prep: 'Fill and sand', notes: 'Water mark on the north wall' },
    { id: 'a2', name: 'Hall', l: 6, w: 1.2, h: 2.4, condition: 'Good', prep: '', notes: '' },
  ],
  voiceNotes: [{ id: 'v1', text: 'Ceilings need two coats, they are patchy.' }],
}

const row = {
  date: '2026-11-18',
  notes: JSON.stringify({ ...state, photos: [] }),
  photos: [
    { id: 'p1', label: 'South wall', prep: 'Scrape flaking paint', access: 'Scaffold to 4m' },
    { id: 'p2', label: 'Just a caption' },
  ],
}

// ── What a real visit turns into ────────────────────────────
{
  const v = visitSummary(row)
  eq(v.client, 'Jenny and Garry', 'the client comes back')
  eq(v.address, '12 Ridge Rd, Goonellabah', 'and the address, which is what says which site this is')
  eq(v.date, '2026-11-18', 'the date comes off the row, not the blob')
  eq(v.areas.length, 2, 'every area measured is there')
  eq(v.areas[0].sqm, 12.6, 'with its floor area worked out from the measurements')
  eq(v.totalSqm, 19.8, 'and a total across them')
  eq(v.areas[0].condition, 'Fair', 'the condition is kept — it is half of what sets the prep')
  ok(!v.empty, 'a visit with areas and notes is not empty')
}

// ── Every note, kept apart ─────────────────────────────────
{
  const v = visitSummary(row)
  const titles = v.notes.map(n => n.title)
  ok(titles.includes('Visit notes'), 'the general notes are a note')
  ok(titles.includes('Voice note 1'), 'a dictated note is its own, numbered')
  ok(titles.includes('South wall'), 'and a photo note is titled by its caption')
  ok(v.notes.some(n => n.text.includes('Scaffold to 4m')),
     'the access dictated against a photo survives — often the only place it was said')
  ok(!titles.includes('Just a caption'),
     'a photo with a caption and nothing said about it adds no note, which would be a row saying its own title back')

  const kinds = new Set(v.notes.map(n => n.from))
  ok(kinds.has('visit') && kinds.has('voice') && kinds.has('photo'),
     'each note says where it came from, so a dictation is not read as something typed')
}

// ── A visit that is half-written ───────────────────────────
{
  const empty = visitSummary({ notes: '{}', photos: [] })
  eq(empty.areas, [], 'a visit with nothing measured has no areas rather than one blank one')
  eq(empty.notes, [], 'and no notes')
  ok(empty.empty, 'and says it is empty, so the panel can keep out of the way entirely')

  const partial = visitSummary({ notes: JSON.stringify({ areas: [{ name: 'Bed 1' }] }) })
  eq(partial.areas[0].sqm, 0, 'an unmeasured room has no floor area invented for it')
  eq(partial.areas[0].name, 'Bed 1', 'but it is still listed, because it was still walked')
  eq(partial.totalSqm, 0, 'and contributes nothing to the total')
  eq(visitSummary({ notes: JSON.stringify({ areas: [{}] }) }).areas[0].name, 'Area 1',
     'a room nobody named is numbered rather than blank')
}

// ── A row that cannot be read ──────────────────────────────
{
  eq(parseVisitState('not json at all'), {}, 'junk parses to nothing rather than throwing')
  eq(parseVisitState(null), {}, 'and so does a missing blob')
  eq(parseVisitState('[1,2,3]'), [1, 2, 3] as any, 'valid JSON of the wrong shape is handed back, not thrown')
  eq(parseVisitState({ areas: [] }), { areas: [] }, 'an already-parsed object passes through')

  const v = visitSummary(null)
  ok(v.empty && v.areas.length === 0, 'no visit at all is an empty summary, not a crash')
  eq(visitSummary({ notes: 'broken{' }).empty, true, 'and neither is a row written by something else')
  eq(visitSummary({ notes: JSON.stringify({ areas: 'not a list' }) }).areas, [],
     'nor one whose areas are not a list')
}

// ── Numbers that are not numbers ───────────────────────────
{
  const v = visitSummary({ notes: JSON.stringify({ areas: [{ name: 'X', l: '4.2', w: 'wide', h: -2 }] }) })
  eq(v.areas[0].l, 4.2, 'a measurement stored as text is still a measurement')
  eq(v.areas[0].w, 0, 'a word is not one')
  eq(v.areas[0].h, 0, 'and neither is a negative height, which would price as a credit')
  eq(v.areas[0].sqm, 0, 'so no area is invented from half a pair')
}

// ── How a room reads ───────────────────────────────────────
{
  eq(areaDims({ id: 'a', name: '', condition: '', prep: '', notes: '', l: 4.2, w: 3, h: 2.7, sqm: 12.6 }),
     '4.2 × 3 × 2.7m', 'all three measurements read as one line')
  eq(areaDims({ id: 'a', name: '', condition: '', prep: '', notes: '', l: 4.2, w: 3, h: 0, sqm: 12.6 }),
     '4.2 × 3m', 'without a height it is still the floor')
  eq(areaDims({ id: 'a', name: '', condition: '', prep: '', notes: '', l: 0, w: 0, h: 2.7, sqm: 0 }),
     '2.7m high', 'a height on its own says what it is, rather than reading as a length')
  eq(areaDims({ id: 'a', name: '', condition: '', prep: '', notes: '', l: 0, w: 0, h: 0, sqm: 0 }),
     '', 'and a room with nothing measured says nothing')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
