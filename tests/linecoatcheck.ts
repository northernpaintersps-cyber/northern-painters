// A renovation is both jobs at once.
//
// Six doors painted twenty years ago and three that arrived bare from the
// joiner are the same substrate on the same quote, and they are not the same
// work: the new ones want a primer under the finish, the old ones want a sand
// and two coats over what is there. What is protected here is that the
// distinction survives into the paint order and the price — and that a quote
// with no conditions on it resolves to exactly what it always did.

import {
  conditionCoat, lineCoat, coatedLines, hasMixedCoats, defaultCoat,
  normaliseSubstrates, newSubLine, SUB_BY_KEY,
  type SubEntry, type CoatSettings,
} from '@/lib/substrates'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

const base = (over: Partial<CoatSettings> = {}): CoatSettings =>
  ({ ...defaultCoat(SUB_BY_KEY['doors_i']), ...over })

const subs = (lines: any[]): Record<string, SubEntry> => ({
  doors_i: { inc: true, coat: base(), lines: lines.map(l => ({ ...newSubLine(), ...l })) },
})

// ── What a condition implies ────────────────────────────────
{
  const b = base()               // ships with uc 'None', 0 undercoats
  eq(conditionCoat(b, ''), b, 'an unqualified line is left exactly as it was')
  eq(conditionCoat(b, undefined), b, 'and so is one with no condition at all')

  const n = conditionCoat(b, 'new')
  ok(n.uc !== 'None' && n.ucCoats >= 1,
     'new work gets a primer — a finish laid straight on bare timber is how a new build fails in its first year')
  eq(n.topCoats, b.topCoats, 'without changing anything else')

  const e = conditionCoat(base({ uc: 'Acrylic', ucCoats: 1 }), 'existing')
  eq([e.uc, e.ucCoats], ['None', 0],
     'existing work does not — an undercoat over sound paint is a coat nobody is paying for')

  // The estimator's own choice is a decision, not a gap to fill.
  const shellac = conditionCoat(base({ uc: 'Shellac', ucCoats: 2 }), 'new')
  eq([shellac.uc, shellac.ucCoats], ['Shellac', 2],
     'a stain-blocking undercoat chosen on the substrate is kept on the new work, not overwritten with acrylic')
}

// ── The three layers resolve narrowest last ─────────────────
{
  const s = subs([
    { type: 'Existing', qty: 6, cond: 'existing' },
    { type: 'New', qty: 3, cond: 'new' },
  ])
  const rows = coatedLines(s, 'doors_i')
  eq(rows.length, 2, 'both lines carry quantity and both are priced')
  eq(rows[0].coat.ucCoats, 0, 'the six existing doors get no undercoat')
  ok(rows[1].coat.ucCoats >= 1, 'the three new ones do')
  eq(rows[0].coat.topCoats, rows[1].coat.topCoats, 'and both get the same finish coats')
  ok(hasMixedCoats(s, 'doors_i'), 'the substrate is flagged as not uniform')
}
{
  // A line override is the estimator having the last word.
  const s = subs([
    { type: 'New', qty: 3, cond: 'new', coat: { topCoats: 3 } },
    { type: 'Existing', qty: 6, cond: 'existing' },
  ])
  const rows = coatedLines(s, 'doors_i')
  eq(rows[0].coat.topCoats, 3, 'a line override beats the substrate')
  ok(rows[0].coat.ucCoats >= 1, 'and leaves what it did not override — the primer stays')
  eq(rows[1].coat.topCoats, 2, 'the other line is untouched by it')
}
{
  // An override can also contradict the condition outright: a new door the
  // joiner already primed does not need priming again.
  const s = subs([{ type: 'New, factory primed', qty: 2, cond: 'new', coat: { uc: 'None', ucCoats: 0 } }])
  eq(coatedLines(s, 'doors_i')[0].coat.ucCoats, 0,
     'a line can refuse the primer its condition would give it')
}

// ── Nothing changes for a quote that has none of this ───────
{
  const s = subs([{ type: 'Hollow core', qty: 9 }])
  eq(coatedLines(s, 'doors_i')[0].coat, base(),
     'a quote with no conditions resolves to the substrate coating, unchanged')
  ok(!hasMixedCoats(s, 'doors_i'), 'and is not flagged as mixed')
}
{
  const s = subs([{ qty: 4 }, { qty: 5 }])
  ok(!hasMixedCoats(s, 'doors_i'), 'two plain lines are not mixed just by being two lines')
}

// ── Lines that are not priced ───────────────────────────────
{
  const s = subs([{ type: 'New', qty: 0, cond: 'new' }, { type: 'Existing', qty: 6, cond: 'existing' }])
  eq(coatedLines(s, 'doors_i').length, 1, 'a line with no quantity buys no paint')
  ok(!hasMixedCoats(s, 'doors_i'), 'and does not make the substrate look mixed')
}
eq(coatedLines({ doors_i: { inc: false, lines: [{ ...newSubLine(), qty: 6 }] } }, 'doors_i'), [],
   'an unticked substrate is not priced at all, whatever is typed in it')
eq(coatedLines({}, 'doors_i'), [], 'nor is one that is not there')
eq(coatedLines(undefined, 'doors_i'), [], 'nor is a missing record')

// ── Reading back what was saved ─────────────────────────────
{
  // Older quotes have neither field. They must read as unqualified rather
  // than defaulting to one or the other, which would reprice them.
  const old = normaliseSubstrates({ doors_i: { inc: true, lines: [{ type: 'Panel', qty: 6 }] } })
  eq(old.doors_i.lines[0].cond, '', 'a line saved before conditions existed reads as unspecified')
  ok(!old.doors_i.lines[0].coat, 'and carries no line coating')
  eq(coatedLines(old, 'doors_i')[0].coat, defaultCoat(SUB_BY_KEY['doors_i']),
     'so it prices exactly as it did before')
}
{
  const saved = normaliseSubstrates({
    doors_i: {
      inc: true,
      lines: [
        { type: 'Existing', qty: 6, cond: 'existing' },
        { type: 'New', qty: 3, cond: 'new', coat: { topCoats: 3 } },
      ],
    },
  })
  eq(saved.doors_i.lines.map(l => l.cond), ['existing', 'new'], 'conditions survive a save and reload')
  eq(saved.doors_i.lines[1].coat, { topCoats: 3 }, 'and so does a line override, only the field overridden')
  ok(saved.doors_i.lines[1].coat && !('uc' in saved.doors_i.lines[1].coat!),
     'the rest is not frozen in, so changing the substrate still reaches this line')
}
eq(normaliseSubstrates({ doors_i: { inc: true, lines: [{ qty: 1, cond: 'nonsense' }] } })
     .doors_i.lines[0].cond, '',
   'junk in the condition column reads as unspecified rather than being trusted')

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
