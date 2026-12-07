import { useState, useMemo, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase, selectAll } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { fmtCurrency, invStatus, isCashJob, today, calcOwed } from '@/lib/utils'
import { splitBooks, isCashPaid, offBooksInvoice } from '@/lib/cashBooks'
import { moneyMoves, reconTotals, reconRows } from '@/lib/bankRecon'
import { registerTotals } from '@/lib/assets'
import { basTotals, hasGST, expIncGST, recognisedDate, unrecognisedIncome } from '@/lib/bas'
import { position, AGE_BUCKETS, AGE_LABEL, cashBoughtAssets } from '@/lib/position'
import { basDetailCSV } from '@/lib/basDetail'
import { basDetailHTML } from '@/lib/basDetailDoc'
import {
  fyLabel, fyRange, fyOptions, currentFY, currentQuarter,
  quarterRange, quarterLabel, inFY, inQuarter, QUARTER_MONTHS,
} from '@/lib/fy'
import { reconcileBankStatement } from '@/lib/ai'
import {
  Printer, Loader2, FileSpreadsheet, Download, ReceiptText, LineChart,
  Landmark, Upload, X, Scale,
} from 'lucide-react'
import { useBusinessSettings } from '@/pages/SettingsPage'

type Row = Record<string, any>

function useTable(table: string) {
  const { user } = useAuth()
  return useQuery({
    queryKey: [table, user?.id],
    queryFn: async () => {
      const { data } = await selectAll(table, user!.id)
      return (data ?? []) as Row[]
    },
    enabled: !!user,
  })
}

// Everything is reported on the Australian financial year — 1 July to 30
// June — with BAS quarters numbered inside it. See lib/fy.ts; this page used
// to use calendar years and calendar quarters, which is not what is lodged.

// hasGST and expIncGST live in lib/bas.ts, beside the figures they feed.

type LineSpec = [string, string, string] | null

function StatementRows({ rows }: { rows: LineSpec[] }) {
  return (
    <>
      {rows.map((r, i) => {
        if (r === null) return <hr key={i} className="border-none border-t border-black/[0.08] my-2" />
        const [label, value, kind] = r
        if (kind === 'header') return (
          <div key={i} className="text-[11px] font-bold text-[#666] uppercase mt-3 mb-1">{label}</div>
        )
        if (kind === 'sub') return (
          <div key={i} className="flex justify-between py-1 pl-4 border-b border-black/[0.04]">
            <span className="text-xs text-[#666]">{label}</span>
            <span className="text-xs text-[#666]">{value}</span>
          </div>
        )
        // 'warn' is for a figure that is NOT in the total beside it — money
        // the chosen basis recognises in no period. Amber rather than red: it
        // is not an error, it is something the report cannot place, and it
        // has to be visible or the total reads as the whole story.
        if (kind === 'warn') return (
          <div key={i} className="flex justify-between py-1.5 border-b border-black/[0.06] bg-amber-50 -mx-1 px-1 rounded">
            <span className="text-[13px] text-amber-900">{label}</span>
            <span className="text-[13px] font-medium text-amber-900">{value}</span>
          </div>
        )
        const bold = kind === 'bold' || kind.startsWith('total')
        const color = kind === 'total-red' ? '#c0392b' : kind === 'total-green' ? '#0a7c4e' : undefined
        return (
          <div key={i} className="flex justify-between py-1.5 border-b border-black/[0.06]">
            <span className="text-[13px]" style={bold ? { fontWeight: 600 } : undefined}>{label}</span>
            <span className="text-[13px]" style={{ fontWeight: bold ? 700 : 500, color }}>{value}</span>
          </div>
        )
      })}
    </>
  )
}


// Minimal markdown -> HTML for the reconciliation result
function mdHTML(src: string): string {
  const e = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const out: string[] = []
  let inList = false
  for (const raw of e(src).split('\n')) {
    const line = raw
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code style="background:rgba(0,0,0,.06);padding:1px 4px;border-radius:3px">$1</code>')
    const li = line.match(/^\s*[-*\u2022]\s+(.*)$/)
    const h = line.match(/^(#{1,4})\s+(.*)$/)
    if (li) {
      if (!inList) { out.push('<ul style="margin:4px 0;padding-left:18px">'); inList = true }
      out.push(`<li style="margin:2px 0">${li[1]}</li>`)
      continue
    }
    if (inList) { out.push('</ul>'); inList = false }
    if (h) { out.push(`<div style="font-weight:700;margin:10px 0 4px">${h[2]}</div>`); continue }
    if (!line.trim()) { out.push('<div style="height:6px"></div>'); continue }
    out.push(`<div>${line}</div>`)
  }
  if (inList) out.push('</ul>')
  return out.join('')
}

function csvRow(vals: (string | number)[]) {
  return vals.map(v => {
    const s = String(v ?? '')
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }).join(',')
}
function downloadCSV(name: string, rows: string[]) {
  const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name
  document.body.appendChild(a); a.click()
  setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url) }, 500)
}

