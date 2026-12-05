# ErsatzTV Performance Research

Date: 2026-12-05
Question: How to make ErsatzTV channels start/stream faster, and is there a way to prefetch
the in-demand content for a channel when a user tunes in?

Context for this stack: Apple M1 Max, 64 GB RAM, Docker Desktop on macOS (arm64),
`jasongdove/ersatztv:latest` in Docker Compose (behind the `tailscale-ersatztv` sidecar,
see ADR-002), streaming to Plex at `http://ersatztv:8409` over the tailnet. Hardware
acceleration is not available in this setup (Docker on macOS — see TL;DR item 3 and the
migration notes), so the stack transcodes in software.

Labels: **[PRIMARY]** = official docs/changelog/source/maintainer; **[PLEX]** = Plex staff/forum;
**[COMMUNITY]** = Reddit/forums. Unverified items are flagged.

---

## TL;DR for this stack

1. **The image is stale** — `jasongdove/ersatztv:latest` is frozen at v26.3.0 (pushed
   2026-02-24; Docker Hub tag history). The maintained image is `ghcr.io/ersatztv/legacy`
   (v26.14.0, 2026-11-25). All recent tune-in improvements — including the 26.11.3 fix that
   sends the first 6 seconds immediately so Plex fills its buffer faster — are missing from
   ours.
   Sources: <https://ersatztv.org/docs/installation/docker/> (verified 2026-12-05),
   <https://github.com/ErsatzTV/legacy/blob/main/CHANGELOG.md>
2. **Put `/transcode` on tmpfs** (RAM) — official compose sample does this. **[PRIMARY]**
   Source: <https://ersatztv.org/docs/installation/docker/>
