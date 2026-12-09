-- Repairing the stored GST on cash jobs' invoices
-- ================================================
--
-- WHY
--
-- `np_invoices` stores three figures: agreed_ex_gst, gst and total_inc_gst.
-- They are written when the invoice is raised. The app now writes them
-- through one function (`amountFields` in src/lib/derive.ts) that returns
-- gst = 0 and total = ex on a cash job, so NEW invoices are right.
--
-- Rows written before that, and rows restored from an older backup, had
-- gst = ex x 0.1 and total = ex x 1.1 stored on them regardless. On a cash
-- job that is tax on money that never carried any, and because it is the
-- STORED figure, roughly sixty read sites in the app believe it: the invoice
-- list, the client totals, the BAS, the P&L, the reminder text and the
-- receipt.
--
-- The code can no longer create such a row. Only the database still holds
-- them, and only you can change that — these queries are yours to run,
-- because my tools cannot read or write your rows.
--
-- HOW TO USE THIS FILE
--
-- Run step 1. Read what comes back. Run step 2 only if step 1 looks right,
-- and run step 3 afterwards to confirm nothing is left.
--
-- Supabase -> SQL Editor. Nothing here is undoable by itself, so step 0
-- takes a copy first.


-- ── Step 0. A copy you can go back to ───────────────────────────────────────
-- Snapshots every row step 2 could touch, before it touches any. Keep this
-- table until you are satisfied; the restore is at the bottom of the file.

create table if not exists np_invoices_gst_backup as
select i.*, now() as backed_up_at
from np_invoices i
join np_jobs j on j.id = i.job_id and j.user_id = i.user_id
where i.user_id = '805ea4f7-37b9-4031-8096-24f63ad98346'
  and lower(trim(coalesce(j.on_books, ''))) = 'cash';

alter table np_invoices_gst_backup enable row level security;

-- `create table as` makes a plain table with RLS DISABLED, and in Supabase
-- that means every row in it is reachable through the API by any
-- authenticated request. So the snapshot is locked down in the same breath
-- that creates it: a copy of your invoices is exactly as sensitive as the
-- invoices. No policy is added, so nothing reaches it through the API at all
-- -- the SQL Editor bypasses RLS, which is where you are reading it from.
--
-- `if not exists` means a SECOND run keeps the first snapshot and adds
-- nothing. That is deliberate, since the oldest copy is the one taken before
-- any repair, but it also means you must drop the table before snapshotting
-- a different set of rows, or you will be looking at the earlier ones.

-- How many rows were snapshotted. If this is 0 there is nothing in this file
-- for you to run.
select count(*) as rows_snapshotted from np_invoices_gst_backup;


-- ── Step 1. What is actually wrong (read-only) ──────────────────────────────
-- Every invoice on a cash job whose stored figures carry GST.
--
-- Read the `received` and `verdict` columns before going further. Where a
-- client has already PAID the GST-inclusive figure, the money that arrived is
-- a fact and step 2 does not touch it — but after the repair that invoice
-- will read as overpaid, which is the truth and may need a credit or a
-- refund. That is a decision, not a data fix, so those rows are flagged
-- rather than quietly adjusted.

select
  i.id                                        as invoice,
  i.job_id,
  j.on_books,
  i.client,
  i.date,
  i.agreed_ex_gst                             as ex_stored,
  i.gst                                       as gst_stored,
  i.total_inc_gst                             as total_stored,
  i.agreed_ex_gst                             as total_should_be,
  round((i.total_inc_gst - i.agreed_ex_gst)::numeric, 2) as overstated_by,
  i.received,
  i.extra ->> 'off_books'                     as off_books_flag,
  case
    when coalesce(i.received, 0) > i.agreed_ex_gst
      then 'CHECK — received more than the ex-GST figure; repairing leaves it overpaid'
    when coalesce(i.received, 0) > 0
      then 'part paid — received is left alone'
    else 'safe to repair'
  end                                         as verdict
from np_invoices i
join np_jobs j on j.id = i.job_id and j.user_id = i.user_id
where i.user_id = '805ea4f7-37b9-4031-8096-24f63ad98346'
  and lower(trim(coalesce(j.on_books, ''))) = 'cash'
  -- Only rows that actually carry tax. A cash invoice already stored
  -- correctly (total = ex, gst = 0) is left out, so an empty result means
  -- there is nothing to fix.
  and (
    coalesce(i.gst, 0) <> 0
    or round(i.total_inc_gst::numeric, 2) <> round(i.agreed_ex_gst::numeric, 2)
  )
order by i.date nulls last, i.id;


-- How much tax was claimed on cash income, in one figure, by financial year.
-- Australian FY runs 1 July to 30 June, so July onwards belongs to the next
-- year's FY.

select
  case when extract(month from i.date) >= 7
       then extract(year from i.date) + 1
       else extract(year from i.date)
  end                                               as fy_ending,
  count(*)                                          as invoices,
  round(sum(i.total_inc_gst - i.agreed_ex_gst)::numeric, 2) as gst_overstated
from np_invoices i
join np_jobs j on j.id = i.job_id and j.user_id = i.user_id
where i.user_id = '805ea4f7-37b9-4031-8096-24f63ad98346'
  and lower(trim(coalesce(j.on_books, ''))) = 'cash'
  and (
    coalesce(i.gst, 0) <> 0
    or round(i.total_inc_gst::numeric, 2) <> round(i.agreed_ex_gst::numeric, 2)
  )
group by 1
order by 1;