// ── Position ────────────────────────────────────────────────
//
// Not a balance sheet, and it does not pretend to be: there is no bank
// balance and no equity side, because the app records transactions rather
// than account balances and has no opening capital figure. What it does
// answer is what a sole operator acts on — what do I own, who owes me, and
// what is the ATO going to want.
//
// Cash is absent, for a different reason in each row. A cash-bought asset is
// owned and counts; it simply earns no depreciation deduction. A cash job is
// never a receivable, because there is no invoice outstanding on one.
function PositionTab({ pos, assets, year, biz }: {
  pos: ReturnType<typeof position>
  assets: Row[]
  year: number
  biz: any
}) {
  const cashAssets = cashBoughtAssets(assets)
  const tile = (l: string, v: string, c?: string, sub?: string) => (
    <div key={l} className="bg-[#f5f4f0] rounded-lg px-4 py-3.5">
      <div className="text-[11px] text-[#666] mb-1">{l}</div>
      <div className="text-xl font-semibold" style={c ? { color: c } : undefined}>{v}</div>
      {sub && <div className="text-[11px] text-[#666] mt-0.5">{sub}</div>}
    </div>
  )

  return (
    <>
      <div className="grid gap-2.5 mb-3.5" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))' }}>
        {tile('Assets (written down)', fmtCurrency(pos.assetsWrittenDown), '#16a34a',
          `${pos.assetCount} on the register`)}
        {tile('Owed to you', fmtCurrency(pos.receivable), pos.receivable > 0 ? '#d97706' : undefined,
          `${pos.receivableCount} invoice${pos.receivableCount !== 1 ? 's' : ''}`)}
        {tile('Owed to the ATO', fmtCurrency(pos.owedToATO), pos.owedToATO > 0 ? '#dc2626' : undefined,
          'GST + estimated tax')}
        {tile('Net position', fmtCurrency(pos.net), pos.net >= 0 ? '#16a34a' : '#dc2626')}
      </div>

      <div className="bg-white border border-black/[0.12] rounded-xl p-4 mb-3.5">
        <h2 className="text-sm font-bold mb-1">Position — {fmtD2(today())}</h2>
        <div className="text-[11px] text-[#666] mb-3.5">
          {biz?.company_name || 'Northern Painters'}{biz?.abn ? ` · ABN ${biz.abn}` : ''}
          {' '}· asset values at FY {fyLabel(year)}
        </div>

        <StatementRows rows={[
          ['WHAT YOU OWN', '', 'header'],
          [`Plant & equipment, written down (${pos.assetCount} asset${pos.assetCount !== 1 ? 's' : ''})`,
            fmtCurrency(pos.assetsWrittenDown), ''],
          pos.assetsAtCost !== pos.assetsWrittenDown
            ? ['At original cost', fmtCurrency(pos.assetsAtCost), 'sub'] as LineSpec : null,
          cashAssets
            ? ['Of which bought with cash (owned, but not depreciable)', fmtCurrency(cashAssets), 'sub'] as LineSpec : null,
          null,

          ['OWED TO YOU', '', 'header'],
          ...AGE_BUCKETS.filter(b => pos.agedCount[b]).map(b => [
            `${AGE_LABEL[b]} (${pos.agedCount[b]})`, fmtCurrency(pos.aged[b]),
            b === '90+' ? 'warn' : 'sub',
          ] as LineSpec),
          ['Total owed to you (inc GST)', fmtCurrency(pos.receivable), 'bold'],
          null,

          ['OWED TO THE ATO', '', 'header'],
          [pos.gstOwed >= 0 ? 'GST for the quarter' : 'GST refund due to you',
            fmtCurrency(Math.abs(pos.gstOwed)), ''],
          [`Income tax set aside (${Math.round(pos.taxRate * 100)}% of declared profit)`,
            fmtCurrency(pos.taxSetAside), ''],
          ['Total owed to the ATO', fmtCurrency(pos.owedToATO), pos.owedToATO > 0 ? 'total-red' : 'total-green'],
          null,

          ['NET POSITION', fmtCurrency(pos.net), pos.net >= 0 ? 'total-green' : 'total-red'],
        ]} />

        <div className="text-[11px] text-[#666] mt-4 pt-2.5 border-t border-black/[0.08]">
          This is not a balance sheet. It leaves out your bank balance, any loans and the equity
          side, because the app records transactions rather than account balances — a statement
          that cannot balance should not claim to. Cash is excluded throughout: a cash job is
          never money owed to you, since no invoice is outstanding on one. A cash-bought asset is
          still owned and still counted, it simply earns no depreciation deduction.
          {pos.longOverdue > 0 && <> {fmtCurrency(pos.longOverdue)} has been owed for more than
          90 days and needs a decision rather than another reminder.</>}
        </div>
      </div>

      {pos.invoices.length > 0 && (
        <div className="bg-white border border-black/[0.12] rounded-xl p-4 mb-3.5">
          <div className="text-[13px] font-bold mb-2.5">Outstanding invoices — oldest first</div>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]" style={{ borderCollapse: 'collapse' }}>
              <thead>
                <tr className="text-[11px] text-[#666] uppercase">
                  <th className="text-left py-1.5 pr-2">Invoice</th>
                  <th className="text-left py-1.5 pr-2">Client</th>
                  <th className="text-left py-1.5 pr-2">Dated</th>
                  <th className="text-right py-1.5 pr-2">Overdue</th>
                  <th className="text-right py-1.5">Owed</th>
                </tr>
              </thead>
              <tbody>
                {pos.invoices.map(i => (
                  <tr key={i.id} className="border-t border-black/[0.06]">
                    <td className="py-1.5 pr-2">{i.id}</td>
                    <td className="py-1.5 pr-2">{i.client}</td>
                    <td className="py-1.5 pr-2 text-[#666]">{i.date}</td>
                    <td className="py-1.5 pr-2 text-right" style={i.daysOverdue > 90 ? { color: '#dc2626', fontWeight: 600 } : undefined}>
                      {i.daysOverdue > 0 ? `${i.daysOverdue} days` : '—'}
                    </td>
                    <td className="py-1.5 text-right font-medium">{fmtCurrency(i.owed)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  )
}

const fmtD2 = (d: string) =>
  new Date(d + 'T00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' })

export default function Tax() {
  const { data: invoices = [], isLoading } = useTable('np_invoices')
  const { data: materials = [] } = useTable('np_materials')
  const { data: expenses = [] } = useTable('np_expenses')
  const { data: labour = [] } = useTable('np_labour')
  const { data: jobs = [] } = useTable('np_jobs')
  const { data: assets = [] } = useTable('np_assets')

  // Cash jobs are off the books: their income, materials, labour and expenses
  // are excluded from BAS and from the tax summary entirely. Rows with no job
  // are overheads and stay in.
  const cashJobIds = useMemo(
    () => new Set(jobs.filter(isCashJob).map(j => j.id)),
    [jobs])
  const onBooks = (r: any) => !r.job_id || !cashJobIds.has(r.job_id)
  /**
   * An invoice reaches the BAS unless it is off the books — because its job
   * is a cash job, or because the invoice itself was declared cash.
   *
   * Materials and expenses keep using onBooks: an invoice is the only row
   * that can be declared cash on its own.
   */
  const invOnBooks = (i: any) => !offBooksInvoice(i, cashJobIds)
  const { data: biz } = useBusinessSettings()

  const curFY = currentFY()
  const [tab, setTab] = useState<'bas' | 'pl' | 'pos'>('bas')
  const [basis, setBasis] = useState<'cash' | 'accrual'>('cash')
  const [year, setYear] = useState(curFY)
  const [quarter, setQuarter] = useState(currentQuarter())

  // ── AI bank reconciliation (V16 analyzeBankStatement) ────
  const [recon, setRecon] = useState('')
  const [reconBusy, setReconBusy] = useState(false)
  const [reconErr, setReconErr] = useState('')
  const bankRef = useRef<HTMLInputElement>(null)

  async function analyseStatement(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const apiKey = biz?.ai_api_key?.trim()
    if (!apiKey) { setReconErr('No AI API key set. Add your Anthropic API key in Settings.'); return }
    setReconBusy(true); setReconErr(''); setRecon('')
    try {
      const text = await file.text()
      setRecon(await reconcileBankStatement(apiKey, text, {
        invoices, materials, expenses,
        companyName: biz?.company_name, abn: biz?.abn,
      }))
    } catch (err: any) {
      setReconErr(err?.message ?? 'Reconciliation failed')
    } finally {
      setReconBusy(false)
    }
  }

  const fyYears = useMemo(
    () => fyOptions([...invoices, ...materials, ...expenses, ...assets]
      .map(x => x.date ?? x.purchase_date)),
    [invoices, materials, expenses, assets])

  // V16 aggBAS()
  const bas = useMemo(() => basTotals({
    invoices, materials, expenses, assets, basis, year, quarter,
    onBooks, invOnBooks, invStatus,
  }), [invoices, materials, expenses, assets, basis, year, quarter, cashJobIds])


  // V16 aggPL(), now split on the books.
  //
  // Cash is not a kind of job, it is a kind of payment: a cash cost is not
  // deductible and a cash job's income is not declared, but both are real
  // money and both land on the after-tax line. splitBooks does the partition.
  const TAX_RATE = 0.25
  // The asset register's deduction for the year. A spray rig bought once is
  // deducted across the years it earns, so it reaches the P&L here rather
  // than as a cost in the month the invoice landed.
  const reg = useMemo(() => registerTotals(assets, year), [assets, year])
  // Income is recognised on the same basis as the BAS — see recognisedDate in
  // lib/bas.ts. This used to be hardwired to the invoice date while the BAS
  // defaulted to cash, so the two halves of this page answered different
  // questions and invited the wrong conclusion from anyone reading both.
  //
  // Costs are not re-dated: a material, an expense and a labour row each
  // record the date money moved, so they are recognised when paid either way.
  const pl = useMemo(() => splitBooks({
    invoices: invoices.filter(i => inFY(recognisedDate(i, basis, invStatus), year)),
    materials: materials.filter(m => inFY(m.date, year)),
    labour: labour.filter(l => inFY(l.date, year)),
    expenses: expenses.filter(e => inFY(e.date, year)),
    cashJobIds,
    taxRate: TAX_RATE,
    depreciation: reg.deduction,
    depreciationNonDeductible: reg.nonDeductible,
  }), [invoices, materials, labour, expenses, cashJobIds, year, reg, basis])

  const basRows: LineSpec[] = [
    ['SALES & INCOME', '', 'header'],
    ['G1 — Total sales (inc GST)', fmtCurrency(bas.salesIncGST), ''],
    // On a cash basis an invoice that has not been paid is in no quarter at
    // all. G1 is a lodged field, so what it cannot place is stated beside it
    // rather than left to be noticed.
    //
    // It says "not yet paid", not "no payment date". An invoice marked Paid
    // without a date falls back to its invoice date and is counted — see
    // recognisedDate — so the only invoice that lands here is one that has
    // not been paid. Naming it after a missing date read as a recording
    // fault, and sent somebody hunting for dates to correct that were never
    // missing.
    ...(bas.unrecognisedCount ? [[
      `Not in G1 — ${bas.unrecognisedCount} invoice${bas.unrecognisedCount === 1 ? '' : 's'} not yet paid (ex GST)`,
      fmtCurrency(bas.unrecognised), 'warn',
    ] as LineSpec] : []),
    ['G2 — Export sales', '$0.00', ''],
    ['G3 — Other GST-free sales', '$0.00', ''],
    ['G10 — Capital acquisitions (assets, inc GST)', fmtCurrency(bas.assetsIncGST), ''],
    ['1A — GST on sales', fmtCurrency(bas.gstCollected), 'bold'],
    null,
    ['PURCHASES & EXPENSES', '', 'header'],
    ['G11 — Total purchases (inc GST)', fmtCurrency(bas.purchasesIncGST), ''],
    ['Materials purchased', fmtCurrency(bas.matsIncGST), 'sub'],
    ['Overhead expenses (inc GST)', fmtCurrency(bas.expsIncGST), 'sub'],
    ...(bas.assetsExGST ? [['Assets purchased (inc GST)', fmtCurrency(bas.assetsIncGST), 'sub'] as LineSpec] : []),
    ['1B — GST credits on purchases', fmtCurrency(bas.totalGSTCredits), 'bold'],
    null,
    ['NET GST POSITION', '', 'header'],
    [bas.netGST > 0 ? 'Net GST payable to ATO' : 'GST refund due',
      fmtCurrency(Math.abs(bas.netGST)), bas.netGST > 0 ? 'total-red' : 'total-green'],
  ]

  // Income that a cash basis recognises in no period at all: unpaid, or paid
  // with no date recorded and never marked Paid. Named rather than silently
  // absent, the same way the off-books cash figures are — a P&L that quietly
  // understates income is the worst direction for that error to run.
  const lostIncome = useMemo(
    () => unrecognisedIncome(invoices, basis, invStatus, d => inFY(d, year), invOnBooks),
    [invoices, basis, year, cashJobIds])

  // Where the business stands today: what is owned, who owes, what the ATO
  // is due. Built from figures already derived above rather than recomputed.
  const pos = useMemo(() => position({
    invoices, assets, todayStr: today(), year,
    gstOwed: bas.netGST,
    taxableProfit: pl.taxableProfit,
    taxRate: pl.taxRate,
    invOnBooks, calcOwed,
  }), [invoices, assets, year, bas, pl, cashJobIds])

  // Only the declared side is read here. splitBooks still partitions the
  // year, because the Dashboard needs the other half, but nothing on this
  // page may touch it: these statements are what the ATO sees and no more.
  const { books } = pl
  const profitCol = (v: number) => v >= 0 ? 'total-green' : 'total-red'

  const plRows: LineSpec[] = [
    ['DECLARED INCOME', '', 'header'],
    ['Revenue from painting services (ex GST)', fmtCurrency(books.income), ''],
    lostIncome.count
      ? [`Not counted — ${lostIncome.count} invoice${lostIncome.count === 1 ? '' : 's'} not yet paid`,
         fmtCurrency(lostIncome.exGST), 'warn'] as LineSpec
      : null,
    ['TOTAL INCOME', fmtCurrency(books.income), 'total-green'],
    null,
    ['COST OF GOODS SOLD', '', 'header'],
    ['Materials & supplies', fmtCurrency(books.materials), ''],
    ['Labour & subcontractors', fmtCurrency(books.labour), ''],
    ['GROSS PROFIT', fmtCurrency(books.income - books.materials - books.labour),
      profitCol(books.income - books.materials - books.labour)],
    null,
    ['OVERHEAD EXPENSES', '', 'header'],
    ...Object.entries(pl.byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => [c, fmtCurrency(v), ''] as LineSpec),
    books.expenses ? ['TOTAL OVERHEADS', fmtCurrency(books.expenses), 'bold'] as LineSpec : null,
    ...(books.depreciation ? [
      null,
      ['DEPRECIATION', '', 'header'],
      [`Assets written down (${reg.count} on the register)`, fmtCurrency(books.depreciation), ''],
    ] as LineSpec[] : []),
    null,
    ['TAXABLE PROFIT', fmtCurrency(pl.taxableProfit), profitCol(pl.taxableProfit)],
    [`Estimated income tax (${Math.round(pl.taxRate * 100)}%)`, fmtCurrency(pl.tax), ''],
    ['PROFIT AFTER TAX (declared)', fmtCurrency(pl.taxableProfit - pl.tax), profitCol(pl.taxableProfit - pl.tax)],

    // Cash is not here, and that is the point: this statement is the
    // declared position, what the ATO sees and nothing else. A cash cost
    // claims no deduction and no GST credit, and a cash job's income is not
    // declared, so none of it belongs on a page you hand to an accountant.
    // The money is real and is reported where it is acted on — the Dashboard
    // and the Profitability page — as profit already clear of tax.

    null,
    ['GST SUMMARY', '', 'header'],
    ['GST collected from clients', fmtCurrency(pl.gstCollected), ''],
    ['GST credits (materials + expenses, excl. cash)', fmtCurrency(pl.gstCredits), ''],
    ['Net GST payable', fmtCurrency(pl.netGST), pl.netGST > 0 ? 'total-red' : 'total-green'],
  ]

  function printReport(type: 'bas' | 'pl') {
    const title = type === 'bas' ? `BAS ${quarterLabel(year, quarter)}` : `P&L Statement FY ${fyLabel(year)}`
    const el = document.getElementById(type === 'bas' ? 'tax-bas-detail' : 'tax-pl-detail')
    const content = el?.innerHTML ?? ''
    const company = biz?.company_name || 'Northern Painters'
    const meta = [biz?.abn ? `ABN ${biz.abn}` : '', biz?.licence ? `Lic ${biz.licence}` : '',
      `Generated ${new Date().toLocaleDateString('en-AU')}`].filter(Boolean).join(' · ')
    const w = window.open('', '_blank')
    if (!w) return
    w.document.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${title} — ${company}</title>
<style>body{font-family:Arial,sans-serif;font-size:12px;padding:30px;color:#1a1a18}
h1{font-size:18px;margin-bottom:4px}h2{font-size:14px;margin:16px 0 8px;border-bottom:1px solid #ccc;padding-bottom:4px}
.meta{font-size:10px;color:#888;margin-bottom:16px}</style></head>
<body><h1>${company}</h1><div class="meta">${meta}</div>${content}</body></html>`)
    w.document.close()
    setTimeout(() => w.print(), 400)
  }

  /**
   * The detail behind the BAS, in the shape an accountant asks for:
   * Date | Who paid to / received from | Description | Amount | GST.
   *
   * Not the Xero CSV. That one carries *AccountCode and *TaxType and no GST
   * column at all, because Xero works the GST out itself — which is fine for
   * an importer and useless to a person reading it.
   *
   * Follows the quarter and the basis chosen above, because "sales received
   * from 1 July to 30 September" is a cash-basis question and answering it
   * from invoice dates would list sales that have not been received.
   */
  /** The same figures, typeset to be read or saved as a PDF. */
  function printBASDetail() {
    const w = window.open('', '_blank')
    if (!w) return
    w.document.write(basDetailHTML({
      invoices, materials, expenses, assets, basis, year, quarter,
      onBooks, invOnBooks, invStatus,
    }, biz))
    w.document.close()
  }

  function exportBASDetail() {
    const rows = basDetailCSV({
      invoices, materials, expenses, assets, basis, year, quarter,
      onBooks, invOnBooks, invStatus,
    }, biz?.company_name ?? '', biz?.abn ?? '')
    downloadCSV(`NP_BAS_detail_Q${quarter}_${fyLabel(year).replace('–', '-')}.csv`, rows)
  }

  // V16 exportXeroSales()
  function exportXeroSales() {
    const headers = ['*ContactName','EmailAddress','*InvoiceNumber','Reference','*InvoiceDate','*DueDate','*Description','*Quantity','*UnitAmount','*AccountCode','*TaxType','Currency']
    const rows = [csvRow(headers)]
    // Off the books was never declared, so it is not exported either.
    const undeclared = invoices.filter(i => (i.agreed_ex_gst || 0) > 0 && !invOnBooks(i)).length
    invoices.filter(i => (i.agreed_ex_gst || 0) > 0 && invOnBooks(i)).forEach(inv => {
      const date = inv.date || today()
      rows.push(csvRow([
        inv.client || '', inv.email || '', inv.id || '', inv.job_id || '',
        date, inv.due_date || date, inv.notes || 'Painting services',
        '1', (inv.agreed_ex_gst || 0).toFixed(2), '200', 'OUTPUT2', 'AUD',
      ]))
    })
    downloadCSV(`NP_Xero_Sales_${today()}.csv`, rows)
    alert(`Sales CSV exported — ${rows.length - 1} invoice${rows.length - 1 !== 1 ? 's' : ''}.`
      + (undeclared ? ` ${undeclared} left out — off the books.` : '')
      + ' Import via Xero → Accounting → Import.')
  }

  /**
   * Every movement of money over a period, to tick off against a statement.
   *
   * A statement has one column of dates and one of amounts, and each amount
   * is what actually moved — inc GST, on the day it moved. So this is one
   * list, money in and money out together, oldest first, rather than the
   * Xero exports' two files of ex-GST claims.
   *
   * Cash rows are included and marked, because the first question when a
   * figure does not match is whether it was the cash job, and a row that
   * says "not on the statement" answers it better than a row that is absent.
   */
  function exportReconciliation(scope: 'quarter' | 'year') {
    const [from, to] = scope === 'quarter' ? quarterRange(year, quarter) : fyRange(year)
    const moves = moneyMoves({
      invoices, materials, expenses, labour, assets, jobs, from, to,
    })
    const t = reconTotals(moves)
    const label = scope === 'quarter' ? quarterLabel(year, quarter) : `FY ${fyLabel(year)}`

    const rows = [
      csvRow([`Bank reconciliation — ${label}`]),
      csvRow([`${from} to ${to}`]),
      csvRow([]),
      ...reconRows(moves).map(csvRow),
      csvRow([]),
      csvRow(['On the statement — money in', t.inOnStatement]),
      csvRow(['On the statement — money out', t.outOnStatement]),
      csvRow(['Net movement the statement should show', t.netOnStatement]),
      csvRow(['Cash in (not on the statement)', t.inCash]),
      csvRow(['Cash out (not on the statement)', t.outCash]),
      ...(t.undatedCount
        ? [csvRow([`${t.undatedCount} row(s) carry no date and cannot be matched`])]
        : []),
    ]
    downloadCSV(`NP_Bank_Reconciliation_${scope === 'quarter' ? `Q${quarter}_` : ''}${fyLabel(year).replace('\u2013', '-')}.csv`, rows)
    alert(
      `${moves.length} movement${moves.length !== 1 ? 's' : ''} exported for ${label}.\n\n`
      + `The statement should show ${fmtCurrency(t.inOnStatement)} in and `
      + `${fmtCurrency(t.outOnStatement)} out, a net ${fmtCurrency(t.netOnStatement)}.`
      + (t.inCash + t.outCash > 0
        ? `\n\n${fmtCurrency(t.inCash + t.outCash)} of cash is in the file but will NOT be on the `
          + 'statement — those rows are marked.'
        : ''),
    )
  }

  // V16 exportXeroBills()
  function exportXeroBills() {
    const headers = ['*ContactName','*InvoiceNumber','Reference','*InvoiceDate','*DueDate','*Description','*Quantity','*UnitAmount','*AccountCode','*TaxType','Currency']
    const rows = [csvRow(headers)]
    // A cash purchase is not claimed, so it does not belong in the accounts.
    const held = [...materials, ...expenses].filter(isCashPaid).length
    materials.filter(m => !isCashPaid(m)).forEach((m, i) => {
      const invno = m.receipt_no || `MAT-${String(i + 1).padStart(4, '0')}`
      rows.push(csvRow([
        m.supplier || 'Unknown', invno, m.job_id || '', m.date || '', m.date || '',
        m.mat_desc || '', '1', (m.cost_ex_gst || 0).toFixed(2), '310', 'INPUT2', 'AUD',
      ]))
    })
    expenses.filter(e => !isCashPaid(e)).forEach((e, i) => {
      rows.push(csvRow([
        e.supplier || 'Unknown', `EXP-${String(i + 1).padStart(4, '0')}`, e.job_id || '',
        e.date || '', e.date || '', e.exp_desc || '', '1', (e.amount_ex_gst || 0).toFixed(2), '310', 'INPUT2', 'AUD',
      ]))
    })
    downloadCSV(`NP_Xero_Bills_${today()}.csv`, rows)
    alert(`Bills CSV exported — ${rows.length - 1} item${rows.length - 1 !== 1 ? 's' : ''}.`
      + (held ? ` ${held} cash purchase${held !== 1 ? 's' : ''} left out — cash is not deductible.` : '')
      + ' Import via Xero → Accounting → Import.')
  }

  if (isLoading) return (
    <div className="flex items-center justify-center h-64"><Loader2 size={20} className="animate-spin text-blue-600" /></div>
  )

  const [qFrom, qTo] = quarterRange(year, quarter)
  const fmtD = (d: string) => new Date(d + 'T00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })
  const BTN = 'px-2.5 py-1.5 text-[13px] bg-white border border-black/20 rounded-lg hover:bg-[#f5f4f0]'

  return (
    <div className="p-5">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
        <h2 className="text-[17px] font-semibold text-gray-900">Tax &amp; Bookkeeping</h2>
        <div className="flex gap-2 flex-wrap">
          {tab === 'bas' && (
            <>
              <button onClick={printBASDetail} className={`${BTN} flex items-center gap-1.5`}
                title="A readable statement — date, payee, description, amount and GST by category. Print or save as PDF.">
                <ReceiptText size={14} /> BAS detail (print / PDF)
              </button>
              <button onClick={exportBASDetail} className={`${BTN} flex items-center gap-1.5`}
                title="The same figures as a spreadsheet, for your accountant to work in">
                <FileSpreadsheet size={14} /> BAS detail (CSV)
              </button>
            </>
          )}
          <button onClick={() => printReport('bas')} className={`${BTN} flex items-center gap-1.5`}><Printer size={14} /> Print BAS</button>
          <button onClick={() => printReport('pl')} className={`${BTN} flex items-center gap-1.5`}><Printer size={14} /> Print P&amp;L</button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border border-black/[0.12] rounded-lg overflow-hidden w-fit mb-4">
        {([['bas', 'BAS / GST', ReceiptText], ['pl', 'P&L / Income', LineChart], ['pos', 'Position', Scale]] as const).map(([id, label, Icon], i) => (
          <button key={id} onClick={() => setTab(id)}
            className={`flex items-center gap-1.5 px-3.5 py-2 text-[13px] ${i ? 'border-l border-black/[0.12]' : ''} ${tab === id ? 'bg-blue-600 text-white' : 'bg-white hover:bg-[#f5f4f0]'}`}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {/* The basis governs both tabs, so the control sits outside them. It
          used to live on the BAS tab alone, which left the P&L silently on
          the invoice date while the BAS defaulted to cash — the two read
          side by side implied a discrepancy that did not exist. */}
      <div className="flex gap-2 mb-3 flex-wrap items-center">
        <label className="text-[13px] font-semibold">Accounting basis:</label>
        <div className="flex border border-black/[0.12] rounded-[7px] overflow-hidden">
          {(['cash', 'accrual'] as const).map((b, i) => (
            <button key={b} onClick={() => setBasis(b)}
              className={`text-xs px-3 py-1.5 ${i ? 'border-l border-black/[0.12]' : ''} ${basis === b ? 'bg-blue-600 text-white' : 'bg-white hover:bg-[#f5f4f0]'}`}>
              {b === 'cash' ? 'Cash basis' : 'Accrual basis'}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-[#666]">
          {basis === 'cash'
            ? 'Income counted when payment was received (date paid). Costs are counted when paid on either basis.'
            : 'Income counted when the invoice was issued (invoice date). Costs are counted when paid on either basis.'}
        </span>
      </div>

      {tab === 'pos' ? <PositionTab pos={pos} assets={assets} year={year} biz={biz} /> : tab === 'bas' ? (
        <>
          <div className="flex gap-2 mb-3 flex-wrap items-center">
            <label className="text-[13px] font-semibold">Financial year:</label>
            <select value={year} onChange={e => setYear(parseInt(e.target.value))}
              className="px-2.5 py-1.5 border border-black/20 rounded-lg text-[13px] bg-white focus:outline-none focus:ring-1 focus:ring-blue-500">
              {fyYears.map(y => <option key={y} value={y}>{fyLabel(y)}</option>)}
            </select>
            <label className="text-[13px] font-semibold">Quarter:</label>
            {[1, 2, 3, 4].map(q => (
              <button key={q} onClick={() => setQuarter(q)}
                title={`Q${q} — ${QUARTER_MONTHS[q - 1]}`}
                className={`px-2.5 py-1.5 text-[13px] rounded-lg border ${quarter === q ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-black/20 hover:bg-[#f5f4f0]'}`}>
                Q{q} <span className="text-[10px] opacity-70">{QUARTER_MONTHS[q - 1]}</span>
              </button>
            ))}
            <span className="text-xs text-[#666]">{fmtD(qFrom)} – {fmtD(qTo)}</span>
          </div>

          <div className="grid gap-2.5 mb-3.5" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))' }}>
            {[
              { l: 'Total sales (ex GST)', v: fmtCurrency(bas.totalSales), c: '#16a34a' },
              { l: 'GST collected', v: fmtCurrency(bas.gstCollected) },
              { l: 'GST credits', v: fmtCurrency(bas.totalGSTCredits), c: '#16a34a' },
              { l: 'Net GST to ATO', v: fmtCurrency(bas.netGST), c: bas.netGST > 0 ? '#dc2626' : '#16a34a' },
            ].map(m => (
              <div key={m.l} className="bg-[#f5f4f0] rounded-lg px-4 py-3.5">
                <div className="text-[11px] text-[#666] mb-1">{m.l}</div>
                <div className="text-xl font-semibold" style={m.c ? { color: m.c } : undefined}>{m.v}</div>
              </div>
            ))}
          </div>

          <div id="tax-bas-detail">
            <div className="bg-white border border-black/[0.12] rounded-xl p-4 mb-3.5">
              <h2 className="text-sm font-bold mb-3">BAS Summary — {quarterLabel(year, quarter)}</h2>
              <div className="text-[11px] text-[#666] mb-3">
                Period: {new Date(qFrom + 'T00:00').toLocaleDateString('en-AU')} to {new Date(qTo + 'T00:00').toLocaleDateString('en-AU')}
              </div>
              <StatementRows rows={basRows} />
              <div className="text-[11px] text-[#666] mt-4 pt-2.5 border-t border-black/[0.08]">
                {/* No cash disclosure here. Cash claims no GST credit and a cash
                    job makes no sale, so none of it is in any field above — and a
                    BAS summary is not the place to count what was never part of
                    it. The cash side of the year is on the Dashboard. */}
                Based on {bas.invCount} invoice{bas.invCount !== 1 ? 's' : ''} and {bas.txnCount} purchase/expense
                transaction{bas.txnCount !== 1 ? 's' : ''} in this period. Confirm with your registered BAS agent or accountant before lodging.
              </div>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="flex gap-2 mb-3 flex-wrap items-center">
            <label className="text-[13px] font-semibold">Financial year:</label>
            <select value={year} onChange={e => setYear(parseInt(e.target.value))}
              className="px-2.5 py-1.5 border border-black/20 rounded-lg text-[13px] bg-white focus:outline-none focus:ring-1 focus:ring-blue-500">
              {fyYears.map(y => <option key={y} value={y}>{fyLabel(y)}</option>)}
            </select>
          </div>

          <div className="grid gap-2.5 mb-3.5" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))' }}>
            {[
              { l: 'Declared income (ex GST)', v: fmtCurrency(books.income), c: '#16a34a' },
              { l: 'Deductible expenses', v: fmtCurrency(books.costs) },
              { l: 'Taxable profit', v: fmtCurrency(pl.taxableProfit), c: pl.taxableProfit >= 0 ? '#16a34a' : '#dc2626' },
              { l: `Est. tax @ ${Math.round(pl.taxRate * 100)}%`, v: fmtCurrency(pl.tax), c: '#d97706' },
              { l: 'Profit after tax (declared)', v: fmtCurrency(pl.taxableProfit - pl.tax), c: pl.taxableProfit - pl.tax >= 0 ? '#16a34a' : '#dc2626' },
            ].map(m => (
              <div key={m.l} className="bg-[#f5f4f0] rounded-lg px-4 py-3.5">
                <div className="text-[11px] text-[#666] mb-1">{m.l}</div>
                <div className="text-xl font-semibold" style={m.c ? { color: m.c } : undefined}>{m.v}</div>
              </div>
            ))}
          </div>

          <div id="tax-pl-detail">
            <div className="bg-white border border-black/[0.12] rounded-xl p-4 mb-3.5">
              <h2 className="text-sm font-bold mb-1">Profit &amp; Loss Statement — FY {fyLabel(year)}</h2>
              <div className="text-[11px] text-[#666] mb-3.5">
                1 July {year - 1} to 30 June {year} · {biz?.company_name || 'Northern Painters'}
                {biz?.abn ? ` · ABN ${biz.abn}` : ''}
              </div>
              <StatementRows rows={plRows} />
              <div className="text-[11px] text-[#666] mt-4 pt-2.5 border-t border-black/[0.08]">
                This report is prepared from app data only. Confirm all figures with your accountant before lodging your
                tax return. Income tax rate of {Math.round(pl.taxRate * 100)}% applies to base rate entities — verify your applicable rate.

              </div>
            </div>
          </div>
        </>
      )}

      {/* Bank reconciliation */}
      <div className="bg-white border border-black/[0.12] rounded-xl p-4 mb-3.5">
        <div className="flex justify-between items-center mb-2 flex-wrap gap-2">
          <div className="text-[13px] font-bold flex items-center gap-1.5">
            <Landmark size={14} /> Bank reconciliation
          </div>
          <span className="text-[11px] text-[#666]">One list of what moved, to tick off</span>
        </div>
        <div className="text-xs text-[#666] mb-2.5">
          Money in and money out together, oldest first, each at what actually hit the account —
          inc GST, on the day it moved. Cash is in the file and marked <b>not on the statement</b>,
          because when a figure does not match that is the first thing to rule out.
        </div>
        <div className="flex gap-2 flex-wrap">
          <button onClick={() => exportReconciliation('quarter')}
            className="flex items-center gap-1.5 px-3 py-1.5 text-[13px] bg-blue-600 hover:bg-blue-700 text-white rounded-lg">
            <Download size={14} /> {quarterLabel(year, quarter)}
          </button>
          <button onClick={() => exportReconciliation('year')} className={`${BTN} flex items-center gap-1.5`}>
            <Download size={14} /> All of FY {fyLabel(year)}
          </button>
        </div>
      </div>

      {/* Xero export */}
      <div className="bg-white border border-black/[0.12] rounded-xl p-4">
        <div className="flex justify-between items-center mb-2 flex-wrap gap-2">
          <div className="text-[13px] font-bold flex items-center gap-1.5"><FileSpreadsheet size={14} /> Xero Export</div>
          <span className="text-[11px] text-[#666]">Compatible CSV for Xero import</span>
        </div>
        <div className="text-xs text-[#666] mb-2.5">
          In Xero: Accounting → Import. Sales = invoices, Bills = materials &amp; expenses.
        </div>
        <div className="flex gap-2 flex-wrap">
          <button onClick={exportXeroSales}
            className="flex items-center gap-1.5 px-3 py-1.5 text-[13px] bg-blue-600 hover:bg-blue-700 text-white rounded-lg">
            <FileSpreadsheet size={14} /> Sales (Invoices) CSV
          </button>
          <button onClick={exportXeroBills}
            className="flex items-center gap-1.5 px-3 py-1.5 text-[13px] bg-blue-600 hover:bg-blue-700 text-white rounded-lg">
            <FileSpreadsheet size={14} /> Bills (Materials+Expenses) CSV
          </button>
          <button onClick={() => { exportXeroSales(); setTimeout(exportXeroBills, 500) }} className={`${BTN} flex items-center gap-1.5`}>
            <Download size={14} /> Export Both
          </button>
        </div>
      </div>

      {/* AI bank reconciliation */}
      <div className="bg-white border border-black/[0.12] rounded-xl p-4 mt-3.5">
        <div className="flex justify-between items-center mb-2 flex-wrap gap-2">
          <div className="text-[13px] font-bold flex items-center gap-1.5"><Landmark size={14} /> Bank Reconciliation</div>
          <span className="text-[11px] text-[#666]">AI-powered matching</span>
        </div>
        <div className="text-xs text-[#666] mb-2.5">
          Upload a bank statement CSV — AI matches credits to invoices, debits to purchases, flags unmatched
          transactions, and verifies the GST position.
        </div>

        <button onClick={() => bankRef.current?.click()} disabled={reconBusy}
          className="flex items-center gap-1.5 px-3 py-1.5 text-[13px] bg-blue-600 hover:bg-blue-700 text-white rounded-lg disabled:opacity-50">
          {reconBusy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
          {reconBusy ? 'Analysing statement…' : 'Upload Bank Statement (CSV)'}
        </button>
        <input ref={bankRef} type="file" accept=".csv,.txt,text/csv" className="hidden" onChange={analyseStatement} />

        {reconErr && (
          <div className="mt-2.5 text-xs text-[#c0392b] bg-[#fef2f2] rounded-lg px-3 py-2">{reconErr}</div>
        )}

        {recon && (
          <div className="mt-3 border-t border-black/[0.12] pt-3">
            <div className="text-[13px] leading-relaxed" dangerouslySetInnerHTML={{ __html: mdHTML(recon) }} />
            <button onClick={() => setRecon('')}
              className="flex items-center gap-1 mt-2.5 px-2.5 py-1 text-[11px] bg-white border border-black/20 rounded-lg hover:bg-[#f5f4f0]">
              <X size={11} /> Clear
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
