---
name: plex-livetv-artwork
description: Triage and fix black/blank Live TV tiles, missing EPG artwork, channel logos, or programme posters in the Ezarr Plex + ErsatzTV stack. Use this whenever Plex Live TV tiles show blank dark rectangles, posters/logos go missing, the Plex log shows "Refusing to connect ... not a permitted destination", the ErsatzTV guide looks wrong, ETV API calls return 401, or artwork needs to be added to library shows. Also use when checking Tailscale Funnel health, reloading the Plex guide (reloadGuide), or adding shows to Sonarr for artwork/metadata.
---

# Plex Live TV artwork (Ezarr stack)

Two failure modes produce identical-looking black Live TV tiles in Plex,
but they live on opposite sides of the stack. Diagnose first, then fix —
the fixes are completely different. Everything below was proven live on
this stack on 2026-12-09; full design history is in
`docs/adr/ADR-007-workaround-plex-ssrf-guard-via-funnel.md` (funnel
workaround, residual-issue analysis, remediation) and
`docs/adr/ADR-002-route-ersatztv-through-tailscale.md` (stream routing).

## Architecture facts you need

- Plex Media Server runs **natively on this Mac** (data dir:
  `~/Library/Application Support/Plex Media Server`, token in
  `Preferences.json` as `PlexOnlineToken`). ErsatzTV runs in Docker
  (config: `/config/ersatztv-config`, DB: `ersatztv.sqlite3`, readable
  with `sqlite3 "file:...?mode=ro"`).
- Since PMS 1.43.5.11079 an SSRF guard refuses to proxy any
  "caller-supplied URL" resolving to private/loopback/CGNAT space. So
  **streams** ride the tailnet (`http://ersatztv:8409`, ADR-002) while
  **guide + artwork** ride the public Tailscale Funnel
  (`https://ersatztv.tail27222.ts.net`, ADR-007).
- The funnel FQDN is pinned to the funnel ingress IPs in `/etc/hosts`
  (MagicDNS would resolve it to the CGNAT address, which the guard
  refuses). If Tailscale rotates those IPs, artwork AND guide break.
- ETV's XMLTV icon URLs are **stamped with the host the guide is
  requested through** — because Plex's guide source is the funnel URL,
  icons come out funnel-hosted with no extra configuration.
- Sonarr (localhost:8989, API key in `/config/sonarr-config/config.xml`)
  has the **Kodi/XBMC metadata writer enabled**: adding/refreshing a
  series writes `tvshow.nfo`, `poster.jpg`, `banner.jpg`, `fanart.jpg`
  into the series folder. This is where all working shows got their
  artwork. ETV ingests only local artwork — a show without
  `poster.jpg`/`tvshow.nfo` on disk has nothing to stamp into the XMLTV.
- ETV API auth (26.8.0+): header **`X-Etv-Api-Key`**, value in
  `/config/ersatztv-config/api-secrets.json`. Other spellings
  (`X-Api-Key`, `Authorization: Bearer`, ...) all return 401.
- Artwork URLs are **baked into playout items at build time** — a fresh
  scan alone does not change the XMLTV; the channel's playout must be
  rebuilt.
- Plex caches airings: after any ETV guide/artwork change, force
  `reloadGuide` on DVR 45 or the grid won't repaint.

## Triage: which failure mode is it?

**Step 1 — grep the PMS log for guard refusals:**

```
grep -c "not a permitted destination" \
  "$HOME/Library/Logs/Plex Media Server/Plex Media Server.log"
```

Any hits → **Path A** (funnel/guard problem). Zero hits → **Step 2**.

**Step 2 — fetch the live guide and count icons:**

```
curl -sS https://ersatztv.tail27222.ts.net/iptv/xmltv.xml -o /tmp/xmltv.xml
```

Then, per programme block: has `<icon>`?

- Programmes **without** any `<icon>` element → **Path B** (ETV has no
  artwork for that show; Plex renders an empty dark rectangle, no error
  anywhere — nothing was fetched).
- Programmes **with** an `<icon>` but tiles still black → back to
  Path A (guard/pin drift), or the client hasn't repainted.

Quick DB check for Path B — poster rows per show (ArtworkKind=0 is
poster):

