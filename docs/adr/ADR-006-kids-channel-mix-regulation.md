# ADR-006: Kids channel content mix — regulated Bluey, named-show showcase

## Status

Accepted (applied 2026-12-07, together with the previously designed but unapplied
ADR-005 migration)

## Context

- After ADR-005's design was accepted but before its SQL was ever applied, the
  Kids channel (ErsatzTV channel/playout 10) still ran the old shape: a single
  all-day Flood (05:00–21:00) over smart collection 11 "Kids" — 14 shows, 433
  episodes — plus the 21:00 lullabies.
- **Bluey dominated by construction**: 144 of 433 episode slots (~33% of guide
  entries, ~33 episodes/day, ~17.5h of content). In the current 2-day build,
  Bluey took 67 of 205 items; Gabby's Dollhouse aired **once**, Tiny Chef three
  times. Flat shuffle has no per-show weighting — pool size *is* the share.
- Requested: "regulate the amount of Bluey" and display **Tayo the Little Bus,
  Gabby's Dollhouse, Octonauts, The Tiny Chef Show**. Library check: Tayo
  (26 eps) and Octonauts (10 eps) were in the library but **missing from the
  collection query**; Gabby (4 eps) and Tiny Chef (8 eps) were in the query but
  drowned out.
- Decision input requested from the community and a two-seat model council:
  - **GitHub `ErsatzTV/legacy` #887** ("balanced shuffle for tvshows — prevent
    shows with more episodes dominating") is this exact problem. The maintainer's
    answer: **Fill With Group Mode** (#1534) — every show in a collection gets
    equal time. Verified in source: each *execution* of a group-filled
    Duration/Multiple item plays ONE show, then advances; with once-daily
    blocks that means a **featured-show day every ~13–14 days** per show.
  - **Marathon playback order** (#2400) — "N episodes per show, then switch" —
    verified in source to be silently ignored inside rerun collections
    (`RerunMediaCollectionEnumerator.Create` supports only
    Chronological/SeasonEpisode/Shuffle; everything else degrades to
    Randomized).
  - A community fork adds true per-show weights; rejected — switching images
    for one channel's mix is not worth diverging from upstream.
  - Both council seats independently rejected the featured-day rotation for a
    toddler channel (3.5–5h mono-show blocks; micro-libraries loop — Lucas the
    Spider has ~30 min of content and would repeat ~7×; feast/famine rhythm) and
    converged on **time-capped blocks + a showcase floor**.
- Hard constraint carried over from ADR-005: weekends air **only repeats of
  what already played on weekdays** (rerun collections). Group mode and rerun
  items are mutually exclusive (rerun items are force-reset to
  `FillWithGroupMode.None`), so **any balancing mechanism and the rerun
  invariant cannot coexist** — this is a fork, not a dial. The rerun invariant
  stands (it was ADR-005's explicit user requirement); Bluey is regulated with
  bounded blocks instead.

## Decision

Applied together with ADR-005 in one migration (v2 SQL in
[docs/kids-channel-schedule.md](../kids-channel-schedule.md)):

1. **Bluey leaves the variety pool.** Smart collection 11 "Kids" drops
   `title:bluey` and gains `title:tayo` + `title:octonauts` → 13 shows,
   325 episodes. The existing smart collection 10 "Bluey" backs a new
   **rerun collection 2 "Bluey Rerun"**, first-run and rerun order Shuffle.
2. **Bluey is capped at two 30-minute blocks/day, every day, at fixed times**
   (weekdays 05:00 and 17:00; weekend 05:00 anchor plus one dynamic
   ~30-min block partitioned mid-chain). Dose: ~8 episodes/day (~6% of
   airtime, **~17% of guide entries** — recorded honestly, down from ~33/day)
   at predictable clock times; the 144-episode pool cycles every ~18 days.
3. **A daily "showcase" block guarantees the named short-run shows.** New
   smart collection 13 "Kids Showcase" (`Gabby + Tiny Chef + Octonauts`,
   22 eps) backs rerun collection 3. Weekdays: fixed 07:00–07:30
   (RerunFirstRun); weekends: dynamic ~05:30 right after the Bluey anchor
   (RerunRerun). Gabby/Octonauts/Tiny Chef also stay in the variety pool, so
   they get stochastic airings *plus* a deterministic floor. (Council dissent
   recorded: one seat considered the showcase optional maintenance surface;
   overruled on explicit-request grounds, with its failure modes converted
   into hard verification checks.)
4. **Weekday windows are all fixed-start Duration blocks** (TailMode=Offline,
   Kids-Fillers fallback padding): 05:00 Bluey · 05:30 variety · 07:00
   showcase · 07:30 variety → 08:30 off-air (school hours) · 16:00 variety ·
   17:00 Bluey · 17:30 variety → 21:00 lullabies.
5. **The weekend chain keeps ADR-005's exact bounded geometry** — never add to
   a dynamic chain, only partition it: the opening 2:00 episode block becomes
   0:30 Bluey + 0:30 showcase + 1:00 variety, and pair 3's 2:00 episode slot
   becomes 1:30 variety + 0:30 Bluey. Bounded blocks still total **15:40**
   (worst-case finish 20:40, flood tail, lullabies 21:00 — no overrun is
   possible). All post-anchor items stay dynamic (fixed items mid-chain get
   skipped when the chain runs late — the reason ADR-005 avoided them, and the
   reason the council's "fixed 07:00 weekend showcase" ruling was overridden).
6. All new items carry `PreferredAudioLanguageCode='spa'` (matches the
   existing item 13); movie items stay as ADR-005 wrote them.

## Alternatives Considered

- **Fill With Group Mode (equal airtime, featured-day rotation)** — rejected:
  the maintainer's fix for this complaint, but (a) mutually exclusive with the
  rerun invariant that ADR-005's weekends require; (b) featured days are
  3.5–5h of one show — the dominance the parents complained about, rotated;
  (c) micro-libraries (Lucas ~30 min, Cars Toons ~42 min) loop visibly on
  their featured days; (d) toddlers do better with a steady daily dose than a
  fortnightly binge. Both council seats rejected it independently.
- **Marathon playback order (N-per-show smooth rotation)** — rejected: silently
  degrades to Randomized inside rerun collections (source-verified), so it
  cannot coexist with the weekend invariant; without reruns it would work but
  still costs the invariant.
- **Pool trim (episode-level query, e.g. Bluey Season 1 only)** — rejected:
  episode-level pools inside rerun collections are untested, mixing
  `type:show` and `type:episode` clauses in one smart collection is fragile
  against the Lucene parser, and it only halves the dominance instead of
  capping it.
- **Weighted-shuffle community fork** — rejected: image divergence from
  upstream for one channel's mix.
- **Remove Bluey entirely** — rejected: overcorrection; the parents asked to
  regulate, not ban.
- **Council's fixed 07:00 showcase on weekends / 20:30 wind-down blocks** —
  overridden: fixed items mid-dynamic-chain are unsafe (skip/late hazards) and
  the council's weekend geometry didn't fit its own 21:00 wall; the partition
  design needs no extra "firewall" block. The wind-down concept is unrequested
  scope; recorded here as a trivially-addable future block if wanted.

## Consequences

### Positive

- Bluey: ~33 eps/day → ~8 eps/day at predictable times, week and weekend
  alike; every other show's rotation roughly doubles.
- Tayo and Octonauts join the variety pool (26 + 10 eps); Gabby, Octonauts
  and Tiny Chef additionally get a guaranteed daily showcase slot.
- ADR-005's weekend invariant is preserved for *all* content, Bluey and
  showcase included (they are rerun-typed with their own collections).
- Weekend chain geometry is byte-identical in total duration to ADR-005's
  (15:40 bounded) — no new overrun risk.

### Negative / Risks

- **Dominance transfers, doesn't vanish**: with Bluey capped, Blaze is the
  biggest variety show (~16% of slots, ~27% of variety airtime — ~2.3h/day),
  then Pocoyo. **Review trigger**: if any single show exceeds ~20% of guide
  entries or the parents report dominance, apply the same block pattern
  (first documented knob: drop the 17:00 Bluey block for a one-block dose).
- Sub-minute off-air blips (~0–49s) can appear where a 30-min Bluey block ends
  against a fixed successor (4 × ~7:18 min episodes ≈ 29:12; no filler is
  short enough to pad the remainder). Accepted: ErsatzTV never truncates
  mid-episode, and truncation would be worse than a 49s blip.
- Three rerun collections now exist for this playout; the UI "Reset" button
  (or restoring a nightly reset) wipes their history and weekends degrade to
  full-collection rotation for one week. Prohibition already documented in the
  runbook; ADR-006 adds the showcase to it.
- Gabby's 4-episode library caps her showcase frequency (~1 slot per ~5–6
  showcase days); the durable fix is acquiring more episodes in Sonarr, not
  more scheduling.

## Verification

- Build logs clean after restart (no "has no valid items", no "Failed to
  schedule beyond"), and `PlayoutBuildStatus.Success = 1` for playout 10.
- **Clearing playout build state must include the anchor-child tables**
  (`ScheduleItemsEnumeratorState`, `CollectionEnumeratorState`,
  `PlayoutScheduleItemFillGroupIndex`): the original ADR-005 delete list
  missed them, and the first rebuild failed with `UNIQUE constraint failed:
  ScheduleItemsEnumeratorState.PlayoutAnchorPlayoutId` — a latent bug that
  only surfaced because v1 had never been applied. Fixed during the 2026-12-07
  apply; the runbook's step 8 and pre-start verification now cover it.
- Weekday day file: Bluey 05:00–05:30, variety, showcase (Gabby/Octonauts/
  Tiny Chef) 07:00–07:30, variety, off-air 08:30–16:00, variety 16:00,
  Bluey 17:00–17:30, variety, lullabies 21:00.
- Weekend day file: Bluey 05:00, showcase ~05:30, movie/episode chain ending
  ≤ 20:40, flood tail, lullabies 21:00; **no item crosses 21:00**.
- Airtime audit over the built week: Bluey ≈ 1h/day; Tayo, Octonauts, Gabby
  and Tiny Chef all present.
- `RerunHistory` grows on weekdays; weekend items are a subset of weekday
  airings.

## References

- [Kids channel schedule specifics & runbook (v2 SQL)](../kids-channel-schedule.md)
- [ADR-005](ADR-005-kids-channel-weekday-weekend-schedule.md) — the
  weekday/weekend architecture this rides on
- ErsatzTV/legacy #887 (balanced shuffle request) and #1534 (Fill With Group
  Mode) — the maintainer's own treatment of "more episodes dominating"
- ErsatzTV/legacy #2400 — Marathon playback order
- ErsatzTV legacy source, verified: `RerunMediaCollectionEnumerator.Create`
  (order support + silent Randomized fallback), `PlayoutBuilder` (group-fill
  fake collections, force-reset on rerun items), `FillWithGroupMode` /
  `TailMode` / `CollectionType` / `PlaybackOrder` enums

## Addendum (2026-12-07, applied same day as v3)

Content acquired from ABC iview (`scripts/iview/`) extended both decisions:

1. **Variety pool grows to 20 shows**: Supertato (102), Rafi The Wishing
   Wizard (50), City Island (40), Flower and Flour (39), The Adventures of
   Paddington (31 — iview's "series 0" pool split by house-code batch into
   production Seasons 2/3/4, verified against Paramount+/TVmaze; numbering
   frozen in `scripts/iview/paddington_map.json`), Knee High Spies (20)
   joined smart collection 11 in the first iview batch; SuperKitties (96,
   both iview series) and Santiago of the Seas (80, both series) joined in
   the second — scoped to the **last iview season of each** (SuperKitties
   series 2 + the previously-acquired Christmas special = 47 eps; Santiago
   series 2 + its Christmas special = 44 eps; suffix-ranked numbering frozen
   in `scripts/iview/superkitties_map.json` / `santiago_map.json`). The
   Iron Man Christmas special remains library-only, seasonal content.
2. **Lucas the Spider left the rotation** (v3.1): its 32 one-minute
   episodes were the only content small enough to fit Duration-window
   remainders, so every window tail drained into Lucas streaks (measured
   consecutive runs of 8 and 9 in the built plan). Removed from the
   variety pool; the show stays in the library for on-demand viewing.
   General lesson recorded: micro-content in a Duration pool clusters at
   window tails — keep such content out of scheduled pools.
2. **The 21:00 bedtime slot became a mix** (explicit user preference):
   a 65-minute Duration window over a new "Kids Bedtime Mix" collection —
   the Kids Bedtime library *excluding* the pinned long video — airing
   BeddyByes, the Indigenous lullaby clips (Gurtha Nharana, Piki, Ninganah,
   Marringa, Tjitji) and the Bing / Guess How Much I Love You bedtime
   episodes. The long "Bedtime Lullabies ABC Kids" video remains in the
   library for on-demand viewing but no longer owns the slot. The slot is
   rerun-typed (collection 4), preserving the weekend-replay invariant for
   bedtime content as well.
3. **Local-library scan trigger discovered and documented**: ErsatzTV scans
   when `LastScan + scanner.library_refresh_interval` elapses, and a
   container start queues a scan pass — so backdating `LibraryPath.LastScan`
   with the container stopped forces an immediate scan on restart. This is
   the documented way to ingest newly downloaded media without waiting out
   the 6-hour cycle or clicking the UI.
