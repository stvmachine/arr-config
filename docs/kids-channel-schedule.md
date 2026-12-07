# Kids Channel Schedule — Implementation Specifics & Runbook

Companion to [ADR-005](adr/ADR-005-kids-channel-weekday-weekend-schedule.md).
Everything here refers to ErsatzTV legacy **v26.15.0** (`ersatztv/legacy` image,
arr stack). The channel schedule is *runtime state in ErsatzTV's SQLite
database*, not anything in this repo's compose files — hence this runbook.

## Target schedule

| | Weekdays (Mon–Fri) | Weekends (Sat–Sun) |
|---|---|---|
| 05:00 | kids episodes (premieres) | rerun episodes |
| 08:30 | **off-air** | episode/movie blocks continue |
| 16:00 | kids episodes (premieres) | *(continues)* |
| 21:00 | Bedtime Lullabies (One item, unchanged) | Bedtime Lullabies (same) |
| ~22:02 | off-air until 05:00 | off-air until 05:00 |

- Weekday boundaries are exact: blocks are *Duration* items, which only
  schedule episodes that fit inside the window and then stop.
- **Weekdays are episodes-only, no movies**: every weekday item draws from
  the "Kids" smart collection (`type:show AND (title:pocoyo OR …)`) — the
  only other weekday sources are the "Kids Fillers" fallback
  (`type:other_video`, the same short padding videos that already air today)
  and the lullabies video. The "Animation" movie collection is referenced
  solely by weekend items 18/20/22/24.
- **Playout planned a full week ahead, never reset daily**: the build
  horizon (`playout.days_to_build`, default 2) and the XMLTV guide horizon
  (`xmltv.days_to_build`, default 2) are both raised to **7**, so one rolling
  Continue build plans Mon→Sun atomically; the nightly reset is removed
  (`DailyRebuildTime = NULL`) so the planned week is never torn down
  mid-week.
- Day-by-day the week rolls forward: startup and on-the-hour Continue builds
  only top up the tail of the horizon.
- Weekend episode content is **only episodes that already aired on weekdays**
  (rerun-filtered); animated movies from the "Animation" smart collection are
  interleaved: 2:00 episodes → movie → 2:00 episodes → movie … four pairs, then
  a rerun flood until the lullabies.
- "Animation" = smart collection 3: `type:movie AND genre:animation`
  (87–121 min per the current library; the last movie slot is 2:10 so the
  121-min film still fits; anything >130 min would never air).

## Current state (before migration)

Database: `/config/ersatztv-config/ersatztv.sqlite3` (host path; container path
`/root/.local/share/ersatztv`). Host TZ is AEDT; `ProgramScheduleItem.StartTime`
values are local wall-clock times.

| Object | Value |
|---|---|
| Channel / playout | 10 / 10, classic schedule kind (1), seed 474872523 |
| Playout `DailyRebuildTime` | `23:00:00` (nightly full **Reset** — wipes rerun history!) |
| Build / guide horizon | `playout.days_to_build` and `xmltv.days_to_build` unset → both default to **2 days** |
| Program schedule 10 "Kids" | item 13: Flood @05:00, smart collection 11 "Kids", `PlaybackOrder=4` (ShuffleInOrder), fallback filler 1, preferred audio `spa`; item 14: One @21:00, search `type:other_video AND title:"bedtime lullabies"` |
| Smart collections | 11 "Kids" (12 shows), 12 "Kids Fillers", 3 "Animation" (movies) |
| Filler preset 1 | "Kids Fillers" → smart collection 12 |
| Alternates / rerun collections / multi collections | none |

Result today: episodes 05:00–21:00, filler padding to 21:00, lullabies
21:00–~22:02, dead air overnight. Same every day.

## Why these mechanisms (source-verified)

- **Per-day schedule switching**: `PlayoutBuilder.BuildPlayoutItems` builds one
  local day per pass; `AlternateScheduleSelector.GetScheduleForDate` picks an
  alternate by `DaysOfWeek` (ordered by `Index`) or falls back to the playout's
  primary schedule. Here the alternate matches only Saturday and Sunday, so
  the primary "Kids" schedule covers every unmatched day — **Monday, Tuesday,
  Wednesday, Thursday, Friday**, exactly.
- **Rerun filtering**: schedule items with `CollectionType=7` (`RerunFirstRun`)
  play not-yet-aired items and record each airing in `RerunHistory`
  (per playout + rerun collection). `CollectionType=8` (`RerunRerun`) skips
  anything not in history; empty history → no skipping (plays everything).
  Once every item has aired, first-run items also degrade to plain rotation,
  so weekdays never go dark. Both orders come from the rerun collection row,
  and only Chronological/SeasonEpisode/Shuffle are honored there — we use
  `Shuffle` (3).
