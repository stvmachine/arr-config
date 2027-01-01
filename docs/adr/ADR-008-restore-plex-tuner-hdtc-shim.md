# ADR-008: Restore Plex tuner access with an HDTC shim and bare-hostname pin

## Status

Accepted (2026-12-09)

## Context

- Every Plex Live TV tune failed with "Could not tune channel. Please
  check your tuner or antenna" (five attempts logged 18:40–18:42). The
  PMS grabber opened `http://ersatztv:5004/auto/v10?transcode=heavy`,
  got no data (idle session stopped after ~15 s) and errored out.
- ETV advertises itself to Plex as **HDTC-2US** — a *transcoding*
  HDHomeRun — so Plex's grabber uses the HDTC protocol: direct tunes go
  to the per-channel `.ts` lineup URLs, but transcode-profile tunes
  (the DVR stores `pr:transcodeProfile: heavy`) go to
  `http://<host>:5004/auto/vN`. Real HDTC hardware serves that URL; ETV
  never has: `Startup.cs` line ~551 serves only `/iptv` paths on any
  port, and on the UI port `/auto` merely hits the SPA fallback (HTTP
  200 with 39 KB of HTML — easy to mistake for success).
- ETV 26.x listens on a single port (8409). `ETV_STREAMING_PORT=5004`
  was tried and is a dead end: it restores a 5004 listener, but that
  listener 404s `/auto` for the same reason — the route does not exist.
- ADR-007's `/etc/hosts` pin (`ersatztv.tail27222.ts.net` → funnel
  ingress IPs) also captured the **bare** name: `ersatztv` resolves
  via the MagicDNS search domain to the FQDN, hence to the public
  funnel IPs (43.245.48.x). Plex's tuner traffic — device queries and
  tunes — therefore left for the funnel ingress, where port 5004 is
  refused outright. The Mac itself is a tailnet member
  (`estebans-macbook-pro-1`) and reaches `100.124.254.102:8409`
  fine; only the name resolution was hijacked.

So two independent breaks: the HDTC URL is unanswerable by design, and
the tuner hostname stopped resolving to the tailnet.

## Decision

1. **`ersatztv-hdhr` nginx shim** (`stacks/arr/compose.yml`, config at
   `/config/ersatztv-hdhr-config/nginx.conf`): shares the
   `tailscale-ersatztv` netns, listens on 5004, and maps
   `/auto/v<N>` → `http://127.0.0.1:8409/iptv/hdhr/channel/<N>.ts`
   (unbuffered, 1 h read timeout). Plex's stored grabber config works
   unchanged — it gets a long-lived MPEG-TS stream, byte-identical to
   what the real HDTC endpoint would serve.
2. **Bare-hostname pin on the Mac** (`/etc/hosts`) — applied by
   `scripts/add-estebarr-hosts.sh` (also re-applies the ADR-007 funnel
   pin; idempotent):

   ```
   # Plex ErsatzTV tuner (tailnet): the bare name must resolve to the
   # tailnet IP, not the funnel ingress (ADR-007's pin catches it via
   # the MagicDNS search domain)
   100.124.254.102 ersatztv
   ```

   The FQDN pin stays untouched — artwork and guide keep riding the
   funnel (ADR-007 is unaffected). Only the bare name, used solely by
   the tuner path, moves to the tailnet.

## Alternatives Considered

- **`ETV_STREAMING_PORT=5004`** (tried 2026-12-09, reverted): restores
  a 5004 listener but `/auto` still 404s — the route does not exist
  anywhere in ETV. Also conflicts with the shim's port.
- **Dumb port forward 5004→8409** (socat): would serve the SPA HTML
  fallback with HTTP 200 — Plex would record a web page, not video.
- **Editing the Plex grabber row** (`at:modelNumber`, `at:canTranscode`,
  `pr:transcodeProfile` in `media_provider_resources` id 4): would make
  Plex pick the direct-tune path, but it guesses at Plex internals and
  risks being overwritten by the next device re-discovery. The shim
  needs no Plex-side changes at all.
- **Re-adding the DVR in Plex**: re-discovery would re-learn the same
  HDTC-2US advertisement and rebuild the same tune URLs. Fixes nothing.

## Consequences

### Positive

- Tuning works with Plex's existing stored configuration; nothing in
  the Plex DB was touched.
- Device queries (discover/status) also work again once the bare name
  resolves to the tailnet — they were silently failing via the funnel
  IPs since the ADR-007 pin.

### Negative / Risks

- One more container to maintain; a floating `nginx:alpine` image.
- The bare-name pin is host-local state — but `scripts/add-estebarr-hosts.sh`
  re-applies it (and the funnel pin) idempotently on a fresh Mac.
- If Tailscale re-keys the node and the tailnet IP changes, update the
  pin line (the funnel FQDN pin is unaffected — that one only needs the
  ingress IPs).
- Plex may cache the old resolution; a PMS restart flushes it if a tune
  still fails after the pin is added.

## Verification (2026-12-09)

- Shim: `curl http://100.124.254.102:5004/auto/v10?transcode=heavy` →
  HTTP 200, `video/mp2t`, streaming (4 MB in 12 s, would continue).
- Direct endpoint through the shim is ETV's own:
  `/iptv/hdhr/channel/10.ts` verified streaming independently.
- UI port unchanged: `:8409` serves the web UI and all `/iptv` paths;
  `netstat` shows nginx on 5004 and ETV on 8409 only.
- End-to-end: tune from the TV client after the bare-name pin (pending
  at time of writing).

## Rollback

1. Remove the `100.124.254.102 ersatztv` line from `/etc/hosts`.
2. `docker compose up -d --no-deps --remove-orphans ersatztv-hdhr`
   (or remove the service from `stacks/arr/compose.yml`).
3. Delete and re-add the DVR in Plex if the stored grabber state is
   somehow wedged.

## References

- [ADR-002](ADR-002-route-ersatztv-through-tailscale.md) — tailnet
  routing for tuner traffic (unchanged by this ADR)
- [ADR-004](ADR-004-upgrade-ersatztv-image.md) — the 26.x image line
- [ADR-007](ADR-007-workaround-plex-ssrf-guard-via-funnel.md) — the
  funnel workaround whose `/etc/hosts` pin captured the bare name; the
  artwork path (FQDN) is untouched by this ADR
