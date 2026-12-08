// Everything a quote saves, it reads back.
//
// The quote builder holds 78 pieces of state. Saving a build writes them out
// by hand in captureState, and reopening one reads them back by hand in
// restoreState, which means the two can drift: add a field to the save and
// forget the restore, and the quote saves correctly, reopens quietly wrong,
// and nothing anywhere says so. You would find it weeks later, on the one
// quote where it mattered.
//
// This reads the source rather than the running page, because that is where
// the mistake is made. It was clean when written — 71 fields saved, every
// one read back — and the point is to keep it that way.

import * as fs from 'fs'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }

// Normalised to LF: the working copy is CRLF on Windows, and a needle
// written with \n matches nothing in it.
const src = fs.readFileSync('src/pages/QuotingTool.tsx', 'utf8').replace(/\r/g, '')

const slice = (from: string, to: string) => {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a)
  ok(a >= 0 && b > a, `found ${from.trim()}`)
  return src.slice(a, b)
}

const capture = slice('  function captureState() {', '  function restoreState(')
const restore = slice('  function restoreState(', '\n  }\n')

/** The keys the saved object carries, shorthand and `name: value` alike. */
const captured = new Set<string>()
{
  const body = capture.slice(capture.indexOf('return {')).replace(/\/\/.*/g, '')
  for (const line of body.split('\n')) {
    // A leading comma so the first name on a line is reached the same way
    // as the rest. Keys only: in `partSettings: livePartSettings` the thing
    // being saved is the key, and the value is a variable of this page's own.
    for (const m of (',' + line.trim()).matchAll(/[,{]\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?=[,:}]|$)/g)) {
      captured.add(m[1])
    }
  }
}

/** Everything the restore reads off the saved object. */
const restored = new Set<string>(
  [...restore.matchAll(/\bd\.([A-Za-z_][A-Za-z0-9_]*)/g)].map(m => m[1]),
)

// The takeoff and the photographs are stored as whole objects and restored
// as whole objects, so their inner field names are not keys of the save.
const NESTED = new Set([
  'quantities', 'finishes', 'totalFloorArea', 'scopeNotes', 'extractionSummary',
  'sheetIndex', 'confidence', 'id', 'path', 'tag', 'label', 'source', 'kind',
  'mime', 'voice', 'prep', 'access', 'painting', 'data', 'undefined', 'map', 'ph',
])

const lost = [...captured].filter(k => !restored.has(k) && !NESTED.has(k)).sort()

ok(captured.size > 50, `the save still writes a full build — ${captured.size} fields`)
ok(lost.length === 0,
   lost.length
     ? `saved but never read back, so it is lost on reopening: ${lost.join(', ')}`
     : 'every field the save writes is read back when the quote is reopened')

// The other direction is not an error: `d.qty` is the pre-substrates name a
// very old draft used, read for compatibility and never written again.
const unsaved = [...restored].filter(k => !captured.has(k)).sort()
ok(unsaved.every(k => k === 'qty'),
   `the only field read without being saved is the legacy one — ${unsaved.join(', ') || 'none'}`)

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
