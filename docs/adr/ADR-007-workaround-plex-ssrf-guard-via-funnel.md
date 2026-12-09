# ADR-007: Route ErsatzTV guide artwork through Tailscale Funnel

## Status

Accepted (workaround; revisit when Plex fixes the regression)

## Context

- Since Plex Media Server **1.43.5.11079 (2026-10-29)**, the server's image proxy
  refuses to fetch any "caller-supplied URL" whose resolved destination is
  private, loopback, or CGNAT (`100.64.0.0/10`):

  ```
  ERROR - [HttpClient] Refusing to connect to 100.124.254.102: not a permitted destination for a caller-supplied URL
  ```

  XMLTV channel logos and per-programme posters are fetched through that proxy,
  so every self-hosted tuner (ErsatzTV, Tunarr, xTeVe) serving artwork from a
  private address lost its Live TV artwork. Plex staff acknowledged the report
  on 2026-11-17; unfixed as of 2026-12-09.
  <https://forums.plex.tv/t/lan-xmltv-channel-logos-and-program-artwork-refused-since-1-43-5-11079/946100>
- This stack's guide is served by ErsatzTV at `http://ersatztv:8409` over the
  tailnet (ADR-002), so its XMLTV icon URLs point at `ersatztv` →
  `100.124.254.102` → refused. After the native PMS auto-updated to 1.43.6
  (restart 2026-12-05 02:00), all Live TV tiles went black: 0 of 252 artwork
  fetches succeeded on 2026-12-09, with refusals at each guide view.
- Direct tests against the photo transcoder confirmed the guard's shape:
  `image.tmdb.org` → 200 (public), while `ersatztv`, `localhost`, and the
  server's own LAN IP `192.168.20.17` are all refused. No preference exposes
  the allowlist, and the guard ignores LAN Networks.

## Decision

Keep streams on the tailnet (ADR-002 unchanged — server-initiated tuner
traffic is not affected by the guard) and move only the **guide + artwork**
path onto a public destination:

1. **Tailscale Funnel on the `tailscale-ersatztv` sidecar**:
   `tailscale funnel --bg 8409` publishes ETV at
   `https://ersatztv.tail27222.ts.net` (public ingress `43.245.48.174` /
   `43.245.48.235`, Sydney). Tailscale's reverse proxy preserves the request
   `Host`, so ErsatzTV stamps XMLTV icon URLs with the funnel host when the
   guide is requested through it. Disable: `tailscale funnel off`.
2. **`/etc/hosts` pin on the Mac**: from a tailnet member, MagicDNS resolves
   `ersatztv.tail27222.ts.net` to `100.124.254.102` — which the guard refuses.
   Two lines pin the FQDN to the public ingress so PMS resolves it publicly:

   ```
   # Plex ErsatzTV funnel ingress (Live TV artwork fix)
   43.245.48.174 ersatztv.tail27222.ts.net
   43.245.48.235 ersatztv.tail27222.ts.net
   ```

3. **Plex guide source → funnel URL**: `media_provider_resources` row 45
   (`Plug-in Support/Databases/com.plexapp.plugins.library.db`,
   `extra_data`) stores the lineup as
   `lineup://tv.plex.providers.epg.xmltv/<URL-encoded source>#My%20Guide`,
   single-encoded in `pv:lineup` and double-encoded (dots as `%2E`) in `url`.
   With PMS stopped (AppleScript `quit`, not `pkill` — PMS traps SIGTERM), both
   forms were rewritten to
   `https://ersatztv.tail27222.ts.net/iptv/xmltv.xml` and PMS restarted.
   Backup: `backup-guide-url-edit-<TS>/` next to the DB.
4. **Force re-ingest**: `POST /livetv/dvrs/45/reloadGuide` (DVR key from
   `GET /livetv/dvrs`). A plain restart re-downloads the XMLTV and re-matches
   channels but does not rebuild cached airings; the reload does. After it,
   the EPG grid served only funnel-hosted thumbs (39 posters, 1128 logos) and
   photo transcodes returned 200 in ~0.15s with zero refusals.