- **Exact blocks / off-air gaps**: `PlayoutModeSchedulerDuration` only
  schedules items that fit before `itemStart + PlayoutDuration`.
  `TailMode=Offline` then jumps `CurrentTime` to the block's end without
  content; the next fixed item (16:00 / the lullabies / next day 05:00) turns
  the remainder into a `PlayoutGap` — dead air, shown as off-air in Plex.
  `TailMode=None` on the weekend interleave blocks means "continue with the
  next block immediately", so the weekend flows without gaps.
- **Movie overrun safety**: every weekend block ends at or before its
  `DurationFinish`; four pairs (2:00 + 1:50, last movie 2:10) end by 20:40 at
  the latest, so no movie can cross the 21:00 lullabies. A Flood tail (which
  always stops before the next fixed item) absorbs the rest of the evening.
- **Why not an "empty" stop item / Duration 0**: any collection with zero valid
  items fails the whole build (`CheckForEmptyCollections`); a zero-duration
  item makes the builder jump `CurrentTime` to the build horizon. Rejected in
  the ADR.
- **Rebuild cadence**: `SchedulerService` queues `Continue` builds at startup
  and hourly; playouts with a `DailyRebuildTime` additionally get a nightly
  `Reset` (items, anchors *and rerun history* wiped). We keep this
  playout out of the nightly reset and raise the horizon to a full week; the
  rolling Continue builds then plan Mon→Sun without ever tearing down
  mid-week.
- **Why the week horizon makes reruns work**: the builder records first-run
  history *while it schedules* (`RerunMediaCollectionEnumerator.MoveNext` →
  `AddToHistory`; `RerunHelper` is a scoped, per-build service). With a 7-day
  build, Saturday's `RerunRerun` blocks are filtered against the episodes the
  *same build pass* just scheduled for Mon–Fri — the weekend replays its own
  week, not whatever happened to linger in a stale history table.

## Migration SQL

Save as `kids-schedule.sql` and apply with the container stopped (full
procedure below). Ids are chosen above the current `sqlite_sequence` values
(ProgramSchedule → 10, ProgramScheduleItem → 14), so future UI-created rows
won't collide.

