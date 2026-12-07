// How much paint, and what it costs — two different questions.
//
// The quote used to answer both at once: work out the litres, round them up
// to whole tins of whatever size the library happened to list, and price
// those. Nobody needing 13 L buys four 4 L tins when a 10 and a 4 is cheaper,
// and nobody agreed to that trip to the shop.
//
// What is protected here is the separation. The litres are arithmetic and
// must be right. The tins are a decision and must never be made by the app —
// a suggestion is offered when it is asked for, and nothing more.

import {
  tinLitres, perLitrePrice, litresNeeded, litreCost, tinsNeeded,
  suggestTins, tinTotals, litresSpare, TIN_SIZES, DEFAULT_TIN,
} from '@/lib/paintMaths'
import { SPRAY_COVERAGE_FACTOR } from '@/lib/quoteData'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)
const near = (a: number, b: number, m: string) =>
  ok(Math.abs(a - b) < 0.005, `${m}${Math.abs(a - b) < 0.005 ? '' : ` — got ${a}, wanted ${b}`}`)

// ── The litres ──────────────────────────────────────────────
{
  // 120 m² of wall, two coats, 16 m² a litre.
  near(litresNeeded(120, 2, 16), 15, 'area times coats over coverage')
  near(litresNeeded(120, 1, 16), 7.5, 'one coat is half of two')
  near(litresNeeded(0, 2, 16), 0, 'no area needs no paint')
  near(litresNeeded(120, 0, 16), 0, 'and neither do no coats')
  near(litresNeeded(120, 2, 0), 0,
     'a product with no coverage figure produces nothing rather than Infinity litres')

  // Spraying loses paint to overspray, so a litre covers less ground.
  const rolled = litresNeeded(120, 2, 16, 'Cut & Roll')
  const sprayed = litresNeeded(120, 2, 16, 'Spray')
  ok(sprayed > rolled, 'spraying needs more paint for the same wall')
  near(sprayed, rolled / SPRAY_COVERAGE_FACTOR, 'by exactly the overspray factor, not a guess')
  near(litresNeeded(120, 2, 16, 'Spray + Backroll'), sprayed, 'backrolling sprays first, so it costs the same paint')
  near(litresNeeded(120, 2, 16, 'Brush'), rolled, 'brushing is the library figure')
}

// ── What a tin size means ───────────────────────────────────
{
  eq(tinLitres('4L'), 4, 'the common tin')
  eq(tinLitres('10 L'), 10, 'with a space')
  eq(tinLitres('15L drum'), 15, 'and with a word after it')
  eq(tinLitres('1 litre'), 1, 'spelled out')
  eq(tinLitres('500ml'), 0.5,
     'millilitres are millilitres — read as 500 litres, a tin of tint prices like a tanker')
  eq(tinLitres(''), DEFAULT_TIN, 'nothing recorded falls back to the common tin')
  eq(tinLitres(undefined), DEFAULT_TIN, 'and so does nothing at all')
  eq(tinLitres('0L'), DEFAULT_TIN, 'a zero size would divide by zero, so it does not stand')
}

// ── The per-litre rate ──────────────────────────────────────
{
  near(perLitrePrice(120, '15L drum'), 8, 'a drum price over its litres')
  near(perLitrePrice(64, '4L'), 16, 'and a tin price over its litres')
  eq(perLitrePrice(0, '4L'), 0, 'a product with no price has no rate rather than a free one')
  eq(perLitrePrice(undefined, '4L'), 0, 'and neither does one with no price recorded')

  // The estimate before anybody goes to the shop.
  near(litreCost(15, 120, '15L drum'), 120, '15 L at the drum rate is one drum')
  near(litreCost(13, 64, '4L'), 208, '13 L of a 4 L product is 13 litres, not four tins')
  ok(litreCost(13, 64, '4L') < tinsNeeded(13, 4) * 64,
     'and it is less than four tins — which is the whole point: nothing unopened is charged for')
  eq(litreCost(-5, 64, '4L'), 0, 'negative litres cost nothing rather than crediting the client')
}

// ── Whole tins, when asked for ──────────────────────────────
{
  eq(tinsNeeded(13, 4), 4, 'four 4 L tins hold 13 L')
  eq(tinsNeeded(12, 4), 3, 'and three hold exactly 12')
  eq(tinsNeeded(0, 4), 0, 'nothing needed is no tins')
  eq(tinsNeeded(10, 0), 0, 'and a zero tin size is no tins rather than Infinity')
}

// ── The suggestion, which is only ever a suggestion ─────────
{
  const s = suggestTins(13)
  eq(tinTotals(s, {}).litres, 13, '13 L is suggested as exactly 13, biggest tin first')
  eq(s[10], 1, 'one 10 L')
  eq(s[2], 1, 'then a 2 L')
  eq(s[1], 1, 'and a 1 L, rather than a 4 L with a litre left in it')
  ok(!s[15], 'not a 15 L drum, which would be two litres over')

  eq(tinTotals(suggestTins(30), {}).litres, 30, '30 L comes out as exactly 30')
  eq(suggestTins(30)[15], 2, 'two drums')

  const tiny = suggestTins(0.3)
  eq(tiny[1], 1, 'a third of a litre is one 1 L tin, because a shop will not sell 0.3')
  eq(tinTotals(suggestTins(0), {}).tins, 0, 'nothing needed suggests nothing')
  eq(tinTotals(suggestTins(-4), {}).tins, 0, 'and neither does a negative')

  // 15.02 L: the 0.02 is a rounding artefact of the coverage sum, not a tin.
  eq(tinTotals(suggestTins(15.02), {}).litres, 15,
     'a few millilitres over is a measuring error, not a reason to buy another tin')
  eq(tinTotals(suggestTins(15.3), {}).litres, 16, 'but a third of a litre over is')

  eq(Object.keys(suggestTins(0)).map(Number), TIN_SIZES,
     'every size is present in the answer, so a cleared row is zeros rather than gaps')
}

// ── What a row of chosen tins comes to ──────────────────────
{
  const qty = { 1: 0, 2: 0, 4: 1, 10: 1, 15: 0 }
  const price = { 1: 12, 2: 22, 4: 64, 10: 140, 15: 190 }
  eq(tinTotals(qty, price), { litres: 14, cost: 204, tins: 2 }, 'litres, cost and how many tins')
  eq(tinTotals({}, price), { litres: 0, cost: 0, tins: 0 },
     'no tins chosen is zero, which is what lets the quote fall back to the per-litre figure')
  eq(tinTotals({ 4: -2 }, price).cost, 0, 'a negative count cannot credit the materials')
  eq(tinTotals({ 4: 2 }, {}).cost, 0, 'tins with no price entered cost nothing rather than NaN')
  eq(tinTotals({ 4: 2 }, {}).litres, 8, 'though the litres still count')
}

// ── Over or short ───────────────────────────────────────────
{
  eq(litresSpare(14, 13), 1, 'a 10 and a 4 for 13 L leaves a litre')
  eq(litresSpare(12, 13), -1, 'and three 4 L tins leaves you a litre short')
  eq(litresSpare(0, 13), -13, 'nothing bought is short by the lot')
  eq(litresSpare(13.04, 13), 0, 'rounded to the tenth, so a coverage artefact does not read as spare paint')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