## Alternatives Considered

- **Wait for the Plex fix**: acknowledged 2026-11-17, no ETA; tiles stay black
  indefinitely. Revisit: when a fixed PMS ships, revert this ADR wholesale.
- **Plex "LAN Networks" setting**: rejected on evidence — the guard refuses
  the server's own LAN IP, so a LAN-Networks entry cannot help.
- **Downgrade PMS to ≤1.43.4.10903**: rejected — unsupported, auto-update
  re-breaks it.
- **Public re-hosting via Cloudflare Tunnel / VPS**: rejected — needs external
  accounts and a public domain; Tailscale Funnel already provides a
  TLS-certified public endpoint for this tailnet.

## Consequences

### Positive

- Live TV channel logos and programme posters render again on all clients
  (remote clients included — the server proxies the images).
- The guide itself now downloads via the funnel in ~0.65s, faster than the
  previous DERP-relayed tailnet path.

### Negative / Risks

- **Funnel ingress IP rotation**: if Tailscale changes `43.245.48.x`, the
  guide AND artwork break (Plex resolves the pinned IP). Healthcheck:
  `dig +short @1.1.1.1 ersatztv.tail27222.ts.net` vs `/etc/hosts`; update the
  two lines if they drift.
- Funnel TLS certificates are auto-provisioned/renewed by Tailscale; the first
  funnel request after enabling may stall ~30s while the Let's Encrypt cert
  issues.
- The `/etc/hosts` pin is host-local state outside this repo — documented here
  so it survives reinstalls.
- Plex channel mappings survived (channels auto-rematch on ingest; verified
  "Matched channel N" for all 8), but a future lineup URL change requires the
  same stop-edit-start procedure or a DVR re-add.

## Verification (2026-12-09)

- Funnel: `curl https://ersatztv.tail27222.ts.net/iptv/xmltv.xml` → 200,
  icons stamped `https://ersatztv.tail27222.ts.net/iptv/...`.
- Resolution: `dscacheutil -q host -a name ersatztv.tail27222.ts.net` →
  `43.245.48.174/.235` (not `100.124.254.102`).
- Photo transcoder: poster and logo URLs → HTTP 200, `Refusing` count 0.
- Guide grid: only funnel-hosted `thumb=` URLs; provider DB holds 39 funnel
  posters / 1128 funnel logos, 0 old-host.
- Playback unaffected: `http://ersatztv:8409/iptv/hdhr/channel/1.ts` still
  serves valid h264/ac3 MPEG-TS via the tailnet.

## Residual issue: black tiles for artwork-less programmes (2026-12-09)

Distinct from the SSRF guard — not a failure of this workaround. After
the funnel cutover, the EPG "Browse" grid still showed blank dark
rectangles for a subset of tiles (screenshot 2026-12-09 14:08:
Supertato, SuperKitties, Santiago Of The Seas, City Island, Flower and
Flour, Knee High Spies, Rafi The Wishing Wizard, plus the five
Indigenous lullaby clips). Evidence:

- All artwork that **exists** is served fine: the live XMLTV stamps
  755 programme posters + 8 channel logos, 100% funnel-hosted, and the
  PMS log since the fix (restart 13:53:58) contains zero
  `not a permitted destination` refusals.
- The blank-tile programmes have **no `<icon>` element at all** in the
  XMLTV — 395 of 1150 programmes across those 12 titles. ErsatzTV has
  no poster for them (zero `Artwork` rows with `ArtworkKind=0` per
  show) because their library folders carry no `poster.jpg` /
  `tvshow.nfo` — ETV ingests only local artwork, so shows added without
  it have nothing to stamp (`/data/media/tv/Supertato` holds only
  season folders; `/data/media/tv/Bluey` has `poster.jpg` +
  `tvshow.nfo`). The lullabies are bare clips in the Kids Bedtime
  other-video library (`/data/media/kids-bedtime`, smart collection 15
  per `docs/kids-channel-schedule.md`). The DB shows the same gap for
  Iron Man And His Awesome Friends (not currently in the guide window).

