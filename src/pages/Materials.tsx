import { useState, useMemo, useRef, Fragment } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase, fetchAllRows } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { Modal } from '@/components/ui/Modal'
import JobPicker from '@/components/JobPicker'
import { Input, Select, TextArea } from '@/components/ui/Field'
import {
  fmtCurrency, fmtDate, genId, today, toNum, lineItemsOf,
  findDuplicateMaterial, jobBillingType, type DuplicateHit, type InvoiceLineItem,
} from '@/lib/utils'
import { PAID_BY, isCashPaid } from '@/lib/cashBooks'
import { NOT_BILLABLE } from '@/lib/utils'
import { extractInvoice } from '@/lib/ai'
import MaterialIntakePanel from '@/components/MaterialIntakePanel'
import { useBusinessSettings } from '@/pages/SettingsPage'
import {
  Plus, Loader2, Trash2, Edit2, Scan, AlertCircle,
  Camera, ScanLine, ArrowUpDown, X, Info, AlertTriangle, MapPin, ChevronDown,
} from 'lucide-react'
import { invalidateTable } from '../lib/queryKeys'
import { SyncedInput } from '@/components/ui/SyncedInput'
import { SURFACE } from '@/components/ui/Card'

const CATEGORIES = ['Paint', 'Primer/Undercoat', 'Filler/Putty', 'Tape/Masking', 'Brushes/Rollers', 'Sandpaper/Prep', 'Caulk/Sealant', 'Solvent/Cleaner', 'Hardware', 'Other']
// 'Not billable' is work or paint the client never pays for — making good a
// defect. It still costs you, so it still counts against the job.
const BILLING_TYPES = ['Fixed Quote', 'Hourly', 'Hourly/Estimate', NOT_BILLABLE]

// V16 .ii / .is — borderless inline table controls
const II = 'border-none bg-transparent text-[12.5px] w-full focus:outline-none focus:bg-blue-50/60 rounded px-0.5'
const IS = 'border-none bg-transparent text-xs cursor-pointer focus:outline-none max-w-[150px]'

