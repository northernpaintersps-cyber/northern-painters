// The list table: the shell, its header cell and its row.
//
// Every list in this app is the same table — a thin header that stays put
// while the rows scroll under it — and it was written out at each one: the
// shell 24 times, the header cell's eleven classes 17 times, the row 28.
//
// Which is how a table drifts. The clients list had `px-3 py-2`, a
// `black/10` rule and a grey from a different scale than every other list,
// and nobody put it there on purpose: it was copied from something older and
// then the others moved on without it.
//
// Classes, not a DataTable component. What goes IN the cells is different on
// every page — a job row has a weather icon and a status pill, an expense row
// has three right-aligned figures — and a component that owned the rows would
// have to take all of that as configuration. That is the wrong abstraction:
// these tables look alike and do not change for the same reason. Only the
// chrome is shared.
//
// The cell padding `px-2.5 py-[7px]` is deliberately NOT here. It appears 124
// times, but it is two classes and reads fine where it is; wrapping all of it
// in a template literal would cost more in noise than it saves.

/** The table itself. Always inside something that can scroll sideways. */
export const TABLE = 'w-full border-collapse text-[12.5px]'

/**
 * What every header cell has in common: the rule under it and the grey.
 *
 * No padding, because the app has three table densities and they are real —
 * a dense editor grid is not a job list. This is the part that drifted, so
 * this is the part that is shared; each table still says its own spacing.
 */
export const TH_BASE = 'border-b border-black/[0.12] text-[#666] font-medium whitespace-nowrap'

/**
 * The header of a scrolling list: it stays put while the rows move under it.
 * Minus its alignment, which the caller says, because that belongs to the
 * column's content and not to the table.
 */
export const TH = `${TH_BASE} px-2.5 py-[7px] bg-[#fafaf8] sticky top-0 z-[2]`

/** A body row. */
export const TR = 'border-b border-black/[0.06]'

/** A body row you can point at: lists where the row opens something. */
export const TR_HOVER = `${TR} hover:bg-[#fafaf8]`

// There is no TableHead component here, and that is a decision rather than an
// omission. It was written, and then measured: of the 43 header blocks in the
// app only 19 are the plain "map a list of strings" shape it fitted. Adopting
// it would have left two ways to write a header — the component on 19 lists
// and hand-written JSX on 24 — and two ways to do one thing is the problem
// this work exists to remove, not a step towards fixing it. The class
// constants above cover all 43.