```sql
BEGIN;

-- 1. Rerun collection over the existing "Kids" smart collection (11)
INSERT INTO RerunCollection
  (Id, Name, CollectionType, SmartCollectionId, FirstRunPlaybackOrder, RerunPlaybackOrder)
VALUES
  (1, 'Kids Rerun', 5, 11, 3, 3);   -- 5 = SmartCollection; 3 = Shuffle

-- 2. Weekday schedule 10 "Kids": morning block 05:00-08:30
--    (convert item 13 from Flood@05:00 to Duration)
DELETE FROM ProgramScheduleFloodItem WHERE Id = 13;
UPDATE ProgramScheduleItem SET
  "Index" = 0,
  CollectionType = 7,               -- RerunFirstRun (premieres + records history)
  RerunCollectionId = 1,
  SmartCollectionId = NULL,
  StartTime = '05:00:00',
  PlaybackOrder = 3,                -- informational only for rerun items
  FallbackFillerId = 1,             -- Kids Fillers pads up to 08:30
  PreferredAudioLanguageCode = 'spa'
WHERE Id = 13;
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (13, '03:30:00', 1, 20);     -- TailMode 1 = Offline -> off-air at 08:30

-- 3. Weekday afternoon block 16:00-21:00 (new item)
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES
  (15, 10, 1, 7, 1, '16:00:00', 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (15, '05:00:00', 1, 20);

-- 4. Bedtime lullabies One item (14) stays as-is; renumber to last
UPDATE ProgramScheduleItem SET "Index" = 2 WHERE Id = 14;

-- 5. Weekend schedule
INSERT INTO ProgramSchedule
  (Id, Name, FixedStartTimeBehavior, KeepMultiPartEpisodesTogether,
   RandomStartPoint, ShuffleScheduleItems, TreatCollectionsAsShows)
VALUES (11, 'Kids Weekend', 0, 0, 0, 0, 0);

-- 5a. 05:00 rerun block (fixed start)
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, PreferredAudioLanguageCode)
VALUES (17, 11, 0, 8, 1, '05:00:00', 3, 0, 0, 0, 0, 0, 'spa');  -- 8 = RerunRerun
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (17, '02:00:00', 0, 20);     -- TailMode 0 = None -> flow into next block

-- 5b. movie / episode pairs (dynamic start = right after previous block)
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, SmartCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups, MarathonShuffleItems)
VALUES (18, 11, 1, 5, 3, NULL, 3, 0, 0, 0, 0, 0);                -- Animation movies
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (18, '01:50:00', 0, 5);

INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, PreferredAudioLanguageCode)
VALUES (19, 11, 2, 8, 1, NULL, 3, 0, 0, 0, 0, 0, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (19, '02:00:00', 0, 20);

INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, SmartCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups, MarathonShuffleItems)
VALUES (20, 11, 3, 5, 3, NULL, 3, 0, 0, 0, 0, 0);
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (20, '01:50:00', 0, 5);

INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, PreferredAudioLanguageCode)
VALUES (21, 11, 4, 8, 1, NULL, 3, 0, 0, 0, 0, 0, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (21, '02:00:00', 0, 20);

INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, SmartCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups, MarathonShuffleItems)
VALUES (22, 11, 5, 5, 3, NULL, 3, 0, 0, 0, 0, 0);
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (22, '01:50:00', 0, 5);

INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, PreferredAudioLanguageCode)
VALUES (23, 11, 6, 8, 1, NULL, 3, 0, 0, 0, 0, 0, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (23, '02:00:00', 0, 20);

-- last movie slot is 2:10 so 121-min films (e.g. Belle) still fit;
-- worst-case finish 20:40, safely before the 21:00 lullabies
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, SmartCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups, MarathonShuffleItems)
VALUES (24, 11, 7, 5, 3, NULL, 3, 0, 0, 0, 0, 0);
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (24, '02:10:00', 0, 5);

-- 5c. flood tail: reruns + Kids Fillers fallback until the 21:00 lullabies
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES (25, 11, 8, 8, 1, NULL, 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleFloodItem (Id) VALUES (25);

-- 5d. weekend lullabies (same search string as item 14 => same collection key)
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, StartTime, PlaybackOrder,
   GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, SearchQuery, SearchTitle)
VALUES (26, 11, 9, 9, '21:00:00', 1, 0, 0, 0, 0, 0,
        'type:other_video AND title:"bedtime lullabies"', 'Bedtime');
INSERT INTO ProgramScheduleOneItem (Id) VALUES (26);

-- 6. Attach the weekend schedule to playout 10 for Sat/Sun.
--    DaysOfWeek is JSON enum names; DaysOfMonth / MonthsOfYear are CSV ints
--    (EF value converters in ProgramScheduleAlternateConfiguration.cs).
INSERT INTO ProgramScheduleAlternate
  (Id, PlayoutId, ProgramScheduleId, "Index", DaysOfWeek, DaysOfMonth, MonthsOfYear,
   LimitToDateRange, StartDay, StartMonth, EndDay, EndMonth)
VALUES
  (1, 10, 11, 0, '["Saturday","Sunday"]',
   '1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31',
   '1,2,3,4,5,6,7,8,9,10,11,12',
   0, 0, 0, 0, 0);

-- 7. Opt out of the nightly Reset build (it wipes rerun history).
--    Hourly/startup Continue builds keep the playout topped up.
UPDATE Playout SET DailyRebuildTime = NULL WHERE Id = 10;

-- 8. Plan the playout a full week ahead (defaults are 2 when unset).
--    playout.days_to_build: how far ahead items are scheduled (all playouts,
--    global setting); xmltv.days_to_build: how many days the guide serves.
--    INSERT OR REPLACE is safe: ConfigElement has a unique index on Key.
INSERT OR REPLACE INTO ConfigElement (Key, Value) VALUES ('playout.days_to_build',  '7');
INSERT OR REPLACE INTO ConfigElement (Key, Value) VALUES ('xmltv.days_to_build', '7');

-- 9. Reset playout 10's build state (same rows the UI "reset" clears),
--    so the next build starts fresh under the new structure.
DELETE FROM PlayoutItem  WHERE PlayoutId = 10;
DELETE FROM PlayoutGap   WHERE PlayoutId = 10;
DELETE FROM PlayoutAnchor WHERE PlayoutId = 10;
DELETE FROM PlayoutProgramScheduleAnchor WHERE PlayoutId = 10;
DELETE FROM RerunHistory WHERE PlayoutId = 10;

COMMIT;
```

## Apply

```bash
# 1. stop the app (edits must not race EF)
docker stop ersatztv

# 2. cold backup (same naming pattern as the existing snapshots)
sudo cp /config/ersatztv-config/ersatztv.sqlite3 \
        /config/ersatztv-config/ersatztv.sqlite3.backup-before-kids-schedule-$(date +%Y%m%d-%H%M%S)
# if /config is not writable from your shell, use:
#   docker run --rm -v /config/ersatztv-config:/c alpine sh -c \
#     'cp /c/ersatztv.sqlite3 "/c/ersatztv.sqlite3.backup-before-kids-schedule-$(date +%Y%m%d-%H%M%S)"'

# 3. apply (the script is one-shot: re-running against an already-migrated
#    database fails with UNIQUE constraint errors; state stays correct)
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 < kids-schedule.sql

# 4. restart; the startup build pass rebuilds the playout and day files
docker start ersatztv
```