Plex renders an empty dark rectangle for a programme with no icon —
nothing is fetched, no error is logged, the guard is never involved.

### Triage rule for a black Live TV tile

Check that programme in the funnel XMLTV:

1. No `<icon>` element → source-library artwork gap (this section).
2. `<icon>` present but tile still black → guard refusal (main body of
   this ADR; check the PMS log) or `/etc/hosts` pin drift — compare
   `dig +short @1.1.1.1 ersatztv.tail27222.ts.net` against the pinned
   IPs above.

### Remediation (per show)

1. Add `poster.jpg` (and ideally `tvshow.nfo`) to
   `/data/media/tv/<Show>/`.
2. Rescan the ErsatzTV library. The poster ingests and the XMLTV icon
   is stamped with the funnel host automatically — the guide source is
   the funnel URL, so no Plex-side edit is needed.
3. Force re-ingest so Plex rebuilds cached airings:
   `POST /livetv/dvrs/45/reloadGuide`.
4. Verify: the programme block in
   `curl -s https://ersatztv.tail27222.ts.net/iptv/xmltv.xml` now
   carries an `<icon src="https://ersatztv.tail27222.ts.net/…">`.

The lullaby clips have no per-title artwork source; either accept their
blank tiles or attach artwork to those other-video items before
rescanning.

### Applied (2026-12-09 ~14:25)

The remediation was applied the same day, via **Sonarr** (its Kodi/XBMC
metadata writer is enabled and already produces every other show's
`tvshow.nfo` + `poster.jpg` + `banner.jpg` + `fanart.jpg`):

1. Added the eight artwork-less series to Sonarr
   (monitoring off, no search — nothing gets grabbed or moved; quality
   profile 3 matching BeddyByes). Sonarr matched all eight to TVDB —
   including City Island (tvdb 430136) and Flower and Flour
   (tvdb 475765) — and wrote the artwork/NFO files into the folders
   immediately.
2. `POST /api/libraries/2/scan` (ETV API, `X-Etv-Api-Key` header per
   ADR-004) — no container restart needed; scan completed in ~30 s.
3. Programme titles follow Sonarr's TVDB-canonical forms
   ("City Island (2022)", "Rafi the Wishing Wizard", …). The
   title-based smart collections still match (verified: City Island
   (2022) schedules 35 programmes after the rebuild).
4. `POST /api/channels/10/playout/reset` — artwork URLs are stamped
   into playout items at build time, so the Kids playout needed one
   rebuild (all eight shows air only on channel 10).
5. `POST /livetv/dvrs/45/reloadGuide` — EPG reloaded from the funnel
   in 0.4 s, 0 HTTP errors.

Verified end-to-end: XMLTV now stamps 923/923 icons funnel-hosted
(was 755), only the five Indigenous lullaby clips remain icon-less;
the new posters ingest into the ETV Artwork table and serve via the
funnel; PMS photo-transcodes the new Supertato poster to
HTTP 200 image/jpeg. A playout reset re-shuffles the variety pool, so
per-show airing counts drift slightly (e.g. Supertato 45→56) — the
ADR-005/006 mix rules still govern.

## Rollback

1. Remove the two `/etc/hosts` lines.
2. Stop PMS, restore `com.plexapp.plugins.library.db` from
   `backup-guide-url-edit-<TS>/`, start PMS.
3. `docker exec tailscale-ersatztv tailscale funnel off`.
4. `POST /livetv/dvrs/45/reloadGuide`.

## References

- [Plex forum: LAN XMLTV channel logos and program artwork refused since
  1.43.5.11079](https://forums.plex.tv/t/lan-xmltv-channel-logos-and-program-artwork-refused-since-1-43-5-11079/946100)
- [Tailscale Funnel docs](https://tailscale.com/kb/1247/funnel-serve-use-cases)
- [ADR-002](ADR-002-route-ersatztv-through-tailscale.md) — tailnet routing for
  streams, which this ADR deliberately does not change
