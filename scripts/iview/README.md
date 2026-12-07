# ABC iview downloader

Downloads free-to-air ABC Kids content from https://iview.abc.net.au into
this stack's media library. yt-dlp (homebrew) handles the actual stream
downloads (plain tokenized HLS, no DRM) but its *series* extractor is broken
against the current iview site, so these scripts enumerate episodes from the
site's embedded Next.js data instead.

## Usage

```bash
# 1. edit the show lists at the top of build_manifest.py, then:
python3 scripts/iview/build_manifest.py     # enumerates + validates, writes manifest.json

# 2. edit the target lists at the top of download.py (full shows vs specific
#    episode ids, TV library vs kids-bedtime), then:
python3 scripts/iview/download.py           # builds queue.json, downloads 2 at a time
```

Notes:

- Episode numbers come from iview publication order within a series (the
  programs API carries no episode numbers for kids content); iview series
  numbers become Plex seasons, with a lone "series 0" remapped to Season 01.
- **Season boundaries are only as good as iview's metadata.** When a show
  arrives as an undifferentiated "series 0" pool with multiple house-code
  prefixes (e.g. The Adventures of Paddington: ZW3729A / ZW2511A / ZW2512A),
  each prefix is a distinct production batch — split them, then **verify the
  prefix→season mapping against an official episode list before committing
  labels** (Paddington's iview batches turned out to be production S3/S2/S4
  respectively, verified against Paramount+/TVmaze). Never trust iview
  publication dates for season order — they are re-upload dates.
- **Freeze the numbering**: `paddington_map.json` pins every downloaded id
  to its final season/episode so future runs (iview expires and re-uploads
  content) can never renumber existing files. Extend this pattern to any
  show whose iview series pool is ambiguous.
- "MP"-prefixed ids on show pages are promo tiles, not episodes — the
  manifest builder purges them.
- iview expires episodes (weeks–years); re-run to pick up newly published
  ones, existing files are skipped.
- Downloads land in `/data/media/tv/<Show>/Season XX/` (Plex "TV Shows") or
  `/data/media/kids-bedtime/` (flat other-video library). Plex needs a
  section scan; ErsatzTV ingests on its 6-hour library scan, or force one by
  backdating `LibraryPath.LastScan` and restarting the container (see
  docs/kids-channel-schedule.md, "Migration SQL (v3)").
- Be gentle: this hits ABC infrastructure; keep the built-in pacing
  (2 concurrent downloads, `--sleep-requests`).
