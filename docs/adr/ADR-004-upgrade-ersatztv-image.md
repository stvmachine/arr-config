# ADR-004: Upgrade the ErsatzTV image and accept software transcoding

## Status

Accepted

## Context

- The `jasongdove/ersatztv` Docker Hub namespace is frozen at v26.3.0 (last push
  2026-02-24). Upstream moved to `ersatztv/legacy` / `ghcr.io/ersatztv/legacy`
  (v26.14.0, 2026-11-25). Official docs:
  <https://ersatztv.org/docs/installation/docker/>
- The frozen image misses every 2026 tune-in improvement, most importantly:
  - 26.11.3: MPEG-TS sends the first 6 seconds immediately (`-readrate_initial_burst 6`)
    "lets clients like Plex fill their buffer and start playback sooner"
  - 26.13.0: default HLS initial segment count lowered 4 → 3
  - 26.14.0: fix for MPEG-TS audio drift at item boundaries on Plex/VLC
- The stack runs ErsatzTV in Docker Desktop on an Apple M1 Max host (64 GB RAM). The
  official docs warn that ErsatzTV in Docker on non-Linux platforms is unsupported and
  that **hardware acceleration is known broken there**. There is no `/dev/dri`, VAAPI,
  RKMPP, or NVENC path for containers on this host, so transcoding is software-only
  regardless of image. Research summary with sources:
  [docs/research/ersatztv-performance.md](../research/ersatztv-performance.md)
- The M1 Max encodes 1080p x264 in software comfortably; the dominant tune-in latency
  factors are cold ffmpeg start, initial segment generation, and Plex's own (also
  software) Live TV transcode — not encoder throughput.

## Decision

1. Move the service image to the maintained namespace: `ersatztv/legacy:latest`.
2. Accept software transcoding on this host and tune around it instead of chasing GPU
   passthrough (which does not exist in Docker Desktop on macOS):
   - tmpfs at `/transcode` for transcode scratch (RAM; official compose sample).
   - Match the FFmpeg profile resolution/bitrate to the library to avoid scale/pad CPU.
   - Initial segment count 2–3 for faster starts.
   - Idle Behavior "Keep Running" on at most the top 1–2 channels (warm pipelines).
   - Optional stream-copy (Normalize Video/Audio off) for uniform H.264/AAC sources.
3. Keep the existing config volume mount
   (`/config/ersatztv-config:/root/.local/share/ersatztv`). The maintained image still
   detects the legacy path (changelog 0.8.7), so migrating the mount to `/config` is
   optional and deferred.

## Alternatives Considered

- **Stay on `jasongdove/ersatztv:latest`**: rejected — frozen upstream, missing every
  2026 fix; tune-in latency stays.
- **Pin `ersatztv/legacy` to a version tag instead of `latest`**: rejected for now — the
  rest of the stack floats `latest` (sonarr, radarr, …); revisit if upstream stability
  becomes a problem.
- **Run ErsatzTV natively on macOS** (the docs' recommendation for macOS users):
  rejected — forks the deployment model away from compose for one service, and software
  encoding on the M1 Max is not the bottleneck.
- **Migrate the config mount to `/config` in the same change**: deferred — the legacy
  path is still detected; change one variable at a time.

## Consequences

### Positive

- Faster channel tune-in in Plex (26.11.3 initial burst + lower initial segment count).
- Audio no longer drifts at program boundaries on the MPEG-TS/Plex path (26.14.0).
- Transcode scratch writes go to RAM, not disk (tmpfs).
- Reinstated upstream support window; bug fixes resume arriving.

### Negative / Risks

- 26.3.0 → 26.14.0 runs database migrations on first boot. ETV snapshots the database
  (`ersatztv.sqlite3.backup-*`), and we take a fresh backup before upgrading. Rollback =
  restore the backup + revert this commit.
- Floating `latest` may drift past tested versions; mitigated by CHANGELOG discipline.
- `/api/*` now requires the `X-Etv-Api-Key` header (26.8.0 breaking change), value in
  `api-secrets.json` inside the config folder — any scripted integration must be updated.
- Software transcoding bounds concurrent channel streams by CPU headroom. On the M1 Max:
  a couple of 1080p ETV transcodes plus one Plex software transcode run comfortably.

## Verification

- `docker compose config` sanity check; `docker compose up -d ersatztv` in `stacks/arr`.
- Container healthy, logs clean, channels intact (same channel ids/names).
- UI reachable at LAN `:8409` and tailnet `http://ersatztv:8409`.
- Health Check page shows the ffmpeg/software encoder detected.
- Stopwatch a Plex tune-in before/after; watch for "transcoding speed insufficient"
  warnings in logs.

## References

- [ErsatzTV Docker docs](https://ersatztv.org/docs/installation/docker/) — current image
  names, tmpfs sample, macOS Docker warning
- [ErsatzTV CHANGELOG](https://github.com/ErsatzTV/legacy/blob/main/CHANGELOG.md) —
  26.11.3 initial burst, 26.13.0 segment count, 26.14.0 audio drift, 26.8.0 API auth,
  0.8.7 legacy config path
- [ErsatzTV performance research](../research/ersatztv-performance.md) — full findings
  with sources
