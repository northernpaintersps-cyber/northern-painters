-- Video and plans in the site visit bucket.
--
-- Run once in Supabase → SQL Editor. Safe to run again.
--
-- The np-photos bucket was set up for stills only: 5 MB a file and three
-- image mime types. A walk-through video is neither, and neither is a plan
-- PDF, so without this both are refused by the bucket with "mime type not
-- supported" — the app looks broken and the file never arrives.
--
-- Nothing about access changes. The bucket stays PRIVATE and the four
-- policies in np-photos-bucket.sql still key off the owner's id in the first
-- path segment, so a video is readable only by the account that recorded it,
-- through a short-lived signed URL. These are recordings made inside clients'
-- homes; that part is not negotiable.
--
-- 50 MB a file matches MAX_VIDEO_BYTES in src/lib/siteMedia.ts, which refuses
-- an oversized video in the browser so you find out before the upload rather
-- than after it. Raise both together or not at all: raising only the bucket
-- leaves the app refusing files the bucket would take, and raising only the
-- app leaves the bucket refusing files the app has already spent the upload on.

update storage.buckets
   set file_size_limit    = 52428800,          -- 50 MB
       allowed_mime_types = array[
         'image/jpeg', 'image/png', 'image/webp',
         'video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp',
         'video/x-matroska', 'video/x-msvideo',
         'application/pdf'
       ]
 where id = 'np-photos';

-- ── Check it worked ──────────────────────────────────────────
-- Expect one row: public = false, 52428800, and the video and PDF types listed.
select id, public, file_size_limit, allowed_mime_types
from storage.buckets where id = 'np-photos';
