# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Deploy-time verification of the `/etc/hosts` ErsatzTV pins (ADR-007 funnel
  ingress, ADR-008 bare-name tailnet pin): `src/lib/host-pins.ts` warns —
  never fails — when the pins are missing or stale (Tailscale rotated the
  funnel ingress). The sudo script `scripts/add-estebarr-hosts.sh` remains the
  repair tool; set `CHECK_HOSTS_PINS=false` to skip (CI does).

### Fixed

- Seerr now runs as the `PUID_SEERR` user via Docker's native `user` setting.
  Seerr's image is rootless by design and ignores `PUID`/`PGID` environment
  variables, running as uid 1000 (`node`) instead — on native Linux a fresh
  engine crash-loops it with `EACCES` on `mkdir /app/config/logs` unless the
  config directory's ownership matches the runtime user (CI caught this when
  upstream's `latest` turned strict). Docker Desktop maps bind-mount
  ownership loosely, so the real deployment was never affected; the fix also
  pins the runtime user against future image changes.

### Changed

- Renamed the project from Ezarr to Estebarr: package identity, Alchemy stack
  name (state directory migrated from `.alchemy/state/ezarr`), the
  `/etc/hosts` pin script (`scripts/add-estebarr-hosts.sh`, was
  `add-ezarr-hosts.sh`), and the healthy-gate container labels. All
  containers were recreated once to move their `alchemy::stack` ownership
  labels to the new stack name (a rename without it leaves every future
  container change failing with `OwnedBySomeoneElse`); no data moved — all
  state lives in bind mounts and the adopted volumes. The bridge networks
  were renamed physically too (`ezarr_default` → `estebarr_default`,
  `ezarr_tracearr-network` → `estebarr_tracearr-network`; alchemy reconnects
  every managed container) and the tracearr containers follow the project
  name (`estebarr-tracearr{,-db,-redis}`). The `ezarr_tracearr_*` volumes
  cannot be renamed without moving data, so they keep the old name on
  purpose.
