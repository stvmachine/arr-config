# ADR-005: Kids channel gets separate weekday and weekend schedules

## Status

Accepted

## Context

- The Kids channel (ErsatzTV channel 10, playout 10) runs a single classic
  schedule (program schedule 10 "Kids") identical every day:
  - one Flood item at **05:00** over the "Kids" smart collection (episodes of
    Pocoyo, Bluey, Gabby's Dollhouse, Unicorn Academy, Blaze, Curious George,
    Robocar Poli, Paw Patrol, Tiny Chef, Minuscule, Lucas the Spider, Cars Toons)
    with the "Kids Fillers" fallback preset padding to the top of the hour,
  - one One item at **21:00** playing "Bedtime Lullabies ABC Kids",
  - dead air (`PlayoutGap`) from ~22:02 until 05:00.
- Requested change:
  - **Weekdays (Monday–Friday)**: kids content 05:00–08:30 and 16:00–21:00.
    The new part is the hard stop at 08:30 — nothing between 08:30 and 16:00
    (school hours).
  - **Weekends (Saturday–Sunday)**: keep the previous all-day shape (content
    from 05:00 to the 21:00 lullabies), but air only **repeats of what
    already played on weekdays**, with **animated movies in between**.
- Constraints discovered while designing against the ErsatzTV legacy
  (`ersatztv/legacy` v26.15.0) code:
  - The public JSON API has no playout/schedule CRUD (Blazor UI uses SignalR),
    so the change is a database-level configuration change plus a rebuild —
    the same pattern as the existing `ersatztv.sqlite3.backup-*` files in the
    config folder.
  - A classic playout supports **schedule alternates** per day-of-week
    (`ProgramScheduleAlternate`), selected once per build pass
    ("one whole day at a time; this is also how alternate schedules switch" —
    `PlayoutBuilder.BuildPlayoutItems`).
  - **Rerun collections** (`RerunCollection` + `RerunHistory`) track which media
    items have aired per playout: items typed `RerunFirstRun` premiere content
    and record it; items typed `RerunRerun` skip anything not yet aired, and
    degrade to the full collection when history is empty
    (`RerunHelper`, `RerunMediaCollectionEnumerator`).
  - Empty collections **fail the whole build** (`CheckForEmptyCollections` →
    "Unable to rebuild playout … has no valid items!"), and a `Duration` item
    with a zero duration desynchronizes the builder, so neither can serve as
    the 08:30 "stop" marker.
  - The scheduler queues a **Reset** build (wipe items, anchors, *and rerun
    history*, reseed) every night for playouts with a `DailyRebuildTime`
    (currently 23:00 on this playout). Nightly resets would keep weekend rerun
    filtering from ever remembering more than one weekday.
  - Playouts are only built **2 days ahead** by default
    (`playout.days_to_build`, and the XMLTV guide serves 2 days via
    `xmltv.days_to_build`). A Mon→Sun plan needs both raised to 7 — and it
    makes the weekend reruns deterministic: first-run history is recorded
    *while scheduling*, so a single week-long build pass makes Saturday a
    repeat of that same week's Monday–Friday by construction.

Full mechanics, the exact SQL, apply/verify/rollback steps:
[docs/kids-channel-schedule.md](../kids-channel-schedule.md)

## Decision

1. **Split the week with a schedule alternate.** The primary schedule
   (program schedule 10, "Kids") becomes the weekday schedule
   (**Monday–Friday**); a new "Kids Weekend" schedule is attached to playout 10
   via `ProgramScheduleAlternate` with `DaysOfWeek = ["Saturday","Sunday"]`.
   The playout's primary schedule is used on any day no alternate matches —
   so weekdays are Mon–Fri exactly, five days, no more, no less.