```
sqlite3 -header -column "file:/config/ersatztv-config/ersatztv.sqlite3?mode=ro" \
  "SELECT sm.Title,
          (SELECT COUNT(*) FROM Artwork a
            WHERE a.ShowMetadataId=sm.Id AND a.ArtworkKind=0) AS poster_rows
   FROM ShowMetadata sm ORDER BY sm.Title;"
```

Zero poster rows + a bare folder under `/data/media/tv/<Show>/`
(no `poster.jpg`/`tvshow.nfo`) confirms the source gap.

## Path A — guard refusal / funnel drift

1. Funnel up? `curl -o /dev/null -w '%{http_code}' https://ersatztv.tail27222.ts.net/iptv/xmltv.xml` → expect 200.
2. Pin drift? Compare
   `dig +short @1.1.1.1 ersatztv.tail27222.ts.net` against the two
   `/etc/hosts` lines. If they differ, update the two lines to the new
   ingress IPs (then `POST /livetv/dvrs/45/reloadGuide`).
3. Everything healthy but artwork still refused → reread ADR-007; the
   guard's shape may have changed in a new PMS release.

## Path B — missing artwork: the Sonarr route

The clean fix is to let Sonarr manage the show (it writes the artwork
files itself). Manual poster drops also work but don't self-maintain.

1. Look the show up in Sonarr's provider:
   `GET /api/v3/series/lookup?term=<title>` (header `X-Api-Key`). If
   TVDB has it, you get the tvdbId.
2. Add with monitoring OFF so nothing is grabbed or moved (mirror
   BeddyByes: qualityProfileId 3, languageProfileId 1, seasonFolder
   true, rootFolderPath `/data/media/tv`, path exactly the existing
   folder, addOptions `{"monitor":"none","searchForMissingEpisodes":false}`).
   The Kodi metadata writer fills the folder with artwork + NFO
   immediately.
3. Scan ETV (no container restart needed):
   `POST http://localhost:8409/api/libraries/2/scan` with
   `X-Etv-Api-Key`. Library 2 = Shows (`/data/media/tv` +
   `/data/media/anime`); 19 = Kids Bedtime; 20 = Kids Fillers. The
   `LibraryPath.LastScan` column updates in UTC (+11 for AEDT).
4. Rebuild the playout of every channel that airs the show (icons are
   stamped at build time):
   `POST http://localhost:8409/api/channels/<channelNumber>/playout/reset`
   — note it takes the **channel number** (Kids = 10), not a playout id.
   Find channels per title by parsing `channel="..."` in the XMLTV.
5. Reload the guide in Plex:
   `POST "http://localhost:32400/livetv/dvrs/45/reloadGuide?X-Plex-Token=<token>"`.
6. Verify (see below).

## Verification

- Guide: fetch the funnel XMLTV — icons should now appear on the
  previously-bare programmes, and **every** icon URL should be
  `https://ersatztv.tail27222.ts.net/...`.
- Serving: `curl -o /dev/null -w '%{http_code} %{content_type}'` one of
  the new poster URLs through the funnel → `200 image/jpeg`.
- End-to-end through Plex's SSRF-guarded proxy (the actual original bug):
  `GET http://localhost:32400/photo/:/transcode?X-Plex-Token=<token>&width=280&height=420&minSize=1&url=<url-encoded poster URL>`
  → expect `HTTP 200 image/jpeg`.
- PMS log after reloadGuide: `EPG[xmltv]` lines with `0 HTTP errors`.

## Dead ends already ruled out (don't repeat these)

Each of these was tried on 2026-12-09 and cost time; the working
alternative is on the right.

- `X-Api-Key`, `Authorization: Bearer`, `X-ApiKey`, `Api-Key`,
  `X-ETV-Key`, `?api_key=` → all **401** on the ETV API. Only
  **`X-Etv-Api-Key`** (value in `api-secrets.json`) authenticates.
- `POST /api/playouts/{id}/restart` → **404**; there is no playouts
  controller in the API. The working route lives on the channel:
  `POST /api/channels/{number}/playout/reset`.
- `/api/epg` → **404**. The guide is served at `/iptv/xmltv.xml`
  (funnel or `http://localhost:8409`).
- Hand-fetching posters (TVmaze etc.) → TVmaze only had 6 of the 8
  shows (no City Island, no Flower and Flour). Sonarr's provider
  (Skyhook/TVDB) had **all 8** and writes `poster.jpg` + NFOs itself —
  always prefer the Sonarr route.