Note: if this is applied mid-weekday, the channel is immediately off-air until
16:00 that day (the morning block already passed). First weekend airing starts
on the upcoming Saturday; weekend reruns only "know" episodes that aired on
weekdays *after* this change.

## Verify

```bash
# build ran clean — expect "Building playout …" per day and the
# "Playout has been updated for channel 10" line; NO "Unable to rebuild playout",
# NO "Failed to schedule beyond", NO "has no valid items"
docker logs ersatztv --since 15m 2>&1 | grep -iE "channel 10|playout" | tail -20

# structure sanity
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 \
  "SELECT Id, ProgramScheduleId, \"Index\", CollectionType, RerunCollectionId, SmartCollectionId, StartTime
     FROM ProgramScheduleItem WHERE ProgramScheduleId IN (10, 11) ORDER BY ProgramScheduleId, \"Index\";"
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 \
  "SELECT PlayoutId, ProgramScheduleId, DaysOfWeek FROM ProgramScheduleAlternate;"

# rerun history accumulates as weekdays air (count should grow over the week)
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 \
  "SELECT COUNT(*) FROM RerunHistory WHERE PlayoutId = 10;"

# week horizon: items for playout 10 should span ~7 days ahead
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 \
  "SELECT MIN(datetime(Start)), MAX(datetime(Finish)) FROM PlayoutItem WHERE PlayoutId = 10;"
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 \
  "SELECT Key, Value FROM ConfigElement WHERE Key LIKE '%days_to_build';"
```

Day files (`/config/ersatztv-config/next/playouts/10/<build>/<start>_<end>.json`,
one file per playout day; the boundary follows the schedule's first fixed
start time, which stays 05:00 after this change since both schedules begin
at 05:00):

- **Weekday file**: episodes from 05:00, nothing after ~08:30 except a gap
  entry (`"title": "?"` style item) until 16:00, episodes 16:00→21:00,
  `Bedtime Lullabies` at 21:00→~22:02, gap overnight.
- **Weekend file** (exists once the build horizon reaches a Saturday): rerun
  episodes from 05:00, one movie after each 2:00 episode block, rerun flood
  before 21:00, lullabies at 21:00.
- Plex: the EPG shows the off-air windows (force a guide refresh if stale).

## Rollback

```bash
docker stop ersatztv
sudo cp /config/ersatztv-config/ersatztv.sqlite3.backup-before-kids-schedule-<TS> \
        /config/ersatztv-config/ersatztv.sqlite3
rm -f /config/ersatztv-config/ersatztv.sqlite3-wal /config/ersatztv-config/ersatztv.sqlite3-shm
docker start ersatztv
```

## Tuning knobs (all in the same tables)

| Want | Change |
|---|---|
| Different block hours | `StartTime` + `ProgramScheduleDurationItem.PlayoutDuration` on items 13/15 (weekday) or 17 (weekend start) |
| More/fewer movies per weekend day | add/remove a (episode, movie) item pair on schedule 11 and renumber `"Index"` |
| Allow longer movies | bump the movie slots' `PlayoutDuration` (keep the four pairs' total ≤ 15:40 so nothing crosses 21:00) |
| Weekend premieres again | switch weekend items 17/19/21/23/25 from `CollectionType=8` to `7`, or drop the rerun filter entirely with `CollectionType=5, SmartCollectionId=11` |
| Nightly reset back | `UPDATE Playout SET DailyRebuildTime='23:00:00' WHERE Id=10;` — but every reset wipes rerun history, so Sunday reruns degrade to the full collection |
| Shorter/longer planning window | `ConfigElement` rows `playout.days_to_build` / `xmltv.days_to_build` (global, all channels; keep both equal so the guide covers what's scheduled) |

**Do not** use the ErsatzTV UI "Reset" button on this playout — it queues a
Reset build which clears `RerunHistory` (a plain rebuild is fine). If history
ever needs a clean slate: `DELETE FROM RerunHistory WHERE PlayoutId=10;` with
the container stopped.

## CHANGELOG entry (add when the migration is applied)

```markdown
- Kids channel (ErsatzTV 10) now runs separate weekday and weekend schedules:
  weekdays 05:00–08:30 and 16:00–21:00 (off-air in between, no movies),
  weekends all-day reruns of weekday content with animated movies
  interleaved, lullabies kept at 21:00. The playout is planned a full week
  ahead (`playout.days_to_build`/`xmltv.days_to_build` = 7) and the nightly
  reset is disabled for this channel so the planned week — and its rerun
  history — is never torn down mid-week. Design in ADR-005, procedure in
  docs/kids-channel-schedule.md.
```