2. **Weekday blocks are Duration items, not Flood.** A Flood runs until the
   *next* fixed item; there is no primitive that stops it at 08:30. Duration
   items fit content into an exact window and then stop, so:
   - 05:00, duration 03:30:00, `TailMode=Offline`, rerun-first-run episodes →
     ends at exactly 08:30;
   - 16:00, duration 05:00:00, `TailMode=Offline` → ends at exactly 21:00;
   - the existing One item at 21:00 (lullabies) stays.
   `TailMode=Offline` leaves the channel off-air (a `PlayoutGap`) from 08:30 to
   16:00 and after the lullabies, exactly as the current overnight gap behaves.
   **No movies on weekdays by construction**: both blocks draw from the
   "Kids" smart collection (`type:show`), the fallback filler is "Kids Fillers"
   (`type:other_video`), and the lullabies is a single other-video — the
   "Animation" movie collection is referenced only by the weekend schedule.
3. **Weekday items run `RerunFirstRun` over a new rerun collection** backed by
   the existing "Kids" smart collection, with FirstRun/Rerun playback order
   `Shuffle`. This records everything that airs on weekdays.
4. **Weekend items run `RerunRerun` over the same rerun collection**, so
   weekends only play episodes that already aired on weekdays (full-collection
   fallback only if history is somehow empty). Movies come from the existing
   "Animation" smart collection (`type:movie AND genre:animation`) in
   interleaved Duration blocks: 2:00 of episodes, then one movie that fits the
   slot (1:50 ×3, 2:10 for the last so 121-min films still fit), four pairs per
   day, then a Flood tail that plays until the 21:00 lullabies. Bounded duration
   slots mean a movie can never cross 21:00.
5. **Plan the whole week, never reset daily.** Raise the build horizon
   (`playout.days_to_build` = 7) and the guide horizon
   (`xmltv.days_to_build` = 7), and set `DailyRebuildTime = NULL` on this
   playout. One rolling build pass plans Mon→Sun — weekday items record their
   airings into rerun history as they are scheduled, so the weekend blocks in
   the same pass are rerun-filtered against exactly that week's weekday
   content. The hourly `Continue` builds (startup + on the hour,
   `SchedulerService`) top up the tail of the horizon as days pass, without
   tearing down anything already planned.
6. Rebuild = cold DB edit: stop `ersatztv`, snapshot the database, apply the
   migration SQL, start the container; the startup `BuildPlayouts` pass rebuilds
   the playout and re-syncs the next-engine day files.

## Alternatives Considered

- **Flood + an "empty collection" fixed item at 08:30 as the stop marker**:
  rejected — `CheckForEmptyCollections` fails the entire build when any
  collection in the primary *or alternate* schedules has no items.
- **`Duration` item with `PlayoutDuration = 00:00:00` at 08:30**: rejected —
  on the second loop iteration `itemStartTime >= DurationFinish` sets
  `CurrentTime = hardStop`, silently skipping the rest of the build window.
- **One item with a tiny video at 08:30** (gap right after): rejected — still
  spills a few minutes of content past 08:30; Duration windows end exactly.
- **MultiCollection (Kids episodes + Animation movies) with shuffle on
  weekends**: rejected — no rerun filtering exists for multi-collection
  members, so weekends would premiere new episodes, violating "only content
  already displayed on the weekdays".
- **Keep the 23:00 nightly Reset**: rejected — `ResetPlayout` sets
  `RerunHelper.ClearHistory = true`, wiping rerun history nightly; Sunday
  reruns would have nothing to remember (Saturday's rerun items never write
  history, only RerunFirstRun items do).
- **Keep the 2-day build horizon**: rejected — Saturday would be planned by a
  Friday build against whatever history existed at that moment, and the Plex
  guide would only ever show two days; a full week is planned in one pass
  instead, making weekend reruns a repeat of the same week's weekdays by
  construction.
- **Do it through the web UI**: rejected for automation — playout/schedule
  editing is a Blazor/SignalR flow with no REST equivalent; scripted DB edits
  with backups match how this stack already manages ErsatzTV.

## Consequences

### Positive

- Weekdays (Mon–Fri): content 05:00–08:30 and 16:00–21:00, lullabies at
  21:00, dead air exactly in between and overnight — enforced by bounded
  duration windows, not by content coincidences.
