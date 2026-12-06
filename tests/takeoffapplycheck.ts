// Landing a renovation takeoff in the substrate list.
//
// The case throughout is the one that made this necessary: drawings showing
// six doors staying and three being added. Those are two lines of one
// substrate, they are coated differently, and anything that merges them on
// the way in has thrown away the reason for reading the drawings.

import { applyTakeoffLines, applyTakeoffTotals, rowLabel } from '@/lib/takeoffApply'
import { emptySubstrates, subTotal, coatedLines, newSubLine } from '@/lib/substrates'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

const lines = (s: any, k: string) =>
  s[k].lines.filter((l: any) => l.qty > 0).map((l: any) => [l.type, l.cond ?? '', l.qty])

// ── The renovation case ─────────────────────────────────────
{
  const out = applyTakeoffLines(emptySubstrates(), [
    { key: 'doors_i', qty: 6, cond: 'existing' },
    { key: 'doors_i', qty: 3, cond: 'new' },
  ])
  eq(lines(out, 'doors_i'), [['', 'existing', 6], ['', 'new', 3]],
     'existing and new land as two lines of the one substrate')
  eq(subTotal(out.doors_i), 9, 'and still total what the house holds')
  ok(out.doors_i.inc, 'the substrate is ticked on')

  const rows = coatedLines(out, 'doors_i')
  eq(rows[0].coat.ucCoats, 0, 'the six existing doors are priced without a primer')
  ok(rows[1].coat.ucCoats >= 1, 'and the three new ones with one')
}

// Type and condition together: a door schedule that distinguishes both.
{
  const out = applyTakeoffLines(emptySubstrates(), [
    { key: 'doors_i', qty: 4, type: 'Hollow core', cond: 'existing' },
    { key: 'doors_i', qty: 2, type: 'Solid timber', cond: 'existing' },
    { key: 'doors_i', qty: 3, type: 'Hollow core', cond: 'new' },
  ])
  eq(lines(out, 'doors_i').length, 3, 'three distinct kinds of work make three lines')
  eq(subTotal(out.doors_i), 9, 'totalling the same nine doors')
  // The pair that differ only by condition must not have collapsed.
  eq(lines(out, 'doors_i').filter((l: any) => l[0] === 'Hollow core').length, 2,
     'the same type existing and new stays two lines')
}

// ── Re-running the extraction ───────────────────────────────
// Adding a drawing and extracting again is the normal way this is used, and
// it must update the lines rather than double them.
{
  let out = applyTakeoffLines(emptySubstrates(), [
    { key: 'doors_i', qty: 6, cond: 'existing' },
    { key: 'doors_i', qty: 3, cond: 'new' },
  ])
  out = applyTakeoffLines(out, [
    { key: 'doors_i', qty: 7, cond: 'existing' },
    { key: 'doors_i', qty: 3, cond: 'new' },
  ])
  eq(lines(out, 'doors_i'), [['', 'existing', 7], ['', 'new', 3]],
     'applying again updates the lines rather than adding more')
  eq(subTotal(out.doors_i), 10, 'so the total is the new reading, not the sum of two runs')
}
{
  // Case and stray spaces in a type must not spawn a duplicate line.
  let out = applyTakeoffLines(emptySubstrates(), [{ key: 'doors_i', qty: 4, type: 'Hollow core' }])
  out = applyTakeoffLines(out, [{ key: 'doors_i', qty: 5, type: '  hollow CORE ' }])
  eq(lines(out, 'doors_i'), [['Hollow core', '', 5]],
     'the same type typed differently is the same line, keeping the first spelling')
}

// ── What it must not touch ──────────────────────────────────
{
  const base = emptySubstrates()
  base.walls = { ...base.walls, inc: true, lines: [{ ...newSubLine(), qty: 180 }] }
  base.doors_i.coat = { ...base.doors_i.coat!, topCoats: 3 }
  const out = applyTakeoffLines(base, [{ key: 'doors_i', qty: 6, cond: 'existing' }])

  eq(subTotal(out.walls), 180,
     'a substrate the takeoff does not mention keeps the figure somebody typed by hand')
  eq(out.doors_i.coat!.topCoats, 3,
     'and the coating set up before the extract survives it')
}
{
  // Hand-typed lines are not overwritten by a row that is different work.
  const base = emptySubstrates()
  base.doors_i = { ...base.doors_i, inc: true, lines: [{ ...newSubLine(), type: 'French', qty: 2 }] }
  const out = applyTakeoffLines(base, [{ key: 'doors_i', qty: 6, cond: 'existing' }])
  eq(lines(out, 'doors_i'), [['French', '', 2], ['', 'existing', 6]],
     'an extracted row sits beside a hand-typed line it does not match')
}

// ── Rubbish in ──────────────────────────────────────────────
{
  const out = applyTakeoffLines(emptySubstrates(), [
    { key: 'doors_i', qty: 0, cond: 'new' },
    { key: 'not_a_substrate', qty: 5 },
    { key: '', qty: 5 },
    { key: 'doors_i', qty: 4, cond: 'existing' },
  ])
  eq(lines(out, 'doors_i'), [['', 'existing', 4]],
     'a zero row, an invented key and a blank key are all dropped')
  ok(!('not_a_substrate' in out), 'and no substrate is conjured for the invented key')
}
eq(applyTakeoffLines(emptySubstrates(), []).doors_i.inc, false,
   'an empty takeoff ticks nothing on')

// ── The old single-number path still works ──────────────────
{
  const out = applyTakeoffTotals(emptySubstrates(), { ceilings: 120, walls: 300 })
  eq(subTotal(out.ceilings), 120, 'a plain total lands as it always did')
  eq(out.ceilings.lines.filter((l: any) => l.qty > 0).length, 1, 'on one line')
  eq(out.ceilings.lines[0].cond, '', 'carrying no condition, because none was stated')
}
{
  // The room calculator and the takeoff both come through here, so applying
  // one after the other must not leave two rows for the same surface.
  let out = applyTakeoffTotals(emptySubstrates(), { ceilings: 120 })
  out = applyTakeoffTotals(out, { ceilings: 135 })
  eq(subTotal(out.ceilings), 135, 'a second pass replaces the figure rather than adding to it')
}

// ── How a row reads in the review table ─────────────────────
eq(rowLabel('Doors interior', '', 'existing'), 'Doors interior — existing',
   'the condition is shown, because the substrate name alone appears twice')
eq(rowLabel('Doors interior', 'Hollow core', 'new'), 'Doors interior — Hollow core, new',
   'with the type where there is one')
eq(rowLabel('Doors interior', 'New ensuite', 'new'), 'Doors interior — New ensuite',
   'and not repeated when the words already say it')
eq(rowLabel('Ceilings', '', ''), 'Ceilings', 'a plain row is still just its name')

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