- **BREAKING**: Replaced Docker Compose with [Alchemy](https://alchemy.run) as
  the deployment tool (see
  `docs/adr/ADR-009-adopt-alchemy-as-deployment-tool.md`).
  - The stack is now a TypeScript program: `alchemy.run.ts` +
    `src/config.ts` + `src/stacks/{vpn-torrent,arr,media-tools,transcoding,monitoring}.ts`,
    mirroring the old Compose layout one-to-one.
  - Deploy with `pnpm alchemy deploy`; preview with `pnpm alchemy plan`.
    Image updates are opt-in: `PULL_IMAGES=true pnpm alchemy deploy` (plain
    deploys reuse the engine's current image versions).
  - Container names, DNS aliases, networks, bind mounts and the three
    tracearr volumes (`ezarr_tracearr_*`, adopted + retained) are unchanged —
    no data moves, and `docker exec`/`logs`/`restart` habits keep working.
  - Stacks and the optional Readarr pair are toggled with `ENABLE_*` flags in
    `.env` instead of YAML comments.
  - The watchdog's previously hardcoded `GLUETUN_API_KEY` and qBittorrent
    credentials moved from the Compose file into `.env` (same values).
  - `setup.sh` remains for Linux hosts; the CI workflow now typechecks and
    smoke-deploys the Alchemy stack on the ephemeral runner.
- **BREAKING**: Migrated from Overseerr to Seerr (unified media request management)
  - Updated Docker image from `sctx/overseerr:latest` to `ghcr.io/seerr-team/seerr:latest`
  - Container name changed from `overseerr` to `seerr`
  - Config directory moved from `/config/overseerr-config` to `/config/seerr-config`
  - Environment variable renamed from `PUID_OVERSEERR` to `PUID_SEERR`
  - Added `init: true` to Docker Compose configuration (required by Seerr)
  - Automatic migration preserves all existing data (users, requests, settings)
- Upgraded ErsatzTV to the maintained `ersatztv/legacy:latest` image (the old
  `jasongdove/*` tags are frozen at v26.3.0), gaining the 26.11.3 faster-tune-in fix
  (first 6 seconds sent immediately) and the 26.14.0 Plex/VLC MPEG-TS audio-drift fix;
  transcode scratch moved to a tmpfs at `/transcode`. Hardware transcoding is unavailable
  in this deployment (Docker on macOS) — see
  `docs/adr/ADR-004-upgrade-ersatztv-image.md`.
- Updated ErsatzTV to v26.15.0 via the floating `ersatztv/legacy:latest` (pulled
  2026-12-06; the bundled next engine goes 0.2.8 → 0.2.10). v26.15.0 fixes XMLTV
  refresh failing when programme metadata contains invalid characters — the likely
  cause of Plex showing "Unknown airing" until its guide was force-refreshed.
  Pre-upgrade DB backup: `ersatztv.sqlite3.backup-pre26.15.0-20261206-192700` in
  the config folder; verified after update: channels intact (8/8, same ids/names),
  XMLTV serving, Plex guide re-synced through Dec 8.
- Kids channel (ErsatzTV 10) reworked in one migration (applied 2026-12-07):
  ADR-005's weekday/weekend split — weekdays 05:00–08:30 and 16:00–21:00 with
  off-air school hours, weekends all-day reruns of weekday-aired content with
  animated movies interleaved, 7-day build/guide horizon, nightly reset
  removed — plus ADR-006's mix regulation: Bluey capped to two 30-minute
  blocks a day at predictable times (~8 episodes/day, ~17% of guide entries,
  down from ~33/day), removed from the variety pool; Tayo the Little Bus and
  Octonauts added to the pool; a daily 07:00 "showcase" block guarantees
  Gabby's Dollhouse, Octonauts and The Tiny Chef Show air (weekdays fixed,
  weekends right after the 05:00 Bluey anchor). The migration also fixed a
  latent bug in the original playout-state reset: orphaned rows in
  `ScheduleItemsEnumeratorState` / `CollectionEnumeratorState` fail the first
  rebuild with a UNIQUE constraint error; the reset now clears all
  anchor-child state tables. Backups:
  `ersatztv.sqlite3.backup-before-kids-v2-mix-*` in the config folder;
  verified after apply: build success, full-week plan, dose audit (Bluey
  ~1.1 h/day airtime, all four requested shows airing, weekend chain ends
  ≤ 20:40 with lullabies at 21:00). Design in ADR-005/ADR-006, procedure in
  `docs/kids-channel-schedule.md`.
- Added an ABC iview downloader (`scripts/iview/`) and used it to acquire
  free-to-air ABC Kids content directly from iview (the yt-dlp series
  extractor is broken against the new iview site; the scripts enumerate
  episodes from the site's embedded data and download per-video, 720p HLS
  with embedded subtitles). In the library now: Supertato (102 eps, S1+S2),
  Rafi The Wishing Wizard (50), City Island (40, S1+S2), Flower and Flour
  (39), The Adventures of Paddington (31, split into 3 seasons),
  Knee High Spies (20), the SuperKitties / Iron Man / Santiago Christmas
  specials (library-only, seasonal), and the bedtime set: BeddyByes (52),
  five Indigenous lullaby clips (Gurtha Nharana, Piki, Ninganah, Marringa,
  Tjitji), Bing "Blankie" and Guess How Much I Love You "Bedtime Story".
- Kids channel v3 (same day): the six new shows joined the variety pool,
  and the 21:00 bedtime slot became a mixed 65-minute window over the new
  bedtime content (the pinned long lullaby video is excluded from the slot
  but stays in the library) — rerun-typed so weekends still replay weekday
  content. Scan-trigger and procedure in `docs/kids-channel-schedule.md`.
- Kids channel v3.1 (applied 2026-12-08, in the school-hours off-air window):
  Lucas the Spider left the variety rotation (its 1-minute episodes were the
  only content that fit small Duration-window remainders, producing
  measured 8–9-episode streaks at window tails; it stays in the library for
  on-demand), and the second iview batch joined the pool: SuperKitties
  series 2 (46 eps, plus the Christmas special) and Santiago of the Seas
  series 2 (43 eps, plus its special, renumbered to its production-rank
  S01E02). Bedtime mix unchanged — the Indigenous lullaby clips stay in
  after all. Also acquired "Waffles + Mochi's Restaurant" S01 via Sonarr
  (the original Waffles + Mochi and Sarah & Duck are Netflix/iview-expired
  and unavailable; both stay monitored in Sonarr and will auto-grab if they
  surface). Numbering frozen in `scripts/iview/superkitties_map.json` /
  `santiago_map.json`; verified after apply: zero Lucas items, worst
  show-streak down from 9 to 4, bedtime windows intact.
- BeddyByes became a proper TV show (2026-12-09, v4): the 52 bedtime
  clips moved from the Kids Bedtime other-video library to
  `/data/media/tv/BeddyByes/Season 01` and were added to Sonarr
  (TVDB 464711, unmonitored, 52/52 imported — the iview suffix
  numbering matched TVDB's episode order exactly, so no renaming was
  needed). Migration:
  `ersatztv-config/scripts/kids-v4-beddybyes.sql`; backup
  `ersatztv.sqlite3.backup-before-kids-v4-*`.
- Bedtime became a two-part ritual (2026-12-09, v5+v6): ONE episode at
  21:00 drawn nightly (shuffled) from a five-source pool — BeddyByes (52,
  Sonarr-managed), Minuscule (50), Lucas the Spider (32, bedtime-only
  since v3.1 removed it from the daytime variety pool), Bing "Blankie"
  and Guess How Much I Love You "Bedtime Story" (one episode each) —
  rerun-typed so weekends replay weekday-aired episodes, then the five
  Indigenous lullaby clips looping for 54 minutes until the off-air.
  The v4 mix collections stay dormant for a one-query revert. Verified:
  build clean, the week rotates across the pool with weekend reruns.
  Migrations: `ersatztv-config/scripts/kids-v5-bedtime-formula.sql` /
  `kids-v6-bedtime-pool.sql`; backups `ersatztv.sqlite3.backup-before-kids-v5-*`
  / `-v6-*`.
- Torrent quiet hours for the Kids channel (2026-12-08): qBittorrent's
  built-in scheduler now throttles downloads to 1 KiB/s during
  05:00–22:05 every day (the union of weekday and weekend on-air hours;
  weekday school hours are over-blocked by design since qBittorrent
  supports only one time range per day-set). Seeding is unaffected
  (upload limit unlimited). Verified live mid-window via the WebUI
  localhost bypass (`dl_rate_limit 1024, up_rate_limit 0`). Config
  backups: `qBittorrent.conf.backup-before-scheduler-*` /
  `-before-schedule-tweak-*`; details and rollback in
  `docs/kids-channel-schedule.md`.
- Kids channel v8 — kids-safe movie pool + honest ratings (applied
  2026-12-20 18:33 AEDT via the unattended automation armed for
  2026-12-14 00:00 — the host slept from Dec 13 evening until Dec 20
  18:32, so the queued apply fired on resume; container stopped ~40 s):
  after
  "Look Back" (2024, NR — Tatsuki Fujimoto's film) aired in Sunday
  06:52's movie slot, the Kids Weekend movie slots now draw from a new
  dedicated "Kids Movies" collection (smart 17: `type:movie AND
  genre:animation AND (content_rating:G OR content_rating:PG)`) instead
  of the "Animation" pool they shared with the Animation channel —
  animation is not automatically kids content, and the gate fails closed
  (only exactly G/PG animation can air; NR/unrated, R and PG-13 never
  do; `content_rating` matches exactly, verified against the Mature
  channel's NOT-PG pool). The Animation channel (playout 2) keeps its
  full pool including Look Back. Unrated movies also got real ratings
  through their NFO sidecars, which the container-start scan re-reads
  and re-indexes (source-verified for v26.15.0): Look Back NR → PG-13
  (BBFC 12 mapped to the MPAA lexicon; the US release was never rated;
  Australia's controversial PG deliberately not used), Never After Dark
  (unrated) → R (no official classification exists; supernatural
  horror). Radarr's wake refresh reverts these sidecar ratings from
  TMDb (observed twice, 2026-12-13 and 2026-12-20), so an idempotent
  re-assert watchdog now runs every 6 h
  (`ersatztv-config/scripts/rating-assert.sh` + a restart-free
  `POST /api/libraries/1/scan`); the gate itself is immune to the
  oscillation. Verified post-apply: playout-10 build Success=1, zero
  Look Back items forward, upcoming weekend movies all G/PG, both
  ratings landed in the DB and search index. No playout purge: the
  built week had no further Look Back
  items and rolling builds resolve the new collection; rerun history
  untouched, so weekend reruns still match that week's weekdays.
  Migration `ersatztv-config/scripts/kids-v8-movie-rating-gate.sql`;
  backup `ersatztv.sqlite3.backup-before-kids-v8-20261220-183357`; log
  `kids-v8-movie-rating-gate-apply.log`. Incident + design in
  `docs/kids-channel-schedule.md` (§ v8).

- Persisted `gluetun-qbt-watchdog` recovery state to
  `/config/gluetun-qbt-watchdog-state` (mounted at `/state`) so recovery
  counters and the VPN restart budget survive container recreation. Without
  it, a corrupt ephemeral state file put the watchdog in a silent FATAL
  crash-loop; reset a corrupt state by deleting `recovery.state` in that
  directory.

### Removed

- The **Romance** channel (ETV channel 5) from the Live TV
  lineup. The ETV API has no channel-delete, so it was done with direct
  SQL surgery following the kids-schedule house pattern: fresh backup
  at
  `ersatztv.sqlite3.backup-before-romance-removal-20261209-153206`,
  then explicit child-row deletes (playout items/anchors, schedule
  item + type row, playout, channel logo artwork, channel) — note that
  a raw `sqlite3` session has foreign keys OFF, so declared cascades
  do not fire and orphans must be deleted by hand. ETV restarted after
  the deletes to flush its in-memory channel cache (the XMLTV served
  the dead channel until then), guide force-reloaded; verified 7
  channels in both ETV and the Plex lineup, zero `C5.149` references,
  EPG reload clean (0 HTTP errors). The "Romance" smart collection
  (id 7, `type:movie AND genre:romance`, 2 titles) was left dormant
  for easy revert; restore by re-adding a channel pointing at it.
- `plex-livetv-artwork` project skill (`.opencode/skill/plex-livetv-artwork/`)
  capturing the black-tile triage and remediation runbook proven on
  2026-12-09: how to distinguish the PMS SSRF-guard/funnel failure (log
  refusals, `/etc/hosts` pin drift) from the missing-source-artwork gap
  (no `<icon>` in the XMLTV), the ETV API facts (`X-Etv-Api-Key`,
  `POST /api/libraries/{id}/scan`, `POST /api/channels/{n}/playout/reset`),
  the Sonarr Kodi-metadata route for adding artwork, the
  `reloadGuide` + photo-transcoder verification steps, and the dead
  ends ruled out along the way (wrong API header spellings, the
  nonexistent playout-restart route, hand-scraping posters that
  TVmaze doesn't cover, `Preferences.xml` vs `Preferences.json`).
  README's ersatztv section now carries a short note pointing at the
  ADR-007 workaround and the skill.
- Tailscale connectivity for ErsatzTV
  (reasoning in `docs/adr/ADR-002-route-ersatztv-through-tailscale.md`)
  - Enabled `ersatztv` behind a `tailscale-ersatztv` sidecar (audiobookshelf
    pattern): LAN `http://<server-ip>:8409`, tailnet `http://ersatztv:8409`.
    Point Plex at the tailnet name instead of `localhost:8409`.
  - New env key `TS_AUTHKEY_ERZATV` (spelling matches the existing `.env`).
- Architecture Decision Records (ADRs) in `docs/adr/`
  - ADR-000: Project Architecture - Ezarr Media Stack
  - ADR-001: Migration from Overseerr to Seerr
  - ADR-002: Route ErsatzTV through Tailscale (includes the removed
    `tailscale-plex` proxy attempt and why it was rolled back)
  - ADR-003: Hardlink imports so torrent seeding survives library renames
  - ADR-004: Upgrade the ErsatzTV image and accept software transcoding
  - ADR-005: Kids channel weekday/weekend schedules with rerun-filtered
    weekends (implementation specifics in `docs/kids-channel-schedule.md`)
  - ADR-006: Kids channel content-mix regulation — Bluey capped to two
    daily blocks, Tayo + Octonauts added, daily showcase for Gabby /
    Octonauts / Tiny Chef (alternatives considered: Fill With Group Mode,
    Marathon order, pool trim, weighted fork — all rejected with evidence)
  - Performance research for ErsatzTV in `docs/research/ersatztv-performance.md`

### Migration Notes

To migrate from Overseerr to Seerr:
1. Backup existing config: `cp -a /config/overseerr-config /config/overseerr-config-backup`
2. Copy config to new location: `cp -a /config/overseerr-config /config/seerr-config`
3. Run setup script: `sudo ./setup.sh`
4. Fix permissions: `sudo chown -R 1000:1000 /config/seerr-config`
5. Start new container: `docker compose up -d seerr`

See [Seerr Migration Guide](https://docs.seerr.dev/migration-guide) for more details.

### Fixed

- Live TV tuning failing on every channel with "Could not tune channel.
  Please check your tuner or antenna" (five failed attempts 18:40–18:42,
  all `http://ersatztv:5004/auto/v10?transcode=heavy` idle-timeouts):
  two compounding breaks, both fixed (full design and rollback in
  [ADR-008](docs/adr/ADR-008-restore-plex-tuner-hdtc-shim.md)).
  1. ETV advertises itself as an HDTC-2US (transcoding HDHomeRun), so
     Plex's grabber tunes the HDTC transcode URL `:5004/auto/vN` — a
     route ETV has never implemented (its ports serve `/iptv` paths
     only; on :8409 the URL only "works" because the SPA fallback
     returns HTML with HTTP 200). Fixed with the `ersatztv-hdhr`
     nginx shim (same netns, 5004 → ETV's direct
     `/iptv/hdhr/channel/N.ts`); verified `video/mp2t` streaming
     through the exact Plex URL.
  2. ADR-007's `/etc/hosts` FQDN pin captured the bare name too:
     `ersatztv` resolved (MagicDNS search domain → FQDN) to the funnel
     ingress IPs, where port 5004 is refused — the Mac itself is a
     tailnet member and reaches `100.124.254.102:8409` fine. Fixed with
     a bare-hostname pin (`100.124.254.102 ersatztv`, host-local,
     documented in the ADR); the artwork/guide funnel path (FQDN) is
     untouched. `ETV_STREAMING_PORT=5004` was tried first and is a
     documented dead end — it restores the listener but the `/auto`
     route still does not exist.

- Live TV channel logos and programme artwork (black tiles in Plex since the
  native server auto-updated to 1.43.6): Plex 1.43.5.11079 introduced an SSRF
  guard that refuses to proxy XMLTV image URLs resolving to private/CGNAT
  addresses ("not a permitted destination for a caller-supplied URL",
  [thread 946100](https://forums.plex.tv/t/lan-xmltv-channel-logos-and-program-artwork-refused-since-1-43-5-11079/946100)),
  which rejects every icon ErsatzTV stamps with its tailnet host
  (`ersatztv` → 100.124.254.102). Workaround (full design and rollback in
  [ADR-007](docs/adr/ADR-007-workaround-plex-ssrf-guard-via-funnel.md)): publish
  ErsatzTV via Tailscale Funnel (`https://ersatztv.tail27222.ts.net`), pin that
  FQDN to the funnel's public ingress IPs in `/etc/hosts` on the Mac (MagicDNS
  would otherwise resolve it to the tailnet IP, which the guard refuses), point
  the Plex XMLTV guide source at the funnel URL (direct edit of
  `media_provider_resources` row 45, backup at
  `…/Plug-in Support/Databases/backup-guide-url-edit-20261209-135357/`), and
  force a guide reload. Verified: logos and posters transcode HTTP 200 in
  ~0.1–0.2 s, zero destination refusals since the resync, all 8 channels
  re-matched automatically. Guide downloads now ride the funnel ingress
  (~0.4–0.8 s per sync); channel streams are unchanged (still tailnet via
  ADR-002).
  Scope note (verified 2026-12-09, post-fix): the guard fix itself is
  complete — every artwork URL that exists (755 programme posters, 8
  channel logos) is funnel-hosted, and the PMS log has had zero
  destination refusals since the 13:53 restart. Black tiles that remain
  (Supertato, SuperKitties, Santiago Of The Seas, City Island, Flower
  and Flour, Knee High Spies, Rafi The Wishing Wizard, the five
  Indigenous lullaby clips) are a separate source gap: those programmes
  carry no `<icon>` in the XMLTV because their ErsatzTV library folders
  lack `poster.jpg`/`tvshow.nfo`, so Plex has nothing to render.
  Remediation (add artwork, rescan, reloadGuide) and a triage rule are
  in
  [ADR-007 §"Residual issue"](docs/adr/ADR-007-workaround-plex-ssrf-guard-via-funnel.md#residual-issue-black-tiles-for-artwork-less-programmes-2026-12-09).
  Remediation applied 2026-12-09 ~14:25 via Sonarr: the eight series
  were added (monitoring off — no grabs, no file moves; Sonarr's
  enabled Kodi metadata writer produced each show's
  `tvshow.nfo`/`poster.jpg` and matched all of them to TVDB), ETV
  rescanned via its API, the Kids playout was reset so rebuilt items
  stamp the new funnel-hosted artwork, and the guide was force-reloaded.
  Verified: 923/923 XMLTV icons funnel-hosted (was 755), zero HTTP
  errors on the EPG reload, and PMS photo-transcodes the new posters
  HTTP 200. Programme titles now follow TVDB canonical forms (e.g.
  "City Island (2022)"); the title-based kids smart collections still
  match. Remaining blank tiles: the five Indigenous lullaby clips only
  (no artwork source exists).

## [1.0.0] - 2023-XX-XX

### Added

- Initial release of Ezarr media stack
- Modular Docker Compose architecture with four stacks:
  - VPN-Torrent stack (gluetun, qbittorrent, qbittorrent-natmap)
  - Arr stack (sonarr, radarr, prowlarr)
  - Media Tools stack (overseerr, bazarr, recyclarr)
  - Transcoding stack (tdarr, tdarr-node)
- Automated setup script (`setup.sh`) for user/group creation and permissions
- Environment-based configuration (`.env`)
- Support for optional services (readarr, audiobookshelf, ersatztv)

[Unreleased]: https://github.com/Luctia/ezarr/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/Luctia/ezarr/releases/tag/v1.0.0