-- ── Step 2. The repair ──────────────────────────────────────────────────────
-- Sets the stored trio to what a cash job's invoice actually comes to:
-- the agreed ex-GST figure, no tax, total equal to it.
--
-- `agreed_ex_gst` is treated as the figure that was agreed, and is NOT
-- recalculated — it is the one of the three that was always right.
-- `received` is NOT touched: what arrived in the bank is a fact.
--
-- THAT ASSUMPTION IS THE WHOLE DECISION. Where a client paid the
-- GST-inclusive figure, it decides who is out of pocket:
--
--   · if the ex-GST figure is what was quoted, the client overpaid and is
--     owed the difference, and this update is right;
--   · if the GST-INCLUSIVE figure is what was quoted and someone typed the
--     ex field and let the app gross it up, then nothing is owed and it is
--     `agreed_ex_gst` that needs correcting instead — this update would
--     silently write off money that was properly earned.
--
-- The rows cannot tell you which. Run step 1 and ask that question of each
-- row it returns BEFORE running this, and prefer a targeted update naming
-- the invoice over this sweep whenever only a few rows are affected.
--
-- RUN HISTORY
--
-- 2026-12-09, 9 invoices on cash jobs, 1 carrying GST:
--   NP-9435_1_Painting_services_56_leycester_st — Jenny Dew, 12 Oct 2026,
--   stored 535 ex + 53.50 GST = 588.50, received 588.50.
--   Quoted $535 cash (confirmed), so the client overpaid by $53.50 and is
--   owed it. Repaired with the targeted statement below rather than this
--   sweep. The $53.50 was never on a BAS: the invoice carries
--   extra.off_books = true, which bas.ts excludes before summing GST.
--
--   Still open: the $53.50 back to Jenny Dew, as a refund or a credit.
--   Nothing here does that — it is a payment, not a data fix.
--
-- update np_invoices
-- set gst = 0, total_inc_gst = 535
-- where id = 'NP-9435_1_Painting_services_56_leycester_st'
--   and user_id = '805ea4f7-37b9-4031-8096-24f63ad98346';

update np_invoices i
set gst = 0,
    total_inc_gst = i.agreed_ex_gst
from np_jobs j
where j.id = i.job_id
  and j.user_id = i.user_id
  and i.user_id = '805ea4f7-37b9-4031-8096-24f63ad98346'
  and lower(trim(coalesce(j.on_books, ''))) = 'cash'
  and (
    coalesce(i.gst, 0) <> 0
    or round(i.total_inc_gst::numeric, 2) <> round(i.agreed_ex_gst::numeric, 2)
  );


-- ── Step 3. Confirm ─────────────────────────────────────────────────────────
-- Expect zero rows. Anything returned here was not repaired and is worth
-- looking at by hand.

select i.id, i.client, i.agreed_ex_gst, i.gst, i.total_inc_gst, i.received
from np_invoices i
join np_jobs j on j.id = i.job_id and j.user_id = i.user_id
where i.user_id = '805ea4f7-37b9-4031-8096-24f63ad98346'
  and lower(trim(coalesce(j.on_books, ''))) = 'cash'
  and (
    coalesce(i.gst, 0) <> 0
    or round(i.total_inc_gst::numeric, 2) <> round(i.agreed_ex_gst::numeric, 2)
  );


-- Invoices now reading as overpaid, if any. Not an error — the client paid a
-- GST-inclusive figure that should never have gone out. Each needs a decision
-- (credit, refund, or leave it and note why), which is why nothing above
-- makes it for you.

select i.id, i.client, i.agreed_ex_gst as total_now, i.received,
       round((i.received - i.agreed_ex_gst)::numeric, 2) as overpaid_by
from np_invoices i
join np_jobs j on j.id = i.job_id and j.user_id = i.user_id
where i.user_id = '805ea4f7-37b9-4031-8096-24f63ad98346'
  and lower(trim(coalesce(j.on_books, ''))) = 'cash'
  and coalesce(i.received, 0) > i.agreed_ex_gst
order by 4 desc;


-- ── If you want it back ─────────────────────────────────────────────────────
-- Restores every snapshotted row exactly as it was.
--
-- update np_invoices i
-- set agreed_ex_gst = b.agreed_ex_gst, gst = b.gst, total_inc_gst = b.total_inc_gst
-- from np_invoices_gst_backup b
-- where b.id = i.id and b.user_id = i.user_id;
--
-- And once you are satisfied:
--
-- drop table np_invoices_gst_backup;


-- ── The other direction ─────────────────────────────────────────────────────
-- An invoice can also be off the books by its OWN flag while its job is not
-- marked Cash (extra->>'off_books' = 'true'). The app treats that as GST-free
-- too, via gstFreeInvoice. This lists any such row whose stored figures still
-- carry tax; the same step-2 update with the `on_books` test swapped for the
-- flag test will repair them, but check the list first — a flagged invoice on
-- an on-books job is unusual enough to be worth understanding before changing.

select i.id, i.job_id, j.on_books, i.client, i.agreed_ex_gst, i.gst,
       i.total_inc_gst, i.received
from np_invoices i
left join np_jobs j on j.id = i.job_id and j.user_id = i.user_id
where i.user_id = '805ea4f7-37b9-4031-8096-24f63ad98346'
  and i.extra ->> 'off_books' = 'true'
  and lower(trim(coalesce(j.on_books, ''))) <> 'cash'
  and (
    coalesce(i.gst, 0) <> 0
    or round(i.total_inc_gst::numeric, 2) <> round(i.agreed_ex_gst::numeric, 2)
  )
order by i.date nulls last, i.id;