- `~/Library/Application Support/Plex Media Server/Preferences.xml` →
  doesn't exist on this PMS; the token is in **`Preferences.json`**
  (`PlexOnlineToken`).
- `http://ersatztv:8409` from a shell **on the Mac** → connection
  timeout (the host itself isn't on the tailnet route). Use
  `http://localhost:8409` (published port) or the funnel URL.
- Waiting for ETV's 6-hour scanner tick works but is slow — POST the
  scan instead. And remember a scan alone doesn't repaint anything:
  without the playout reset + `reloadGuide`, the grid stays stale.
- `ETV_STREAMING_PORT=5004` does **not** fix tune failures: it restores
  a 5004 listener, but ETV has no `/auto` route anywhere (streaming
  port serves `/iptv` paths only). The nginx shim is the fix (ADR-008).

## Tune failures ("Could not tune channel. Please check your tuner or antenna")

Plex treats ETV as an **HDTC-2US** (transcoding HDHomeRun) and tunes
`http://ersatztv:5004/auto/vN?transcode=<profile>`. That URL is served
by the **`ersatztv-hdhr` nginx shim** (see ADR-008) mapping to ETV's
direct `/iptv/hdhr/channel/N.ts`. When tuning breaks, check in order:

1. Shim alive? `docker ps | grep ersatztv-hdhr`; then
   `curl http://100.124.254.102:5004/auto/v10?transcode=heavy` must
   return HTTP 200 `video/mp2t` and keep streaming.
2. Bare hostname resolves to the tailnet?
   `dscacheutil -q host -a name ersatztv` must show `100.124.254.102`.
   If it shows `43.245.48.x` (funnel ingress), the ADR-007 FQDN pin has
   captured the bare name via the MagicDNS search domain — restore the
   `100.124.254.102 ersatztv` line in `/etc/hosts`.
3. Still failing after a hosts fix → **restart PMS**. A long-running
   PMS keeps the old name resolution across `/etc/hosts` edits: the
   symptom is a tune timing out (~25 s, "Error opening input files:
   Operation timed out") while `nginx`'s access log shows **no tune
   request at all** and fresh `curl`/`ffmpeg` processes work. The
   AppleScript `quit` (not `pkill` — PMS traps SIGTERM) then start
   again flushes it.
4. Before touching anything, check whether the tune even reached the
   shim: `docker logs ersatztv-hdhr --since 10m`. No `GET /auto/v…`
   line = the request never left PMS (resolution problem); a line with
   0 bytes = the upstream (ETV) stalled, often because the scheduled
   item's media is missing.

Don't be fooled by `curl http://ersatztv:8409/auto/v10` returning HTTP
200 with ~40 KB: that is the SPA fallback serving an HTML page, not a
stream. Only `video/mp2t` counts.

## Dead air on non-Kids channels (stale playout holes)

Only the Kids channel has designed airing windows (ADR-005: weekday
school gap, weekend all-day). Every other channel is a single 24/7
shuffle item over a smart collection and should air continuously — but
ETV's playout builder is **append-only**: interior holes created by old
builds (empty/smaller pools, past collection edits) never heal, and
channels drift to 45–91% daily coverage with multi-hour dead-air gaps.

- Diagnose: measure per-day 06:00–23:59 coverage per channel from the
  funnel XMLTV (sum programme overlap per channel per day). Sanity-check
  the method against Kids: it must show ~48% school days and ~95%
  weekends — if it does, movie channels under 100% have holes.
- Pool size does NOT limit continuity: Romance ran 100% for five days
  on a 2-movie pool; Movies hit 100% on 5. ETV loops small pools
  happily. Holes are always stale-build artifacts.
- Fix: reset each holey channel's playout —
  `POST http://localhost:8409/api/channels/{n}/playout/reset`
  (channel numbers: 1 Movies, 2 Animation, 3 Mature,
  6 Aventura, 7 Horror, 8 Espanol — Romance (5) was removed
  2026-12-09), then
  `POST /livetv/dvrs/45/reloadGuide`. Proven 2026-12-09: Movies went
  55% → 100% in one rebuild; all seven channels verified 100% for the
  full 7-day horizon afterwards.
- Note the whole Movies library is tiny (24 titles; Horror's
  collection resolves 6 — its query's `genre:mistery` is a typo matching
  zero). Continuity is fixed by resets; variety is fixed by adding
  movies.

## Removing a channel (no API route — SQL surgery)

The ETV API has no channel-delete; the UI's delete is server-side
Blazor. House pattern (proven removing Romance, ch 5, 2026-12-09):

1. **`sqlite3` CLI sessions have `foreign_keys` OFF by default** —
   parent deletes silently orphan children. Delete children explicitly
   (find them via `ChannelId`/`ProgramScheduleId`/`PlayoutId` columns):
   `PlayoutItem`, `PlayoutGap`, `PlayoutAnchor`,
   `PlayoutProgramScheduleAnchor`, the item's type row
   (`ProgramScheduleOneItem`/`…FloodItem`/… keyed by item id),
   `ProgramScheduleItem`, `ProgramSchedule`, `Playout`, `Artwork`
   (channel logo), then `Channel`.
2. Backup first:
   `sqlite3 "file:…ersatztv.sqlite3?mode=ro" ".backup '…backup-before-<what>-<TS>'"`
   (includes WAL; a plain file copy does not).
3. ETV's in-memory channel cache outlives the rows — **restart the
   container** after the deletes or the XMLTV still lists the dead
   channel (observed: stale ref + 22 s guide responses until restart;
   3 s after).
4. `POST /livetv/dvrs/45/reloadGuide`, then verify
   `…/lineups/dvr/channels` drops the channel.

## Gotchas (learned the hard way)

- **ETV does not exclude flagged-missing media from playouts.** A file
  deleted from disk gets `MediaItem.State=1` on scan, but smart
  collections and the playout builder keep scheduling it — it stalls
  the channel when it airs (tuned clients see the stream die at that
  boundary). Rebuilding a playout does **not** drop missing items
  (verified 2026-12-10: reset re-scheduled them). Fix: delete the
  `MediaItem` rows (FK cascades clean `PlayoutItem`/`MediaVersion`/
  `MediaFile`) with `PRAGMA foreign_keys=ON`, then rescan the
  libraries. Keep the channel DB backup before doing it.
- **After any `/etc/hosts` edit, restart PMS** — see the tune-failure
  section; a long-running PMS keeps the pre-edit resolution and tunes
  time out while the shim log stays empty.

- **Skeleton guide rows after guide reloads**: server-side data is fine —
  verify with the EPG provider directly (section 1 = Movies, query with
  `type=1`; section 2 = Shows, query with `type=4`; anything else 404s
  because those are the only two sections):
  `curl "http://localhost:32400/tv.plex.providers.epg.xmltv:45/sections/1/all?type=1&beginsAt>=now&X-Plex-Token=<t>"`.
  A stale web client queries dead section ids (PMS log shows 404s on
  `/tv.plex.providers.epg.xmltv:45/sections/N/all`) and paints grey
  skeleton bars — a page refresh repaints the rows.
- **Kids "Unknown Airing" on weekday afternoons is by design**: the
  channel is off-air 08:30–16:00 Mon–Fri (ADR-005); titles resume at
  16:00.
- **Horror Movies (7) used to show blank mid-day** — that was a stale
  playout hole, not a data problem; fixed by the same reset (see "Dead
  air on non-Kids channels"). Blank now would mean a new stale hole.

- Adding to Sonarr **retitles** the show to its TVDB-canonical form
  (e.g. "City Island" → "City Island (2022)"). The kids smart
  collections are **title-based** (`title:"city island"` in smart
  collection 11) — verify the show still schedules programmes after the
  playout reset, or the pool has silently lost it.
- A playout reset re-shuffles the variety pool: per-show airing counts
  drift (Supertato 45→56 in the 2026-12-09 rebuild). Normal; the
  ADR-005/006 mix rules still govern.
- A plain ETV or Plex restart re-downloads the XMLTV but does **not**
  rebuild cached airings — `reloadGuide` does.
- ETV's scanner interval is 6h (`scanner.library_refresh_interval`); if
  you add files and wait instead of POSTing the scan, check
  `LibraryPath.LastScan` (UTC) to see whether a pass has actually run.
- Known permanent gaps: the five Indigenous lullaby clips in the Kids
  Bedtime library (`/data/media/kids-bedtime`, smart collection 15)
  have no artwork source anywhere; their tiles stay blank by design.