/** Scanned line items — shown both under an expanded row and in the scan preview. */
function LineItemsTable({ items }: { items: InvoiceLineItem[] }) {
  const th = 'px-1.5 py-1 border-b border-black/[0.12] text-[#666] font-medium'
  const td = 'px-1.5 py-1 border-b border-black/[0.06]'
  return (
    <table className="w-full text-[11px] border-collapse">
      <thead>
        <tr>
          <th className={`text-left ${th}`}>Description</th>
          <th className={`w-12 text-center ${th}`}>Qty</th>
          <th className={`w-24 text-right ${th}`}>Ex GST</th>
        </tr>
      </thead>
      <tbody>
        {items.map((li, i) => (
          <tr key={i}>
            <td className={td}>{li.description || '—'}</td>
            <td className={`${td} text-center text-[#666]`}>{li.qty || 1}</td>
            <td className={`${td} text-right whitespace-nowrap`}>{fmtCurrency(li.total_ex_gst)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function useMaterials() {
  const { user } = useAuth()
  return useQuery<any[]>({
    queryKey: ['np_materials', user?.id],
    queryFn: async () => {
      // Every row: the duplicate check has to see invoices older than the
      // most recent 1000, which is where an unbounded select stops.
      return fetchAllRows('np_materials', user!.id, { orderBy: 'date' })
    },
    enabled: !!user,
  })
}

function useJobs() {
  const { user } = useAuth()
  return useQuery<any[]>({
    queryKey: ['np_jobs_mat', user?.id],
    queryFn: async () => {
      const { data } = await supabase.from('np_jobs').select('id,client,address').eq('user_id', user!.id).order('id', { ascending: false })
      return data ?? []
    },
    enabled: !!user,
  })
}

/**
 * Just enough of the labour log to tell which jobs were being worked.
 *
 * Two columns, not the table: this is only ever asked "was anything logged on
 * job X around date Y", and the intake panel is the only caller.
 */
function useLabourDates() {
  const { user } = useAuth()
  return useQuery<any[]>({
    queryKey: ['np_labour_dates_mat', user?.id],
    queryFn: async () => {
      const { data } = await supabase.from('np_labour').select('job_id,date').eq('user_id', user!.id)
      return data ?? []
    },
    enabled: !!user,
  })
}

function useUpsertMaterial() {
  const qc = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: async (row: any) => {
      const { error } = await (supabase.from('np_materials') as any).upsert({
        ...row,
        user_id: user!.id,
        updated_at: new Date().toISOString(),
      })
      if (error) throw error
    },
    onSuccess: () => invalidateTable(qc, 'np_materials'),
  })
}

function useDeleteMaterial() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await (supabase.from('np_materials') as any).delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => invalidateTable(qc, 'np_materials'),
  })
}

function emptyForm() {
  return {
    id: '',
    job_id: '',
    client: '',
    date: today(),
    supplier: '',
    mat_desc: '',
    category: 'Paint',
    billing_type: 'Fixed Quote',
    paid_by: 'Bank',
    cost_ex_gst: '' as any,
    gst: '' as any,
    total_inc_gst: '' as any,
    receipt_no: '',
    notes: '',
    line_items: [] as InvoiceLineItem[],
  }
}

export default function Materials() {
  const { data: materials = [], isLoading } = useMaterials()
  const { data: jobs = [] } = useJobs()
  const { data: labour = [] } = useLabourDates()
  const { data: bizSettings } = useBusinessSettings()
  const upsert = useUpsertMaterial()
  const del = useDeleteMaterial()

  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState('All')
  const [jobFilter, setJobFilter] = useState('All')
  const [form, setForm] = useState(emptyForm())
  const [modalOpen, setModalOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [dupOf, setDupOf] = useState<DuplicateHit<any> | null>(null)  // V16 duplicate invoice check
  const [matchedJobId, setMatchedJobId] = useState<string | null>(null) // job matched from the invoice address
  const [showItems, setShowItems] = useState(false)
  const [openRows, setOpenRows] = useState<Set<string>>(new Set())
  const [asc, setAsc] = useState(false)
  const scanInputRef = useRef<HTMLInputElement>(null)
  const camRef = useRef<HTMLInputElement>(null)
  const galRef = useRef<HTMLInputElement>(null)

  // V16 scanMatInvoice — open the form, then run OCR into it
  async function handleHeaderScan(e: React.ChangeEvent<HTMLInputElement>) {
    if (!e.target.files?.[0]) return
    setForm(emptyForm())
    resetScanState()
    setModalOpen(true)
    await handleScan(e)
  }

  // Inline edit — save a single field immediately
  async function quickEdit(m: any, patch: Record<string, any>) {
    await upsert.mutateAsync({ ...m, ...patch })
  }

  const ef = (k: string) => (e: React.ChangeEvent<any>) => {
    const v = e.target.value
    // Typing an invoice number by hand gets the same check a scan does —
    // previously only scanned invoices were ever tested for duplicates.
    if (k === 'receipt_no' || k === 'supplier' || k === 'date' || k === 'cost_ex_gst') {
      setDupOf(findDuplicateMaterial(materials, {
        receipt_no: form.receipt_no, supplier: form.supplier,
        date: form.date, cost_ex_gst: form.cost_ex_gst, [k]: v,
      }, form.id))
    }
    setForm(p => {
      const next = { ...p, [k]: v }
      // Auto-calc GST and total from ex-GST
      if (k === 'cost_ex_gst') {
        const ex = parseFloat(v) || 0
        next.gst = parseFloat((ex * 0.1).toFixed(2))
        next.total_inc_gst = parseFloat((ex * 1.1).toFixed(2))
      }
      return next
    })
  }

  const filtered = useMemo(() => {
    const s = search.toLowerCase()
    const rows = materials.filter(m => {
      const matchSearch = !s || [m.mat_desc, m.supplier, m.receipt_no, m.notes, m.job_id].some(v => v?.toLowerCase().includes(s))
      const matchCat = catFilter === 'All' || m.category === catFilter
      const matchJob = jobFilter === 'All' || m.job_id === jobFilter
      return matchSearch && matchCat && matchJob
    })
    return [...rows].sort((a, b) => {
      const da = a.date || '', db = b.date || ''
      return asc ? (da < db ? -1 : da > db ? 1 : 0) : (da > db ? -1 : da < db ? 1 : 0)
    })
  }, [materials, search, catFilter, jobFilter, asc])

  const totals = useMemo(() => ({
    ex: filtered.reduce((s, m) => s + (m.cost_ex_gst ?? 0), 0),
    gst: filtered.reduce((s, m) => s + (m.gst ?? 0), 0),
    inc: filtered.reduce((s, m) => s + (m.total_inc_gst ?? 0), 0),
  }), [filtered])

  function resetScanState() {
    setScanError(null); setDupOf(null); setMatchedJobId(null); setShowItems(false)
  }

  function openNew() {
    setForm(emptyForm())
    resetScanState()
    setModalOpen(true)
  }

  function openEdit(m: any) {
    // lineItemsOf keeps items from older rows that still nest them under extra.
    setForm({ ...emptyForm(), ...m, line_items: lineItemsOf(m) })
    resetScanState()
    // Excluding this row's own id, so a row never flags itself.
    setDupOf(findDuplicateMaterial(materials, m, m.id))
    setModalOpen(true)
  }

  async function handleScan(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const apiKey = bizSettings?.ai_api_key?.trim()
    if (!apiKey) {
      setScanError('No AI API key set. Add your Anthropic API key in Settings.')
      if (scanInputRef.current) scanInputRef.current.value = ''
      return
    }
    setScanning(true)
    resetScanState()
    try {
      const result = await extractInvoice(apiKey, file)

      // V16: warn if this invoice number is already on file
      setDupOf(findDuplicateMaterial(materials, {
        receipt_no: result.receipt_no, supplier: result.supplier,
        date: result.date || form.date, cost_ex_gst: result.cost_ex_gst,
      }, form.id))

      // V16: auto-match a job from the delivery address on the invoice
      const addr = (result.job_address || '').toLowerCase().trim()
      const matched = addr
        ? jobs.find(j => {
            const a = (j.address || '').toLowerCase()
            if (!a) return false
            return a.includes(addr.split(',')[0]) || addr.includes(a.split(',')[0])
          })
        : undefined
      setMatchedJobId(matched?.id ?? null)

      setForm(f => ({
        ...f,
        supplier:      result.supplier || f.supplier,
        mat_desc:      result.description || f.mat_desc,
        date:          result.date || f.date,
        receipt_no:    result.receipt_no || f.receipt_no,
        cost_ex_gst:   result.cost_ex_gst ?? f.cost_ex_gst,
        gst:           result.gst ?? f.gst,
        total_inc_gst: result.total_inc_gst ?? f.total_inc_gst,
        category:      result.category || f.category,
        notes:         result.notes ? (f.notes ? `${f.notes}\n${result.notes}` : result.notes) : f.notes,
        job_id:        matched?.id ?? f.job_id,
        line_items:    result.items.length ? result.items : f.line_items,
      }))
    } catch (err: any) {
      setScanError(err?.message || 'Scan failed. Check your API key and try again.')
    } finally {
      setScanning(false)
      if (scanInputRef.current) scanInputRef.current.value = ''
    }
  }

  async function save() {
    setSaving(true)
    try {
      await upsert.mutateAsync({
        ...form,
        id: form.id || genId('mat'),
        cost_ex_gst: toNum(form.cost_ex_gst) ?? 0,
        gst: toNum(form.gst) ?? 0,
        total_inc_gst: toNum(form.total_inc_gst) ?? 0,
      })
      setModalOpen(false)
    } finally { setSaving(false) }
  }

  const jobOptions = ['', ...jobs.map(j => j.id)]
  const jobLabel = (id: string) => {
    if (!id) return ''
    const j = jobs.find(x => x.id === id)
    return j ? `${j.id} – ${j.client}` : id
  }

  return (
    <div className="p-5">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
        <h2 className="text-[17px] font-semibold text-gray-900">Materials</h2>
        <div className="flex gap-2 flex-wrap">
          <button onClick={() => camRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-[13px] bg-white border border-black/20 rounded-lg hover:bg-[#f5f4f0]">
            <Camera size={14} /> Camera
          </button>
          <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleHeaderScan} />
          <button onClick={() => galRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-[13px] bg-white border border-black/20 rounded-lg hover:bg-[#f5f4f0]">
            <ScanLine size={14} /> Gallery
          </button>
          <input ref={galRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleHeaderScan} />
          <button onClick={openNew}
            className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white font-medium text-[13px] px-3 py-1.5 rounded-lg transition-colors">
            <Plus size={14} /> Add Material
          </button>
        </div>
      </div>

      <MaterialIntakePanel
        jobs={jobs} materials={materials} labour={labour}
        apiKey={bizSettings?.ai_api_key?.trim()}
        onSave={async (m) => { await upsert.mutateAsync(m) }} />

      {/* Filters */}
      <div className={`${SURFACE} px-3.5 py-3 mb-2.5`}>
        <div className="flex gap-2 flex-wrap items-center">
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="🔍 Search supplier, item, notes..."
            className="flex-[2] min-w-[180px] px-2.5 py-2 text-[13px] bg-white border border-black/20 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500" />
          <select value={jobFilter} onChange={e => setJobFilter(e.target.value)}
            className="flex-1 min-w-[150px] px-2.5 py-2 text-[13px] bg-white border border-black/20 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500">
            <option value="All">All jobs</option>
            {jobs.map(j => <option key={j.id} value={j.id}>{j.id} — {j.client}{j.address ? ` — ${j.address}` : ''}</option>)}
          </select>
          <select value={catFilter} onChange={e => setCatFilter(e.target.value)}
            className="flex-1 min-w-[140px] px-2.5 py-2 text-[13px] bg-white border border-black/20 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500">
            <option value="All">All categories</option>
            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <button onClick={() => setAsc(a => !a)} title="Toggle sort order"
            className="flex items-center gap-1 px-2.5 py-2 text-[13px] bg-white border border-black/20 rounded-lg hover:bg-[#f5f4f0] whitespace-nowrap">
            <ArrowUpDown size={13} /> {asc ? 'Oldest first' : 'Newest first'}
          </button>
          {(search || jobFilter !== 'All' || catFilter !== 'All') && (
            <button onClick={() => { setSearch(''); setJobFilter('All'); setCatFilter('All') }}
              className="flex items-center gap-1 px-2.5 py-2 text-[13px] bg-white border border-black/20 rounded-lg hover:bg-[#f5f4f0] text-[#c0392b]">
              <X size={13} /> Clear
            </button>
          )}
        </div>
      </div>

      <div className="text-[11px] text-[#666] mb-2 flex items-center gap-1">
        <Info size={12} /> Edit inline. Set billing type to include materials in a client invoice.
      </div>

      {/* V16 inline-editable table */}
      <div className="bg-white rounded-xl border border-black/[0.12] overflow-hidden">
        {isLoading ? (
          <div className="flex justify-center py-12"><Loader2 size={20} className="animate-spin text-blue-600" /></div>
        ) : (
          <div className="overflow-auto max-h-[70vh]">
            <table className="w-full border-collapse text-[12.5px]">
              <thead>
                <tr>
                  {['Date','Job','Supplier','Item','Ex GST','GST','Inc GST','Billing','Category','Notes',''].map((h, i) => (
                    <th key={i} className="text-left px-2.5 py-[7px] border-b border-black/[0.12] text-[#666] font-medium whitespace-nowrap bg-[#fafaf8] sticky top-0 z-[2]">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map(m => {
                  const items = lineItemsOf(m)
                  return (
                  <Fragment key={m.id}>
                  <tr className="border-b border-black/[0.06] hover:bg-[#fafaf8]">
                    <td className="px-2.5 py-[7px]">
                      <SyncedInput type="date" value={m.date ?? ''} className={II} style={{ width: 118 }}
                        onBlur={e => { if (e.target.value !== (m.date ?? '')) quickEdit(m, { date: e.target.value || null }) }} />
                    </td>
                    <td className="px-2.5 py-[7px]" style={{ minWidth: 150 }}>
                      <select value={m.job_id ?? ''} className={IS}
                        onChange={e => {
                          const j = jobs.find(x => x.id === e.target.value)
                          quickEdit(m, {
                            job_id: e.target.value || null,
                            client: j?.client ?? m.client,
                            ...(j ? { billing_type: jobBillingType(j) } : {}),
                          })
                        }}>
                        <option value="">Job…</option>
                        {jobs.map(j => <option key={j.id} value={j.id}>{j.id} — {j.client}</option>)}
                      </select>
                    </td>
                    <td className="px-2.5 py-[7px]">
                      <SyncedInput value={m.supplier ?? ''} className={II} style={{ width: 90 }}
                        onBlur={e => { if (e.target.value !== (m.supplier ?? '')) quickEdit(m, { supplier: e.target.value }) }} />
                    </td>
                    <td className="px-2.5 py-[7px]" style={{ maxWidth: 180 }}>
                      <SyncedInput value={m.mat_desc ?? ''} className={II}
                        onBlur={e => { if (e.target.value !== (m.mat_desc ?? '')) quickEdit(m, { mat_desc: e.target.value }) }} />
                      {items.length > 0 && (
                        <button onClick={() => setOpenRows(s => {
                          const n = new Set(s); n.has(m.id) ? n.delete(m.id) : n.add(m.id); return n
                        })}
                          className="flex items-center gap-1 text-[11px] text-[#2563eb] mt-1">
                          <ChevronDown size={10} className={openRows.has(m.id) ? 'rotate-180 transition-transform' : 'transition-transform'} />
                          {items.length} line item{items.length !== 1 ? 's' : ''}
                        </button>
                      )}
                    </td>
                    <td className="px-2.5 py-[7px]">
                      <SyncedInput type="number" step="0.01" value={(m.cost_ex_gst ?? 0).toFixed(2)} className={II} style={{ width: 76 }}
                        onBlur={e => {
                          const ex = parseFloat(e.target.value) || 0
                          if (ex === (m.cost_ex_gst ?? 0)) return
                          const gst = Math.round(ex * 10) / 100
                          quickEdit(m, { cost_ex_gst: ex, gst, total_inc_gst: ex + gst })
                        }} />
                    </td>
                    <td className="px-2.5 py-[7px] text-[#666]">{fmtCurrency(m.gst ?? 0)}</td>
                    <td className="px-2.5 py-[7px] font-medium">{fmtCurrency(m.total_inc_gst ?? 0)}</td>
                    <td className="px-2.5 py-[7px]">
                      <select value={m.billing_type ?? 'Fixed Quote'} className={`${IS} text-[11px]`}
                        onChange={e => quickEdit(m, { billing_type: e.target.value })}>
                        {/* From the one list, so a new billing type reaches
                            the inline select as well as the form. */}
                        {BILLING_TYPES.map(b => <option key={b} value={b}>{b}</option>)}
                      </select>
                    </td>
                    <td className="px-2.5 py-[7px]">
                      <select value={m.category ?? ''} className={`${IS} text-[11px]`}
                        onChange={e => quickEdit(m, { category: e.target.value })}>
                        <option value="">—</option>
                        {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </td>
                    <td className="px-2.5 py-[7px]">
                      <SyncedInput value={m.notes ?? ''} placeholder="Notes…" className={II} style={{ width: 90 }}
                        onBlur={e => { if (e.target.value !== (m.notes ?? '')) quickEdit(m, { notes: e.target.value }) }} />
                    </td>
                    <td className="px-2.5 py-[7px] whitespace-nowrap">
                      <button onClick={() => openEdit(m)} title="Edit"
                        className="ml-1 px-1.5 py-1 rounded-md bg-blue-600 text-white hover:bg-blue-700 align-middle"><Edit2 size={12} /></button>
                      <button onClick={() => { if (confirm('Delete this material?')) del.mutate(m.id) }} title="Delete"
                        className="ml-1 px-1.5 py-1 rounded-md bg-white border border-black/20 hover:bg-[#f5f4f0] align-middle text-[#c0392b]"><Trash2 size={12} /></button>
                    </td>
                  </tr>
                  {openRows.has(m.id) && items.length > 0 && (
                    <tr className="border-b border-black/[0.06] bg-[#fafaf8]">
                      <td colSpan={11} className="px-2.5 py-2">
                        <LineItemsTable items={items} />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                  )
                })}
                {filtered.length === 0 && (
                  <tr><td colSpan={11} className="text-center py-6 text-[#666]">No entries found.</td></tr>
                )}
              </tbody>
              {filtered.length > 0 && (
                <tfoot>
                  <tr className="bg-[#fafaf8] font-semibold">
                    <td colSpan={4} className="px-2.5 py-2 text-right">Total ({filtered.length} entries)</td>
                    <td className="px-2.5 py-2">{fmtCurrency(totals.ex)}</td>
                    <td className="px-2.5 py-2 text-[#666]">{fmtCurrency(totals.gst)}</td>
                    <td className="px-2.5 py-2">{fmtCurrency(totals.inc)}</td>
                    <td colSpan={4} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>

      {/* Modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} size="lg">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold text-gray-900">{form.id ? 'Edit material' : 'Add material'}</h2>
          <label className={`flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border transition-colors cursor-pointer
            ${scanning ? 'border-blue-500/50 bg-blue-600/10 text-blue-600' : 'border-gray-200 bg-gray-50 text-gray-500 hover:text-gray-900 hover:border-gray-600'}`}>
            <input ref={scanInputRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={handleScan} disabled={scanning} />
            {scanning ? <Loader2 size={12} className="animate-spin" /> : <Scan size={12} />}
            {scanning ? 'Scanning…' : 'Scan invoice'}
          </label>
        </div>
        {dupOf && (
          <div className={`flex gap-2 items-start rounded-lg px-3.5 py-2.5 mb-3.5 border ${
            dupOf.basis === 'invoice' && dupOf.sameSupplier ? 'bg-[#fef2f2] border-[#fca5a5]' : 'bg-[#fffbeb] border-[#fbbf24]'}`}>
            <AlertTriangle size={18} className={`shrink-0 mt-px ${dupOf.basis === 'invoice' && dupOf.sameSupplier ? 'text-[#dc2626]' : 'text-[#b45309]'}`} />
            <div>
              <strong className={`text-[13px] ${dupOf.basis === 'invoice' && dupOf.sameSupplier ? 'text-[#dc2626]' : 'text-[#b45309]'}`}>
                {dupOf.basis === 'amount' ? 'Possible re-entry — same amount and date'
                  : dupOf.sameSupplier ? 'Invoice already entered'
                  : 'Same invoice number, different supplier'}
              </strong>
              <div className={`text-xs mt-0.5 ${dupOf.basis === 'invoice' && dupOf.sameSupplier ? 'text-[#7f1d1d]' : 'text-[#78350f]'}`}>
                {dupOf.basis === 'amount'
                  ? <>No invoice number to compare, but {fmtCurrency(dupOf.row.cost_ex_gst)} ex GST
                      from {dupOf.row.supplier || 'this supplier'} is already logged on {fmtDate(dupOf.row.date)}
                      {dupOf.row.job_id ? ` against ${dupOf.row.job_id}` : ''}.</>
                  : <>Invoice <strong>{dupOf.row.receipt_no}</strong> was previously saved
                      ({[dupOf.row.supplier, fmtDate(dupOf.row.date)].filter(Boolean).join(' · ')}
                      {dupOf.row.total_inc_gst ? ` · ${fmtCurrency(dupOf.row.total_inc_gst)}` : ''}).
                      {dupOf.sameSupplier ? ' Check before saving again.' : ' Probably a coincidence, but worth a look.'}</>}
              </div>
              <button onClick={() => { const r = dupOf.row; setDupOf(null); openEdit(r) }}
                className={`text-xs underline mt-1 ${dupOf.basis === 'invoice' && dupOf.sameSupplier ? 'text-[#dc2626]' : 'text-[#b45309]'}`}>
                Open the existing entry instead
              </button>
            </div>
          </div>
        )}

        {/* Only while the form still holds the job the scan matched — once the
            user picks a different job the banner would be describing the old one. */}
        {matchedJobId && form.job_id === matchedJobId && (
          <div className="flex gap-2 items-center bg-[#f0fdf4] border border-[#86efac] rounded-lg px-3.5 py-2 mb-3.5 text-xs text-[#166534]">
            <MapPin size={14} className="shrink-0" />
            Auto-matched to <strong>{matchedJobId}</strong> — {jobs.find(j => j.id === matchedJobId)?.client} from the address on the invoice.
          </div>
        )}

        {form.line_items.length > 0 && (
          <div className="mb-3.5">
            <button onClick={() => setShowItems(v => !v)}
              className="w-full text-left text-xs font-semibold text-[#2563eb] px-3 py-2 bg-[#f5f4f0] rounded-lg">
              {form.line_items.length} line item{form.line_items.length !== 1 ? 's' : ''} — click to review
            </button>
            {showItems && <div className="mt-1.5"><LineItemsTable items={form.line_items} /></div>}
          </div>
        )}

        {scanError && (
          <div className="flex items-start gap-2 bg-red-900/20 border border-red-800/50 rounded-lg px-3 py-2 mb-3">
            <AlertCircle size={13} className="text-red-400 mt-0.5 shrink-0" />
            <p className="text-xs text-red-300">{scanError}</p>
          </div>
        )}
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Input label="Date" type="date" value={form.date} onChange={ef('date')} />
            <JobPicker jobs={jobs} value={form.job_id} className="flex-1"
              noneLabel="No job / overhead"
              onChange={(id, j) => setForm(p => ({
                ...p, job_id: id, client: j?.client ?? p.client,
                // The job decides how it is billed; still editable below.
                ...(j ? { billing_type: jobBillingType(j as any) } : {}),
              }))} />
          </div>
          <Input label="Description" value={form.mat_desc} onChange={ef('mat_desc')} placeholder="Dulux Weathershield 15L — Inv #12345" />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Supplier" value={form.supplier} onChange={ef('supplier')} placeholder="Inspirations Paint" />
            <Input label="Receipt / invoice no." value={form.receipt_no} onChange={ef('receipt_no')} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Select label="Category" value={form.category} onChange={ef('category')} options={CATEGORIES} />
            <Select label="Billing type" value={form.billing_type} onChange={ef('billing_type')} options={BILLING_TYPES} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            {/* Cash is not deductible and claims no GST credit — see src/lib/cashBooks.ts. */}
            <Select label="Paid by" value={form.paid_by || 'Bank'} onChange={ef('paid_by')} options={[...PAID_BY]} />
            <div className="flex items-end text-[11px] text-[#92400e] pb-2">
              {isCashPaid(form) && 'Cash — not deductible, no GST credit'}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Input label="Cost ex GST ($)" type="number" value={form.cost_ex_gst} onChange={ef('cost_ex_gst')} />
            <Input label="GST ($)" type="number" value={form.gst} onChange={ef('gst')} />
            <Input label="Total inc GST ($)" type="number" value={form.total_inc_gst} onChange={ef('total_inc_gst')} />
          </div>
          <TextArea label="Notes" value={form.notes} onChange={ef('notes')} />
        </div>
        <div className="flex justify-between mt-5 pt-4 border-t border-gray-200">
          <div>
            {form.id && (
              <button onClick={() => { if (confirm('Delete?')) { del.mutate(form.id); setModalOpen(false) } }}
                className="flex items-center gap-1.5 text-sm text-red-400 hover:text-red-300">
                <Trash2 size={14} /> Delete
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button onClick={() => setModalOpen(false)} className="text-sm px-4 py-2 rounded-lg bg-gray-50 text-gray-500 hover:text-gray-900">Cancel</button>
            <button onClick={save} disabled={saving} className="flex items-center gap-1.5 text-sm px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-gray-900 font-semibold disabled:opacity-50">
              {saving && <Loader2 size={13} className="animate-spin" />} Save
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
