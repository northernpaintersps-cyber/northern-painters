// The guard on the cleanup.
//
// Every rule here is a copy that was in the code and has been taken out. The
// rule exists because taking it out once is worthless: a month of ordinary
// work puts it back, nobody notices, and the tidying is undone. So each one
// is stated as a fact about the source that the build checks.
//
// Two kinds of rule:
//
//   A fact — "there is exactly one Card component". It is already true, and
//   the build fails the moment somebody writes a second one.
//
//   A ratchet — "no more than N of these left". For the copies still being
//   worked through. The number may only ever go DOWN. Finding a ratchet that
//   now passes with room to spare means lowering it in the same commit, or
//   the guard quietly stops guarding.
//
// A rule you cannot satisfy is a rule to argue with, not to raise the number
// for. Two things that merely look alike should stay two things — duplication
// is cheaper than the wrong abstraction — so the honest move is to delete the
// rule and say why, not to loosen it until it passes.

import * as fs from 'fs'
import * as path from 'path'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }

const files: string[] = []
const walk = (dir: string) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p)
    else if (/\.tsx?$/.test(e.name)) files.push(p.replace(/\\/g, '/'))
  }
}
walk('src')
const source = new Map(files.map(f => [f, fs.readFileSync(f, 'utf8')]))

/**
 * A file with its comments taken out.
 *
 * Needed for the GST rule: the only two matches left were one sentence in a
 * prompt explaining the rule to the model — `gst = ex * 0.1` — which is the
 * documentation of the thing, not a copy of it. A rule that cannot tell those
 * apart is a rule nobody can satisfy.
 */
const code = (f: string) => (source.get(f) ?? '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '')
  .replace(/^\s*\*.*$/gm, '')

/** Every file holding `re`, barring the ones that are allowed to. */
const offenders = (re: RegExp, allowed: string[] = []): string[] =>
  files.filter(f => !allowed.includes(f) && re.test(code(f)))

/** How many times `re` matches across the source, barring the allowed files. */
const hits = (re: RegExp, allowed: string[] = []): number =>
  files.filter(f => !allowed.includes(f))
    .reduce((n, f) => n + (code(f).match(re)?.length ?? 0), 0)

const one = (what: string, re: RegExp, allowed: string[]) => {
  const bad = offenders(re, allowed)
  ok(bad.length === 0, `${what} — ${bad.length ? `also in ${bad.join(', ')}` : 'only where it belongs'}`)
}

const ratchet = (what: string, re: RegExp, max: number, allowed: string[] = []) => {
  const n = hits(re, allowed)
  ok(n <= max, `${what}: ${n} left, ceiling ${max}`)
  if (n < max) {
    fail++
    console.log(`FAIL ${what}: ${n} left but the ceiling is still ${max} — lower it to ${n}`)
  }
}

// ── One of each presentation primitive ──────────────────────
// Card was written out in six files, identical bar its padding; the section
// title and the two button classes in eight more. They are classes on a box:
// nothing to get wrong twice, and everything to drift.
const CARD = 'src/components/ui/Card.tsx'
one('the Card component is defined once', /function Card\(|const Card = \(/, [CARD])
one('the card surface classes are written once',
    /bg-white border border-black\/\[0\.12\] rounded-xl/, [CARD])
one('the section-title class is defined once', /const CT = '/, [CARD])
one('the button classes are defined once', /const BTN = '/, [CARD])

// ── One of each form primitive ──────────────────────────────
// A label-above-input wrapper, written three times: ui/Field.tsx, and again
// inside the quote builder and the settings page with different props.
one('Field is defined once', /function Field\(|const Field = \(/, ['src/components/ui/Field.tsx'])

// ── Nothing in src/hooks that nobody imports ────────────────
// A shared useJobs hook sat in src/hooks for months with zero importers
// while five files wrote their own. Dead shared code is worse than no shared
// code: it reads as the way the app does things, and it is not.
{
  const hooks = files.filter(f => f.startsWith('src/hooks/'))
  const orphans = hooks.filter(h => {
    const stem = path.basename(h).replace(/\.tsx?$/, '')
    return !files.some(f => f !== h && new RegExp(`['"][^'"]*/${stem}['"]`).test(source.get(f) ?? ''))
  })
  ok(orphans.length === 0, `no unimported module in src/hooks${orphans.length ? ` — ${orphans.join(', ')}` : ''}`)
}

// ── GST is never written out by hand ────────────────────────
// `incOf`, `exOf` and `jobGstRate` exist, and jobGstRate returns ZERO on a
// cash job. Every hand-written 1.1 or 0.1 is a place a cash job is charged
// tax it does not owe, so these are behaviour and come down one at a time
// with a test each, not in a sweep.
//
// The first version of this rule only looked for `* 1.1`, `/ 1.1` and
// `* 0.1`, and so walked straight past the one that was actually wrong:
//
//     amount: Math.round(addOn.amountExGST * (noGst ? 1 : 1.1))
//
// where the factor hides behind a ternary. A GST factor reached through `:`
// or `?` is the same bug as one reached through `*`, so the rule now catches
// an operand in any of those positions.
//
// `0.1` on its own is left alone past `*`: a configurable `gstRate = 0.1`
// default is legitimate, and so are `step=\"0.1\"` and a rounding tolerance.
const GST_OK = ['src/lib/utils.ts', 'src/lib/cashSplit.ts', 'src/lib/gstEntry.ts']
one('GST is never written out by hand', /[*\/:?]\s*1\.1\b|\*\s*0\.1\b/, GST_OK)

// ── The data table ──────────────────────────────────────────
// The shell 24 times, the header cell's eleven classes 17 times, the row 28.
// Two of those copies had quietly drifted — the clients list to a different
// padding, border and grey, the labour list to a header with no grey at all —
// and neither was put there on purpose.
//
// Classes rather than a DataTable component, deliberately: what goes in the
// cells differs on every page, and only 19 of the 43 header blocks were even
// the same shape. See the note in ui/Table.tsx.
const TABLE_UI = 'src/components/ui/Table.tsx'
one('the table shell classes are written once',
    /w-full border-collapse text-\[12\.5px\]/, [TABLE_UI])
one('the header cell classes are written once',
    /border-b border-black\/\[0\.12\] text-\[#666\] font-medium whitespace-nowrap/, [TABLE_UI])

// The row rule names the whole class list, not the hairline inside it. A
// `border-b border-black/[0.06]` on a div is a divider between two lines of a
// summary, which is not a table row and has no business being forced through
// one — the first draft of this rule said otherwise and was wrong.
one('the table row classes are written once',
    /className="border-b border-black\/\[0\.06\](?: hover:bg-\[#fafaf8\])?"/, [TABLE_UI])

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
