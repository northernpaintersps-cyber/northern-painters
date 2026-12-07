// An amount billed part on the books, part in cash.
//
// A job used to be one or the other: `on_books` says Invoiced or Cash for the
// whole job, and an invoice could be flagged off the books entirely. Neither
// describes the common arrangement — eight thousand agreed, five on an
// invoice and three in cash — so it was recorded as one or the other and one
// half of it was wrong.
//
// The split lives on the invoice, in `extra.cash_part_ex`, as an ex-GST
// figure. The stored `agreed_ex_gst` / `gst` / `total_inc_gst` stay exactly
// what they always were: the invoice as the client receives it. That is
// deliberate — every tax figure in the app reads those three columns, so the
// cash can only reach the BAS or the P&L if somebody writes it there on
// purpose.
//
//   what the client is invoiced   = agreed_ex_gst (+ GST)
//   what the job has been billed  = that + the cash part
//   what the return declares      = that, without the cash part
//
// Cash carries no GST — there is no tax invoice for it to appear on.
//
// Pure — no React, no Supabase.

import { invExGST, invIncGST } from './utils'

type Inv = Record<string, any>

const n = (v: unknown): number => {
  const x = Number(v)
  return Number.isFinite(x) ? x : 0
}

/** The cash half of an invoice, ex GST. Never negative. */
export const cashPartEx = (inv: Inv | null | undefined): number =>
  Math.max(0, n(inv?.extra?.cash_part_ex))

/** True when any of this invoice was taken in cash. */
export const hasCashPart = (inv: Inv | null | undefined): boolean => cashPartEx(inv) > 0

/**
 * What the job was billed, cash included.
 *
 * For the job's own arithmetic — what is left to invoice, what the job
 * earned. Never for tax: `invExGST` is the taxable figure and stays separate
 * on purpose.
 */
export const billedExGST = (inv: Inv): number => invExGST(inv) + cashPartEx(inv)

/** The same inc GST. The cash half adds no GST, because there is no invoice. */
export const billedIncGST = (inv: Inv): number => invIncGST(inv) + cashPartEx(inv)

/**
 * Splitting a total to bill.
 *
 * The figure you start from is what was agreed for the work; the cash part
 * comes out of it, and what is left goes on the invoice. Cash larger than the
 * total means the whole lot is cash and the invoice is nothing — rather than
 * an invoice for a negative amount, which would read as a credit note.
 */
export function splitOf(totalEx: number, cashEx: number): { invoiceEx: number; cashEx: number } {
  const total = Math.max(0, n(totalEx))
  const cash = Math.min(total, Math.max(0, n(cashEx)))
  return { invoiceEx: Math.round((total - cash) * 100) / 100, cashEx: Math.round(cash * 100) / 100 }
}

/**
 * Changing the cash half of a bill that is already split.
 *
 * The total stays put and the cash comes out of the invoice — but the cash
 * itself is taken as typed, never clamped. `splitOf` caps it at the total,
 * which is right when splitting a figure that exists and wrong while one is
 * being typed: on an invoice with no amount yet the total is nothing, every
 * keystroke capped to nothing, and the field looked like it refused digits.
 *
 * More cash than there is to bill empties the invoice and raises what the
 * job was billed, which is what entering it plainly means.
 */
export function applyCash(
  invoiceEx: number, currentCashEx: number, nextCashEx: number,
): { invoiceEx: number; cashEx: number } {
  const total = Math.max(0, n(invoiceEx)) + Math.max(0, n(currentCashEx))
  const cash = Math.round(Math.max(0, n(nextCashEx)) * 100) / 100
  return { invoiceEx: Math.round(Math.max(0, total - cash) * 100) / 100, cashEx: cash }
}

/** The total being billed, from an invoice as stored. */
export const totalBilledEx = (inv: Inv): number => billedExGST(inv)

/** Cash across a set of invoices, ex GST. */
export const cashPartTotal = (invoices: Inv[]): number =>
  (invoices ?? []).reduce((s, i) => s + cashPartEx(i), 0)

/**
 * "$5,000 invoiced + $3,000 cash", for a row that must not imply the cash is
 * on the tax invoice. Written by the caller's formatter so the wording and
 * the currency stay in one place.
 */
export function splitWords(
  inv: Inv, fmt: (n: number) => string,
): string {
  const cash = cashPartEx(inv)
  if (cash <= 0) return ''
  return `${fmt(invIncGST(inv))} invoiced + ${fmt(cash)} cash`
}