- Weekends: all-day kids TV (05:00–21:00 + lullabies) with movies guaranteed
  spaced through the day; only weekday-aired episodes repeat.
- Rerun history degrades gracefully: empty history (fresh start) falls back to
  the full collection, never dead air.
- Movies cannot overrun the 21:00 lullabies (duration slots are capped).
- No playout downtime pattern change: same container restart as previous DB
  surgeries, hourly builds keep everything fresh.
- The whole week is planned in one rolling pass and visible in the Plex guide
  seven days out; weekend reruns are deterministic repeats of that same week's
  weekday episodes.

### Negative / Risks

- Weekday episode order changes from show-grouped shuffle (`ShuffleInOrder`) to
  flat shuffle: `RerunMediaCollectionEnumerator.Create` only supports
  Chronological/SeasonEpisode/Shuffle (default Random), and rerun items ignore
  the schedule item's own playback order. Episodes still mix across all 12
  shows; same-show runs become rarer.
- Movies longer than the last slot (2:10) never air on weekends. Currently that
  excludes exactly one film ("Belle", 121 min — which the 2:10 slot deliberately
  still fits); future acquisitions over 130 min would be skipped.
- `playout.days_to_build` and `xmltv.days_to_build` are **global** settings:
  all eight channels now plan a week ahead. Roughly 3–4× more `PlayoutItem`
  rows and a heavier first build after the change; steady-state hourly builds
  only top up the tail and stay cheap.
- The nightly playout reset is gone for this channel only: shuffle rotation
  now persists across days (steadier variety; no nightly reshuffle). Don't use
  the UI "Reset" button on this playout (it clears rerun history) — a plain
  rebuild/refresh is fine.
- DB surgery on a live app: the edit must happen with the container stopped
  (EF would otherwise race writes); rollback = restore the DB snapshot.
- Manual re-application needed if ErsatzTV migrations ever rename these tables
  (schema verified against v26.15.0).

## Verification

- `docker logs ersatztv` after restart: playout build for channel 10 without
  "Failed to schedule beyond" aborts or "has no valid items" errors.
- Weekday next-engine day file (`next/playouts/10/…`): episodes 05:00→08:30, a
  gap 08:30→16:00, episodes 16:00→21:00, lullabies 21:00→~22:02, gap overnight.
- Weekend day file: episode block from 05:00, movie, episodes, movie, … flood
  tail, lullabies at 21:00.
- `RerunHistory` rows for playout 10 grow as weekdays air.
- `PlayoutItem` rows for playout 10 span ~7 days ahead; the Plex guide shows
  a full week including the weekday off-air windows.

## References

- [Kids channel schedule specifics & runbook](../kids-channel-schedule.md) —
  exact rows, SQL, apply/verify/rollback
- ErsatzTV legacy source (v26.15.0):
  `ErsatzTV.Core/Scheduling/PlayoutBuilder.cs` (per-day passes, empty-collection
  check, enumerator wiring),
  `ErsatzTV.Core/Scheduling/PlayoutModeSchedulerDuration.cs` (duration fit +
  `TailMode.Offline`),
  `ErsatzTV.Infrastructure/Scheduling/RerunHelper.cs` /
  `RerunMediaCollectionEnumerator.cs` (first-run/rerun semantics),
  `ErsatzTV.Core/Scheduling/AlternateScheduleSelector.cs` (day-of-week matching),
  `ErsatzTV.Services/SchedulerService.cs` (hourly Continue builds, nightly
  Reset queueing),
  `ErsatzTV.Infrastructure/Data/Configurations/ProgramScheduleAlternateConfiguration.cs`
  (DaysOfWeek stored as JSON enum names, DaysOfMonth/MonthsOfYear as CSV ints)
- Existing stack conventions: `docs/adr/ADR-004-upgrade-ersatztv-image.md`,
  `ersatztv.sqlite3.backup-*` snapshots in `/config/ersatztv-config`
