// Switching between quote sections must not lose anything.
//
// A section tab holds the whole builder state as captureState() makes it,
// and switching to another section restores that one. So capture and restore
// have to agree about every field. If captureState starts carrying something
// restoreState does not read, switching away from a section and back loses
// it silently — no error, no warning, just a contingency percentage or a set
// of painters quietly back at its default in a quote that is about to be
// sent to a client.
//
// There is no way to catch that at runtime, because the lost value reads as
// a perfectly ordinary default. So it is caught here, by reading the source:
// every field captureState returns must be set somewhere in restoreState.

import { readFileSync } from 'fs'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }

const src = readFileSync('src/pages/QuotingTool.tsx', 'utf8')

/** The body of a function, by brace matching from its opening line. */
function body(fnStart: string): string {
  const at = src.indexOf(fnStart)
  if (at < 0) throw new Error(`capturecheck: cannot find ${fnStart} — has it been renamed?`)
  const open = src.indexOf('{', at)
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') { depth--; if (!depth) return src.slice(open + 1, i) }
  }
  throw new Error(`capturecheck: ${fnStart} never closes`)
}

const capture = body('function captureState()')
const restore = body('function restoreState(')

ok(capture.length > 200, 'captureState was found and is not empty')
ok(restore.length > 200, 'restoreState was found and is not empty')

/** Comments stripped: prose inside them is not a field of anything. */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '')

/**
 * Every argument a given setter is called with, by brace matching.
 *
 * Per call, not per line: restoreState packs several setters onto one line, so
 * a line-wide search for `rates.` credits `setLaHpd(rates.hpd)` to the
 * `setLaBufD(0)` sitting beside it.
 */
function argsOf(text: string, setter: string): string[] {
  const out: string[] = []
  let at = text.indexOf(setter + '(')
  while (at >= 0) {
    let depth = 0
    const open = at + setter.length
    for (let i = open; i < text.length; i++) {
      if (text[i] === '(') depth++
      else if (text[i] === ')') { depth--; if (!depth) { out.push(text.slice(open + 1, i)); break } }
    }
    at = text.indexOf(setter + '(', at + 1)
  }
  return out
}

// The object literal captureState returns, as field names. Shorthand
// (`client,`) and explicit (`takeoff: …`) both appear in it.
// Keys only. In `partSettings: livePartSettings` the value is an identifier
// too, and reading it as a field asks restoreState for a setter that was
// never meant to exist.
const returned = code(capture).slice(code(capture).indexOf('return {') + 8)
  .replace(/:\s*[A-Za-z_$][\w$.]*/g, ':')
const fields = new Set<string>()
for (const m of returned.matchAll(/(?:^|[\s,{])([a-zA-Z_$][\w$]*)\s*(?=[,:}\n])/g)) {
  fields.add(m[1])
}

// Words that appear inside the literal without being fields of it.
const NOT_FIELDS = new Set([
  'true', 'false', 'null', 'undefined', 'ph', 'id', 'path', 'tag', 'label',
  'source', 'data', 'quantities', 'finishes', 'totalFloorArea', 'scopeNotes',
  'extractionSummary', 'sheetIndex', 'confidence', 'extractRes', 'map',
  'scopeItems', 'pruneLinks', 'scopePhotos', 'photoLinks', 'return', 'const',
  'if', 'else', 'function', 'Only', 'Paths', 'The', 'A', 'bytes', 'not',
  // Fields of a scope photo, not of the builder: carried back by
  // restorePhotos(), which names each of them.
  'kind', 'mime', 'voice', 'prep', 'access', 'painting',
])

const checked = [...fields].filter(f => !NOT_FIELDS.has(f) && f.length > 2)
ok(checked.length > 25, `enough fields were found to be worth checking (${checked.length})`)

const missing = checked.filter(f => {
  // Set through its own setter, or through a shared one (overheadSet etc.),
  // or named anywhere in restoreState as `d.field`.
  const setter = `set${f[0].toUpperCase()}${f.slice(1)}`
  return !restore.includes(setter) && !restore.includes(`d.${f}`)
})

ok(missing.length === 0,
   missing.length
     ? `captureState saves these but restoreState never reads them, so switching `
       + `sections would lose them: ${missing.join(', ')}`
     : 'every field captureState saves is read back by restoreState')

// Restored only sometimes is restored not at all.
//
// `if (d.painters?.length) setPainters(d.painters)` looks like a restore and
// passes the check above, but a section with no stored crew keeps whatever
// crew was on screen — the previous section's painters, costed into this
// build without anybody choosing them. A field has to land somewhere every
// time restoreState runs, default included.
const restoreLines = code(restore).split(/\r?\n/)
const conditional = checked.filter(f => {
  const setter = `set${f[0].toUpperCase()}${f.slice(1)}(`
  const calls = restoreLines.filter(l => l.includes(setter))
  // Every call to this setter guarded by a condition on the same line, and
  // no unguarded one anywhere.
  return calls.length > 0 && calls.every(l => l.trimStart().startsWith('if (') || l.includes('} if ('))
})
ok(conditional.length === 0,
   conditional.length
     ? `these are restored only when the saved value passes a test, so a section `
       + `without one keeps the last section's: ${conditional.join(', ')}`
     : 'and every field lands somewhere each time, default included')

// A default from the settings in one path and a literal in the other.
//
// clearAll starts a new quote; restoreState with nothing stored starts a new
// section. Both are "a build nobody has costed yet", so they have to agree
// about where its defaults come from. Overhead did not: a new quote took your
// standing overhead from Settings and a new section took 0, so the exterior
// was priced without overhead while the interior had it, and nothing on the
// screen said so. Any field clearAll seeds from the rate card must fall back
// to the rate card here too.
const clear = code(body('function clearAll()'))
const fromRates = (text: string, f: string) =>
  argsOf(text, `set${f[0].toUpperCase()}${f.slice(1)}`).some(a => /\brates\./.test(a))

const seeded = checked.filter(f => fromRates(clear, f))
ok(seeded.length > 0, `clearAll seeds something from the rate card (${seeded.join(', ') || 'none'})`)
const literal = seeded.filter(f => !fromRates(code(restore), f))
ok(literal.length === 0,
   literal.length
     ? `a new quote takes these from your rate card but a new section takes a `
       + `hardcoded default, so sections of one quote are priced differently: ${literal.join(', ')}`
     : 'and a new section takes the same rate-card defaults a new quote does')

// And the reverse, as a weaker check: something restored from nowhere is a
// field that will always be its default, which is usually a rename.
const restoredKeys = [...code(restore).matchAll(/d\.([a-zA-Z_$][\w$]*)/g)].map(m => m[1])
const ALSO_FINE = new Set(['qty', 'takeoff', 'scopePhotos', 'photoLinks'])
const orphans = [...new Set(restoredKeys)]
  .filter(k => !fields.has(k) && !ALSO_FINE.has(k))
ok(orphans.length === 0,
   orphans.length
     ? `restoreState reads fields captureState never writes: ${orphans.join(', ')}`
     : 'and restoreState reads nothing that is never saved')

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