3. **Hardware accel — not applicable on this host.** ErsatzTV in Docker on macOS has no
   hardware acceleration path (the official docs list it as known broken there; Apple
   Silicon's media engine is not exposed to containers). Tuning therefore means software
   levers: profile matched to the library, initial segment count, idle behavior, and
   stream copy (items 4–5). The same applies to the Plex-side transcode, which 2026 Plex
   clients force for Live TV — it also runs in software in Docker on this Mac.
   Sources: <https://ersatztv.org/docs/installation/docker/>,
   <https://forums.plex.tv/t/2026-13-0-beta-1-forces-transcoding-on-live-tv/940196>
4. **Match the FFmpeg profile resolution/bitrate to the library** so no scale/pad happens;
   consider stream copy if the library is uniformly H.264/AAC. **[PRIMARY]**
   Source: <https://github.com/ErsatzTV/legacy/issues/1114>,
   <https://ersatztv.org/next-docs/how-to/stream-copy/>
5. **The prefetch idea: don't build it.** ErsatzTV already transcodes ~30s ahead of the
   schedule; the maintainer closed the "preload next content" request (#1989) as
   unnecessary. The native equivalent of a warm pipeline is
   **Channel → Idle Behavior → Keep Running** (trades continuous transcode for instant
   re-joins). Use it on your top 1–2 channels only, and cap
   `Work-Ahead HLS Segmenter Limit`. **[PRIMARY]**

---

## 1. Why tuning in / switching a channel is slow

The latency is the sum of serial steps, all documented:

1. **ErsatzTV only starts the transcode when a client requests the channel.** No standing
   process per channel unless configured. `StartDeadline = 30s` in
   `StartFFmpegSessionHandler.cs`. **[PRIMARY/source]**
   <https://github.com/ErsatzTV/legacy/blob/main/ErsatzTV.Application/Streaming/Commands/StartFFmpegSessionHandler.cs>
2. **It must produce N initial segments before returning the playlist** (blocks in
   `WaitForPlaylistSegments`). Tooltip: "Delays stream start until the specified number of
   (4-second) segments have been transcoded; a larger number will mean slower initial
   playback, but potentially less buffering." Default 3 in the next engine (was 4 in
   legacy; lowered in 26.13.0). **[PRIMARY]**
   <https://ersatztv.org/next-docs/reference/channel>,
   <https://github.com/ErsatzTV/legacy/blob/main/CHANGELOG.md>
3. **Cold ffmpeg start + seek into the middle of the current program** (a live channel is
   joined mid-item; ETV seeks and "works ahead"). **[PRIMARY]** (source above)
4. **After idle (default: Stop On Disconnect, 1 min in legacy / 90s in next), the pipeline
   is torn down** — the next tune-in pays the full cold start again. **[PRIMARY]**
   (source above + changelog "Idle Behavior" entry, 25.3.0)
5. **Plex adds its own transcode/buffer time.** Plex always receives MPEG-TS via the
   HDHomeRun emulation and transcodes for the client — maintainer, issue #1114. **[PRIMARY]**
   <https://github.com/ErsatzTV/legacy/issues/1114>

Community reports match: channel surfing is slow, staying on one channel is smooth
(<https://www.reddit.com/r/PleX/comments/1g0yxx8/ersatztv_is_absolutely_awesome/>);
boundary stalls (<https://www.reddit.com/r/PleX/comments/11jnmk2/custom_livetv_with_ersatztv/>);
"high work-ahead and initial segment count" not eliminating stutter
(<https://www.reddit.com/r/ErsatzTV/comments/1sgzpea/did_anyone_really_ever_get_this_to_work_flawlessly/>).
**[COMMUNITY]**

Community/maintainer-verified fixes: hardware acceleration on **both** ETV and Plex
(issue #1765: fixing Plex HW transcode "sped it up by about half", and a direct-stream
client was "completely instant" — Apple TV); lower initial segment count; Idle Behavior =
Keep Running. No single "make tune-in instant" switch exists.
<https://github.com/ErsatzTV/ErsatzTV/issues/1765> **[COMMUNITY, on the repo]**

## 2. Transcoding performance

### Image / hardware acceleration

- **The unified image is genuinely multi-arch and bundles the accel builds** (NVENC, VAAPI,
  QSV, and RKMPP on arm64 since 26.11.5); the `-arm64`/`-vaapi`/`-nvidia` tags are the
  deprecated ones. **[PRIMARY]**
  <https://github.com/ErsatzTV/legacy/blob/main/CHANGELOG.md>
- **ARM64 + VAAPI:** pass `--device /dev/dri`, pick VAAPI + driver + device in the FFmpeg
  profile, then run the built-in Health Check (a user confirms VAAPI detected on the
  unified image: issue #2051). Next-engine gotcha: VAAPI silently falls back to software
  unless **both** `vaapi_device` and `vaapi_driver` are set (next issue #246). **[PRIMARY]**
  <https://ersatztv.org/docs/installation/docker/>,
  <https://github.com/ErsatzTV/ErsatzTV/issues/2051>,
  <https://github.com/ErsatzTV/next/issues/246>
- **Rockchip ARM SoCs:** RKMPP supported in the arm64 image since 26.11.5; exact device
  nodes to pass through are not documented — verify with the health check. **[PRIMARY for
  support; device list unverified]**
- **Raspberry Pi:** V4L2M2M is dead — "FFmpeg Profiles with V4l2m2m hardware acceleration
  now use software encoding" (26.11.0). Plan for software or stream copy. **[PRIMARY]**
- **Jetson/ARM + NVIDIA:** needs the NVIDIA container runtime (deploy block in the docs
  compose sample). **[PRIMARY]**
- **How much it helps:** docs performance table shows ~80–100% CPU (software) vs ~10–20%
  (VAAPI) for 1080p60 HEVC→H.264 (docs mirror; indicative). Maintainer also recommends
  tmpfs for transcode and Thread Count = 1 when using HW accel (many HW encoders don't
  support threading) — issue #1461. **[PRIMARY]**
  <https://github.com/ErsatzTV/ErsatzTV/issues/1461>

### Avoiding transcode

- ETV **always normalizes by default** because Plex rejects mixed streams — "no ETV
  transcode at all" isn't supported; the levers are HW accel and stream copy. **[PRIMARY]**
  <https://github.com/ErsatzTV/legacy/issues/1114>
- **Stream copy** (26.11.0+): disable Normalize Video/Audio to copy H.264/HEVC +
  AAC/AC3/EAC3/MP3 instead of re-encoding. Caveats: no watermarks on copied video, codec
  changes at item boundaries can stutter/stop clients, and segment length follows the
  source keyframe interval (worse tune-in latency). **[PRIMARY]**
  <https://ersatztv.org/next-docs/how-to/stream-copy/>
- **Match the profile to the source** — a 1920×1080 profile on 720p source forces
  CPU scale+pad (#1114). **[PRIMARY]**

## 3. Streaming modes

**[PRIMARY]** <https://ersatztv.org/docs/channels/>

- MPEG-TS = a light wrapper over the HLS Segmenter mode, for HDHomeRun-style clients.
- **"The only channel streaming mode supported directly by Plex clients is MPEG-TS"** —
  <https://ersatztv.org/docs/clients/plex> — so for Plex the mode choice is already made;
  HLS Segmenter vs HLS Direct matters only for other IPTV clients.
- HLS Direct = no transcode, lower power, but no watermarks and client issues at program
  boundaries (maintainer: "a hack", #1467). **[PRIMARY]**
- **26.11.3 (missing from our image): MPEG-TS sends the first 6 seconds immediately
  (`-readrate_initial_burst 6`) "lets clients like Plex fill their buffer and start
  playback sooner"** — the single most relevant fix we're missing. **[PRIMARY]**
- 26.14.0 fixes MPEG-TS audio drift at item boundaries on Plex/VLC. **[PRIMARY]**
- Segment/buffer knobs: `HLS Segmenter Initial Segment Count` (lower = faster start),
  `HLS Segmenter Idle Timeout` (≥30s), `Work-Ahead HLS Segmenter Limit` (cap concurrent
  full-speed transcodes). **[PRIMARY]** (changelog 0.1.2/0.7.0/26.13.0)

## 4. The prefetch idea, evaluated

**Verdict: not natively supported, and unnecessary by design — ETV already works ahead.**
The native "warm pipeline" equivalent is `Idle Behavior = Keep Running`.

- ETV transcodes **on demand** (the only Transcode Mode value is On Demand; setting
  disabled). No pre-transcode mode exists. **[PRIMARY]** (changelog 25.3.0)
- **ETV already works ahead ~30s**: it starts transcoding 30 seconds before an item is due,
  and can run at max speed for 3 minutes before throttling to realtime (maintainer comment
  in #1989 + changelog). **[PRIMARY]**
- The exact feature request — "Preload Next Video File Based on Upcoming Schedule" — was
  **closed as not needed** and moved to the Fider tracker (2025-09-11).
  <https://github.com/ErsatzTV/legacy/issues/1989> **[PRIMARY]**. Whether a newer
  prefetch/pre-cache request exists on Fider could not be verified (tracker no longer
  exposes a public API) — **unverified**.
- **Yes, ETV stops transcoding when nobody watches** (default Stop On Disconnect after the
  idle timeout). `Idle Behavior = Keep Running` per channel disables that — the channel's
  ffmpeg stays hot, so every join is instant. Cost: continuous transcode per kept-hot
  channel; cap with `Work-Ahead HLS Segmenter Limit` and use it only on your top 1–2
  channels. Next-engine equivalent: `session.idle_timeout_seconds: 0` in a channel config
  overlay. **[PRIMARY]** (source + <https://ersatztv.org/next-docs/reference/channel>)
- Reverse-proxy/segment caching cannot help a cold tune-in: live segments are
  timeline-unique and generated after the request. **(architectural reasoning; no source
  claims otherwise — unverified negative.)**
- Comparables: Tunarr always transcodes and has no pre-warm either
  (<https://github.com/chrisbenincasa/tunarr/discussions/532>); DizqueTV/xteve have the same
  per-session model. The architecture the idea describes (explicit pre-transcode +
  play-queue prefetch) exists only in VOD-oriented projects like Ister
  (<https://ister.app/development/server/transcoding>), not in any Plex live-TV generator,
  because a live channel's position is only known at request time. **[PRIMARY for Tunarr/
  Ister docs; DizqueTV/xteve comparison unverified]**

## 5. Plex-side factors

- Plex pulls MPEG-TS via HDHR emulation and transcodes for the client — no "Play as HLS"
  toggle, no plugin. **[PRIMARY]** (#1114)
- **2025–2026 regression: current Plex clients force Live TV transcoding** (Fire TV, Tizen,
  and 2026.13.0 beta), so "force Direct Play" is largely gone; Plex staff are "investigating
  a force direct play preference which will be disabled by default." → put HW accel on the
  **Plex server**. **[PLEX]**
  <https://forums.plex.tv/t/2026-13-0-beta-1-forces-transcoding-on-live-tv/940196>,
  <https://forums.plex.tv/t/regression-new-fire-tv-app-forces-hdhomerun-live-tv-transcoding-instead-of-direct-stream/940433>,
  <https://forums.plex.tv/t/bug-report-plex-for-samsung-tizen-forces-video-transcode-for-all-live-tv/939676>
- Plex transcodes "remote"-classified streams: check Dashboard → Show Details = Local; keep
  remote quality = Original. **[PLEX]** <https://forums.plex.tv/t/why-does-plex-transcode-live-tv-dvr/716625>
- **Tailscale-specific effect: unverified** (no ETV/Plex+Tailscale sources found). WireGuard
  overhead is small, but ensure a **direct (non-DERP) path** and keep channel bitrate within
  tailnet throughput (#1765: "be absolutely certain that you're able to sustain the bitrate
  it's trying to push"). **[COMMUNITY reasoning]**

## 6. Official performance checklist

1. Use the maintained image `ghcr.io/ersatztv/legacy` (verified against the docs 2026-12-05).
2. `tmpfs: - /transcode` (RAM for transcode files).
3. Enable HW accel per FFmpeg profile; verify with Health Checks.
4. Match profile resolution/bitrate to the library.
5. Thread Count = 1 when using HW accel (#1461).
6. Consider stream copy for uniform H.264/AAC libraries.
7. Tune Initial Segment Count (2–3 for faster start) and Work-Ahead Limit.
8. `Idle Behavior = Keep Running` on top channels only.
9. Watch for "transcoding speed insufficient" warnings (26.3.0+).
10. Use Troubleshoot Playback / Upload Results (<https://ersatztv.org/docs/troubleshooting>).
11. Disable debug logging in normal operation (low-impact, not benchmarked).

## Migration notes for our compose entry

- `ghcr.io/ersatztv/legacy` is the replacement for `jasongdove/ersatztv:latest`
  (docs compose sample: <https://ersatztv.org/docs/installation/docker/>).
- Config mount: the official sample now maps config to `/config`. Per changelog 0.8.7 the
  old `/root/.local/share/ersatztv` path is still detected, so the existing
  `/config/ersatztv-config:/root/.local/share/ersatztv` mount keeps working — migrating the
  mount to `/config` is optional. **[reported by research, changelog not re-verified]**
- Add `tmpfs: - /transcode` to the service. **[PRIMARY]**
- **No GPU passthrough on this host:** Docker Desktop on macOS gives containers no GPU
  device, and the official docs state ErsatzTV in Docker on macOS is unsupported with
  hardware acceleration known broken — every acceleration option in §2a is unusable here.
  The M1 Max handles software x264 comfortably for a couple of concurrent 1080p streams;
  rely on the software levers instead (profile matching, initial segment count, idle
  behavior, stream copy). **[PRIMARY]**
