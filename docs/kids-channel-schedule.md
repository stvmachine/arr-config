# Kids Channel Schedule — Implementation Specifics & Runbook

Companion to [ADR-005](adr/ADR-005-kids-channel-weekday-weekend-schedule.md)
(weekday/weekend architecture) and
[ADR-006](adr/ADR-006-kids-channel-mix-regulation.md) (content-mix regulation).
Everything here refers to ErsatzTV legacy **v26.15.0** (`ersatztv/legacy` image,
arr stack). The channel schedule is *runtime state in ErsatzTV's SQLite
database*, not anything in this repo's compose files — hence this runbook.

> **v2 note (2026-12-07):** the original migration SQL in this document (v1,
> ADR-005 only) was designed but **never applied**. It has been superseded by
> the v2 migration below, which applies ADR-005's weekday/weekend split
> *together with* ADR-006's mix regulation (Bluey capped to two daily blocks,
> Tayo + Octonauts added to the pool, a daily showcase for Gabby / Octonauts /
> Tiny Chef). v2 was applied to the live database on 2026-12-07; the backup
> taken before it is
> `ersatztv.sqlite3.backup-before-kids-v2-mix-<timestamp>` in the config
> folder.

## Target schedule

### Weekdays (Mon–Fri) — schedule 10 "Kids"

| Start | Block | Duration | Source | Ends |
|---|---|---|---|---|
| 05:00 | Bluey (premieres, records history) | 0:30 | Bluey rerun coll 2 | 05:30 |
| 05:30 | Variety (premieres) | 1:30 | Kids rerun coll 1 | 07:00 |
| 07:00 | **Showcase**: Gabby / Octonauts / Tiny Chef (premieres) | 0:30 | Showcase rerun coll 3 | 07:30 |
| 07:30 | Variety (premieres) | 1:00 | Kids rerun coll 1 | 08:30 |
| 08:30 | **off-air (school hours)** | — | — | 16:00 |
| 16:00 | Variety (premieres) | 1:00 | Kids rerun coll 1 | 17:00 |
| 17:00 | Bluey (premieres) | 0:30 | Bluey rerun coll 2 | 17:30 |
| 17:30 | Variety (premieres) | 3:30 | Kids rerun coll 1 | 21:00 |
| 21:00 | **Bedtime episode** (premieres; one of BeddyByes / Minuscule / Lucas the Spider / Bing / Guess How Much I Love You, shuffled nightly) | 0:01–0:11 | bedtime rerun coll 5 | ~21:01–21:11 |
| ~21:11 | **Lullaby clips** (Indigenous lullabies, shuffling on a gentle loop) | 0:54 | smart coll 15 "Kids Lullabies" | ~22:00–22:05 |
| ~22:05 | off-air until 05:00 | — | — | — |

- All weekday items are **fixed-start Duration blocks** (`TailMode=Offline`,
  "Kids Fillers" fallback padding — except the bedtime pair: the bedtime
  One item, then a dynamic lullaby Duration window with no filler; wind-down
  content ends and the channel goes off-air); exact boundaries, no movies,
  no truncation.
- Bluey dose: 2 × ~4 eps = **~8 eps/day at predictable times** (~6% of
  airtime, ~17% of guide entries — down from ~33 eps/day / ~33% of entries).
  The 144-episode pool cycles every ~18 days.
- **The bedtime slot is a two-part ritual** (v5/v6, explicit preference):
  ONE episode at 21:00 drawn nightly (shuffled) from a five-source pool —
  BeddyByes (52 eps, Sonarr-managed), Minuscule (50), Lucas the Spider
  (32, bedtime-only since it left the daytime variety pool in v3.1), Bing
  "Blankie" and Guess How Much I Love You "Bedtime Story" (one episode
  each on disk) — rerun-typed so weekends replay weekday-aired episodes;
  then the five Indigenous lullaby clips — Gurtha Nharana, Piki, Ninganah,
  Marringa, Tjitji — shuffling and gently looping for 54 minutes. Short
  episodes shift the lullaby start earlier; the lullaby time itself stays
  constant. The previous "mix" collections (smart 14 / rerun 4) are
  dormant and revertible with one query.

### Weekends (Sat–Sun) — schedule 11 "Kids Weekend" (via alternate)

| Nominal start | Block | Duration | Source |
|---|---|---|---|
| 05:00 (fixed) | Bluey (**weekday-aired only**) | 0:30 | Bluey rerun coll 2 |
| ~05:30 | Showcase (weekday-aired only) | 0:30 | Showcase rerun coll 3 |
| ~06:00 | Variety (weekday-aired only) | 1:00 | Kids rerun coll 1 |
| ~07:00 | Animated movie (G/PG only) | 1:50 | smart coll 17 "Kids Movies" |
| ~08:50 | Variety | 2:00 | Kids rerun coll 1 |
| ~10:50 | Animated movie (G/PG only) | 1:50 | smart coll 17 |
| ~12:40 | Variety | 1:30 | Kids rerun coll 1 |
| ~14:10 | Bluey (weekday-aired only) | 0:30 | Bluey rerun coll 2 |
| ~14:40 | Animated movie (G/PG only) | 1:50 | smart coll 17 |
| ~16:30 | Variety | 2:00 | Kids rerun coll 1 |
| ~18:30 | Animated movie (G/PG only) | 2:10 | smart coll 17 |
| ~20:40 | Rerun flood until lullabies | — | Kids rerun coll 1 |
| 21:00 (fixed) | **Bedtime episode** (weekday-aired only; five-source shuffle) | 0:01–0:11 | bedtime rerun coll 5 |
| ~21:11 | **Lullaby clips** (loop) | 0:54 | smart coll 15 "Kids Lullabies" |
| ~22:05 | off-air until 05:00 | — | — |

- Everything after the 05:00 anchor is **dynamic-start** (begins when the
  previous block ends). Fixed items mid-chain are unsafe (they get skipped
  when the chain arrives late) — this is why the weekend showcase floats at
  ~05:30 instead of a fixed 07:00.
- The bounded chain still totals **15:40** exactly, like ADR-005's original
  design (05:00 + 15:40 → 20:40 worst case; the flood tail absorbs the rest
  until the fixed 21:00 lullabies). The Bluey and showcase blocks are
  **partitions** of former episode time, never additions: the opening 2:00
  episode block became 0:30 + 0:30 + 1:00, and pair 3's 2:00 episode slot
  became 1:30 + 0:30.
- Weekend Bluey dose: 2 × ~4 eps/day, matching weekdays. Weekend supply
  check: weekdays record ~40 Bluey eps/week, weekends consume ~16.

## Content pools

| Collection | Id | Contents |
|---|---|---|
| "Kids" (variety) | smart 11 | 20 shows / ~660 eps (v3.1): Pocoyo 53, Blaze 53, Minuscule 50, Robocar Poli 27, Paw Patrol 26, **Tayo the Little Bus 26** (v2), Curious George 15, Unicorn Academy 11, **Octonauts 10** (v2), Cars Toons 10, Tiny Chef 8, Gabby's Dollhouse 4, plus the iview acquisitions: Supertato 102, **SuperKitties 47** (series 2 + the Christmas special), Rafi The Wishing Wizard 50, **Santiago of the Seas 44** (series 2 + the Christmas special), City Island 40, Flower and Flour 39, The Adventures of Paddington 31, Knee High Spies 20 — **Bluey removed in v2, Lucas the Spider removed in v3.1** (its 1-minute episodes were the only content that fits small Duration-window remainders, so every window tail drained into Lucas streaks — measured runs of 8–9; it stays in the library for on-demand) |
| "Bluey" | smart 10 | Bluey 144 eps (S1 52 / S2 51 / S3 41, ~7:18 min avg) |
| "Kids Showcase" | smart 13 (v2) | Gabby's Dollhouse 4 + Octonauts 10 + The Tiny Chef Show 8 = 22 eps |
| "Kids Lullabies" | smart 15 (v5) | the five Indigenous lullaby clips: Gurtha Nharana, Piki, Ninganah, Marringa, Tjitji — the post-episode wind-down loop |
| "Kids Bedtime Shows" | smart 16 (v5; v6 broadened) | the 21:00 episode pool: BeddyByes 52 eps (Sonarr-managed, TVDB 464711) + Minuscule 50 + Lucas the Spider 32 (bedtime-only) + Bing "Blankie" + Guess How Much I Love You "Bedtime Story" (1 ep each) — via rerun coll 5 (Shuffle) |
| "Kids Bedtime Mix" | smart 14 (v4 — DORMANT) | the pre-v5 bedtime mix; unreferenced by any schedule item, kept for one-query revert |
| "Kids Movies" | smart 17 (v8) | weekend movie slots: animated movies rated exactly **G or PG** (12 films today; fails closed on NR/unrated, R, PG-13) |
| "Animation" | smart 3 | animated movies, 87–121 min — the **Animation channel's** (playout 2) pool, untouched by v8 |
| "Kids Fillers" | smart 12 → filler preset 1 | 5 other-videos, ~1–6 min each (fallback padding) |

Rerun collections: **1 "Kids Rerun"** (smart 11), **2 "Bluey Rerun"**
(smart 10), **3 "Kids Showcase Rerun"** (smart 13), **5 "Kids Bedtime
Shows Rerun"** (smart 16 — the bedtime episode pool, Shuffle orders) — active; **4 "Kids Bedtime
Rerun"** (smart 14) is dormant since v5.
Weekday items are `RerunFirstRun` (premiere + record); weekend items are
`RerunRerun` (skip anything not aired on a weekday that week; empty history
degrades to the full collection, never dead air).

Playout 10 build policy (ADR-005): `DailyRebuildTime = NULL` (no nightly
reset — it would wipe rerun history), build + guide horizon 7 days
(`playout.days_to_build` / `xmltv.days_to_build` = 7, global for all
channels).

## Why these mechanisms (source-verified)

- **Per-day schedule switching**: `PlayoutBuilder.BuildPlayoutItems` builds
  one local day per pass; `AlternateScheduleSelector.GetScheduleForDate`
  picks an alternate by `DaysOfWeek` or falls back to the primary schedule.
  The alternate matches Sat/Sun only, so weekdays are Mon–Fri exactly.
- **Rerun filtering**: `CollectionType=7` items (`RerunFirstRun`) play
  not-yet-aired items and record each airing in `RerunHistory` per playout +
  rerun collection; `CollectionType=8` (`RerunRerun`) skips anything not in
  history. First-run history is recorded *while scheduling*, so a single
  7-day build pass makes weekend reruns a repeat of that same week's
  weekdays by construction. Items sharing a rerun collection share one
  shuffled enumerator, so the four weekday variety windows draw one
  non-repeating sequence (likewise the two Bluey blocks).
- **Rerun enumerator limits**: `RerunMediaCollectionEnumerator.Create`
  supports only Chronological/SeasonEpisode/Shuffle; any other order
  (Marathon, ShuffleInOrder, …) silently degrades to Randomized. This is why
  no balancing order can live inside the rerun machinery (ADR-006).
- **Exact blocks / off-air gaps**: `PlayoutModeSchedulerDuration` schedules
  only items that fit before `itemStart + PlayoutDuration` (never truncates);
  `TailMode=Offline` jumps `CurrentTime` to the block's end. Fixed-start
  items anchor wall-clock boundaries; dynamic items start when the previous
  block ends. A Flood tail runs until the next fixed item (the 21:00
  lullabies).
- **Empty collections fail builds** (`CheckForEmptyCollections`) — every
  collection referenced by the primary or alternate schedule must resolve to
  ≥1 item. All v2 queries were pre-verified against the library counts above.
- **Sub-minute seams**: 4 Bluey eps ≈ 29:12 of a 30:00 block leaves ~48s;
  no filler is short enough to pad it, so a brief off-air blip can appear
  before a fixed successor. Accepted (truncation would be worse); dynamic
  successors absorb it invisibly.

## Migration SQL (v2 — the one actually applied)

Save as `kids-v2-mix.sql` and apply with the container stopped (procedure
below). Ids are chosen above the current `sqlite_sequence` values
(ProgramSchedule → 10, ProgramScheduleItem → 14, SmartCollection → 12,
RerunCollection → 0); ids 15–33 are new in v2. One-shot: re-running against
an already-migrated database fails on UNIQUE constraints and changes nothing.

```sql
BEGIN;

-- 1. Smart collections: Bluey OUT of the variety pool; Tayo + Octonauts IN;
--    new "Kids Showcase" for the explicitly requested short-run shows.
UPDATE SmartCollection
SET Query = 'type:show AND (title:pocoyo OR title:tayo OR title:dollhouse OR title:"unicorn academy" OR title:blaze OR title:curious OR title:poli OR title:paw OR title:"tiny chef" OR title:minuscule OR title:lucas OR title:"cars toons" OR title:octonauts)'
WHERE Id = 11;

INSERT INTO SmartCollection (Id, Name, Query)
VALUES (13, 'Kids Showcase',
        'type:show AND (title:dollhouse OR title:"tiny chef" OR title:octonauts)');

-- 2. Rerun collections (CollectionType 5 = SmartCollection; order 3 = Shuffle)
INSERT INTO RerunCollection
  (Id, Name, CollectionType, SmartCollectionId, FirstRunPlaybackOrder, RerunPlaybackOrder)
VALUES
  (1, 'Kids Rerun',          5, 11, 3, 3),
  (2, 'Bluey Rerun',          5, 10, 3, 3),
  (3, 'Kids Showcase Rerun',  5, 13, 3, 3);

-- 3. Weekday schedule 10 "Kids"
-- 3a. Item 13 (was the all-day Flood over collection 11) -> Bluey AM block
DELETE FROM ProgramScheduleFloodItem WHERE Id = 13;
UPDATE ProgramScheduleItem SET
  "Index" = 0,
  CollectionType = 7,               -- RerunFirstRun (premieres + records history)
  RerunCollectionId = 2,            -- Bluey Rerun
  SmartCollectionId = NULL,
  StartTime = '05:00:00',
  PlaybackOrder = 3,                -- informational only for rerun items
  FallbackFillerId = 1,
  PreferredAudioLanguageCode = 'spa'
WHERE Id = 13;
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (13, '00:30:00', 1, 20);     -- TailMode 1 = Offline

-- 3b. Variety AM 05:30-07:00
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES
  (15, 10, 1, 7, 1, '05:30:00', 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (15, '01:30:00', 1, 20);

-- 3c. Showcase 07:00-07:30 (Gabby / Octonauts / Tiny Chef)
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES
  (16, 10, 2, 7, 3, '07:00:00', 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (16, '00:30:00', 1, 20);

-- 3d. Variety AM2 07:30-08:30
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES
  (17, 10, 3, 7, 1, '07:30:00', 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (17, '01:00:00', 1, 20);

-- 3e. Variety PM 16:00-17:00
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES
  (18, 10, 4, 7, 1, '16:00:00', 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (18, '01:00:00', 1, 20);

-- 3f. Bluey PM 17:00-17:30
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES
  (19, 10, 5, 7, 2, '17:00:00', 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (19, '00:30:00', 1, 20);

-- 3g. Variety PM2 17:30-21:00
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES
  (20, 10, 6, 7, 1, '17:30:00', 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (20, '03:30:00', 1, 20);

-- 3h. Bedtime lullabies (item 14) stays as-is; renumber to last
UPDATE ProgramScheduleItem SET "Index" = 7 WHERE Id = 14;

-- 4. Weekend schedule 11 "Kids Weekend"
INSERT INTO ProgramSchedule
  (Id, Name, FixedStartTimeBehavior, KeepMultiPartEpisodesTogether,
   RandomStartPoint, ShuffleScheduleItems, TreatCollectionsAsShows)
VALUES (11, 'Kids Weekend', 0, 0, 0, 0, 0);

-- 4a. 05:00 Bluey anchor (the only fixed item)
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES
  (21, 11, 0, 8, 2, '05:00:00', 3, 0, 0, 0, 0, 0, 1, 'spa');  -- 8 = RerunRerun
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (21, '00:30:00', 0, 20);     -- TailMode 0 = None -> flow into next block

-- 4b. Showcase ~05:30 (dynamic), 4c. Variety ~06:00 (dynamic)
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES
  (22, 11, 1, 8, 3, NULL, 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (22, '00:30:00', 0, 20);

INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES
  (23, 11, 2, 8, 1, NULL, 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (23, '01:00:00', 0, 20);

-- 4d-f. Movie / episode pairs (movies from smart collection 3 "Animation";
--        pair 3's episode slot is partitioned into variety + Bluey #2)
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, SmartCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups, MarathonShuffleItems)
VALUES (24, 11, 3, 5, 3, NULL, 3, 0, 0, 0, 0, 0);
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (24, '01:50:00', 0, 5);

INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES (25, 11, 4, 8, 1, NULL, 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (25, '02:00:00', 0, 20);

INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, SmartCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups, MarathonShuffleItems)
VALUES (26, 11, 5, 5, 3, NULL, 3, 0, 0, 0, 0, 0);
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (26, '01:50:00', 0, 5);

INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES (27, 11, 6, 8, 1, NULL, 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (27, '01:30:00', 0, 20);

INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES (28, 11, 7, 8, 2, NULL, 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (28, '00:30:00', 0, 20);

INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, SmartCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups, MarathonShuffleItems)
VALUES (29, 11, 8, 5, 3, NULL, 3, 0, 0, 0, 0, 0);
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (29, '01:50:00', 0, 5);

INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES (30, 11, 9, 8, 1, NULL, 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (30, '02:00:00', 0, 20);

-- last movie slot is 2:10 so 121-min films still fit;
-- bounded chain totals 15:40 -> worst-case finish 20:40
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, SmartCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups, MarathonShuffleItems)
VALUES (31, 11, 10, 5, 3, NULL, 3, 0, 0, 0, 0, 0);
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (31, '02:10:00', 0, 5);

-- 4g. flood tail: variety reruns until the 21:00 lullabies
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, RerunCollectionId, StartTime,
   PlaybackOrder, GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, FallbackFillerId, PreferredAudioLanguageCode)
VALUES (32, 11, 11, 8, 1, NULL, 3, 0, 0, 0, 0, 0, 1, 'spa');
INSERT INTO ProgramScheduleFloodItem (Id) VALUES (32);

-- 4h. weekend lullabies (same search string as item 14 => same collection key)
INSERT INTO ProgramScheduleItem
  (Id, ProgramScheduleId, "Index", CollectionType, StartTime, PlaybackOrder,
   GuideMode, FillWithGroupMode, MarathonGroupBy, MarathonShuffleGroups,
   MarathonShuffleItems, SearchQuery, SearchTitle)
VALUES (33, 11, 12, 9, '21:00:00', 1, 0, 0, 0, 0, 0,
        'type:other_video AND title:"bedtime lullabies"', 'Bedtime');
INSERT INTO ProgramScheduleOneItem (Id) VALUES (33);

-- 5. Attach the weekend schedule to playout 10 for Sat/Sun.
INSERT INTO ProgramScheduleAlternate
  (Id, PlayoutId, ProgramScheduleId, "Index", DaysOfWeek, DaysOfMonth, MonthsOfYear,
   LimitToDateRange, StartDay, StartMonth, EndDay, EndMonth)
VALUES
  (1, 10, 11, 0, '["Saturday","Sunday"]',
   '1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31',
   '1,2,3,4,5,6,7,8,9,10,11,12',
   0, 0, 0, 0, 0);

-- 6. Opt out of the nightly Reset build (it wipes rerun history).
UPDATE Playout SET DailyRebuildTime = NULL WHERE Id = 10;

-- 7. Plan the playout a full week ahead (defaults are 2 when unset).
INSERT OR REPLACE INTO ConfigElement (Key, Value) VALUES ('playout.days_to_build',  '7');
INSERT OR REPLACE INTO ConfigElement (Key, Value) VALUES ('xmltv.days_to_build', '7');

-- 8. Reset playout 10's build state so the next build starts fresh.
--    NOTE: the anchor-child state tables MUST be cleared too — deleting
--    PlayoutAnchor/PlayoutProgramScheduleAnchor alone leaves orphans in
--    ScheduleItemsEnumeratorState (UNIQUE on PlayoutAnchorPlayoutId) and
--    CollectionEnumeratorState (PK = anchor id, collides when ids are
--    reused), which fails the next build with "UNIQUE constraint failed:
--    ScheduleItemsEnumeratorState.PlayoutAnchorPlayoutId". This bit at
--    first apply (2026-12-07); the original v1 delete list was incomplete.
DELETE FROM PlayoutItem  WHERE PlayoutId = 10;
DELETE FROM PlayoutGap   WHERE PlayoutId = 10;
DELETE FROM PlayoutAnchor WHERE PlayoutId = 10;
DELETE FROM PlayoutProgramScheduleAnchor WHERE PlayoutId = 10;
DELETE FROM RerunHistory WHERE PlayoutId = 10;
DELETE FROM ScheduleItemsEnumeratorState WHERE PlayoutAnchorPlayoutId = 10;
DELETE FROM PlayoutScheduleItemFillGroupIndex WHERE PlayoutId = 10;
DELETE FROM CollectionEnumeratorState WHERE PlayoutProgramScheduleAnchorId NOT IN
  (SELECT Id FROM PlayoutProgramScheduleAnchor);

COMMIT;
```

## Migration SQL (v3 — ABC iview acquisitions, applied 2026-12-07)

Extends the pool with six shows acquired from ABC iview (Supertato, Rafi The
Wishing Wizard, City Island, Flower and Flour, The Adventures of Paddington,
Knee High Spies) and replaces the pinned 21:00 bedtime video with a mixed
65-minute window over the new bedtime content (BeddyByes, the Indigenous
lullaby clips, Bing / Guess How Much I Love You bedtime episodes — the long
"Bedtime Lullabies ABC Kids" video is excluded from the slot and stays in
the library). Bedtime items are rerun-typed like everything else, so
weekends replay weekday-aired bedtime content.

Paddington note: iview delivers it as one undifferentiated "series 0" pool;
the three underlying house-code batches (ZW2511A / ZW3729A / ZW2512A) were
mapped to production Seasons 2 / 3 / 4 by verifying episode titles against
Paramount+ and TVmaze listings (iview publication dates are re-upload
dates and must not be trusted for season order). The id→season/episode map
is frozen in `scripts/iview/paddington_map.json` so future iview re-runs
cannot renumber existing files.

**Pre-apply requirement:** the bedtime-mix collection must resolve non-empty
or `CheckForEmptyCollections` fails the build — apply only after ErsatzTV
has scanned the new files. To force a scan ahead of the 6-hour interval:
backdate `LibraryPath.LastScan` (with the container stopped) and restart;
container start queues an immediate scan pass:

```sql
-- scan trigger (run with the container stopped, before the v3 migration)
UPDATE LibraryPath SET LastScan = datetime('now', '-8 hours')
 WHERE LibraryId IN (2, 19);  -- Shows, Kids Bedtime
```

**Deleted files leave flagged ghosts (known ErsatzTV behavior):** the local
scanner logs "Flagging missing …" but never removes the items — there is
no removal sweep for local libraries. Flagged items are skipped by the
playout builder (verified: zero scheduled occurrences) and are harmless;
do **not** hand-delete their DB rows, because ErsatzTV's Lucene search
index would keep stale documents and pools could then resolve missing
files. Re-adding a same-named file re-attaches cleanly on the next scan.

Save as `kids-v3-iview-integration.sql`:

```sql
BEGIN;

-- 1. Variety pool (smart collection 11 "Kids")
UPDATE SmartCollection
SET Query = 'type:show AND (title:pocoyo OR title:tayo OR title:dollhouse OR title:"unicorn academy" OR title:blaze OR title:curious OR title:poli OR title:paw OR title:"tiny chef" OR title:minuscule OR title:lucas OR title:"cars toons" OR title:octonauts OR title:supertato OR title:"flower and flour" OR title:rafi OR title:"knee high" OR title:"city island" OR title:paddington)'
WHERE Id = 11;

-- 2. Bedtime mix smart collection: Kids Bedtime library minus the long video
INSERT INTO SmartCollection (Id, Name, Query)
VALUES (14, 'Kids Bedtime Mix',
        'type:other_video AND library_name:"Kids Bedtime" NOT title:"bedtime lullabies"');

-- 3. Rerun collection so weekends replay weekday-aired bedtime content
INSERT INTO RerunCollection
  (Id, Name, CollectionType, SmartCollectionId, FirstRunPlaybackOrder, RerunPlaybackOrder)
VALUES (4, 'Kids Bedtime Rerun', 5, 14, 3, 3);

-- 4. Weekday bedtime item 14: One(search) -> Duration RerunFirstRun 21:00-22:05
DELETE FROM ProgramScheduleOneItem WHERE Id = 14;
UPDATE ProgramScheduleItem SET
  CollectionType = 7,               -- RerunFirstRun
  RerunCollectionId = 4,
  PlaybackOrder = 3,                -- informational for rerun items
  StartTime = '21:00:00',
  SearchQuery = NULL,
  SearchTitle = NULL
WHERE Id = 14;
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (14, '01:05:00', 1, 20);     -- TailMode 1 = Offline (off-air at 22:05)

-- 5. Weekend bedtime item 33: same but RerunRerun
DELETE FROM ProgramScheduleOneItem WHERE Id = 33;
UPDATE ProgramScheduleItem SET
  CollectionType = 8,               -- RerunRerun
  RerunCollectionId = 4,
  PlaybackOrder = 3,
  StartTime = '21:00:00',
  SearchQuery = NULL,
  SearchTitle = NULL
WHERE Id = 33;
INSERT INTO ProgramScheduleDurationItem (Id, PlayoutDuration, TailMode, DiscardToFillAttempts)
VALUES (33, '01:05:00', 1, 20);

-- 6. Clean rebuild slate for playout 10 (incl. the anchor-child tables!)
DELETE FROM PlayoutItem  WHERE PlayoutId = 10;
DELETE FROM PlayoutGap   WHERE PlayoutId = 10;
DELETE FROM PlayoutAnchor WHERE PlayoutId = 10;
DELETE FROM PlayoutProgramScheduleAnchor WHERE PlayoutId = 10;
DELETE FROM RerunHistory WHERE PlayoutId = 10;
DELETE FROM ScheduleItemsEnumeratorState WHERE PlayoutAnchorPlayoutId = 10;
DELETE FROM PlayoutScheduleItemFillGroupIndex WHERE PlayoutId = 10;
DELETE FROM CollectionEnumeratorState WHERE PlayoutProgramScheduleAnchorId NOT IN
  (SELECT Id FROM PlayoutProgramScheduleAnchor);

COMMIT;
```

## v8 — kids-safe weekend movie pool + honest ratings (Look Back incident)

**Incident (Sunday 2026-12-13, 06:52):** *Look Back* (2024) aired in a Kids
Weekend movie slot. It is Tatsuki Fujimoto's film about an axe murder —
emphatically not children's content. Root cause: the weekend movie items
drew from smart collection 3 "Animation" (`type:movie AND genre:animation`),
a pool that assumes every animated movie is kids content — and a pool
shared with the Animation channel (playout 2), where Look Back legitimately
belongs.

**Fix, two parts (applied 2026-12-20 18:33 AEDT by the armed unattended
automation; Kids channel is off-air 22:05–05:00):**

*Apply timeline note:* the automation was armed for 2026-12-14 00:00 AEDT,
but the Mac slept from Dec 13 evening until Dec 20 18:32 — the queued
apply fired on host resume, Sunday evening (~40 s stop, mid-Happy-Feet).
Arming for midnight remains the right pattern; the lesson is that host
sleep defers queued work to wake.

1. **Classification gate.** New smart collection 17 **"Kids Movies"** —
   `type:movie AND genre:animation AND (content_rating:G OR
   content_rating:PG)` — and schedule 11's four movie items (24 / 26 / 29 /
   31) repoint to it. Smart 3 is untouched, so the Animation channel keeps
   its full pool including Look Back. The gate fails closed: NR/unrated, R
   and PG-13 animation can never air on the Kids channel, and new G/PG kids
   movies flow in automatically. Verified semantics: `content_rating`
   matches **exactly** — the Mature channel's `NOT content_rating:PG`
   demonstrably airs G and PG-13 films and excludes PG, so PG never matches
   PG-13.
2. **Ratings through metadata.** Unrated content got real ratings via its
   NFO sidecars (ErsatzTV re-reads a sidecar when the folder etag / NFO
   mtime changes — `MovieFolderScanner.UpdateMetadata` →
   `RefreshSidecarMetadata` updates `ContentRating` in place, then
   `ReindexMediaItems` refreshes Lucene; verified against the v26.15.0
   source):
   - *Look Back*: `<mpaa>` NR → **PG-13** — the US release was never
     rated; the BBFC rated it **12** (UK), whose standard MPAA mapping is
     PG-13. Australia's **PG** (a widely criticized decision) is
     deliberately not used, per the household's judgement that it is not
     kids content and because these pools gate on exactly G/PG.
   - *Never After Dark*: no `<mpaa>` → **R** — no official classification
     exists (2026 streaming release); conservative for supernatural
     horror. It keeps airing on the Mature channel, which is unchanged.
   The migration backdates the Movies `LibraryPath` scan (the same trick
   as v3) so the container-start scan pass re-reads both sidecars and
   re-indexes them tonight. Radarr owns these NFO files and its
   `RefreshMovieService` rewrites them from TMDb — observed twice
   (2026-12-13 21:31 and on-wake 2026-12-20 18:34), each time reverting
   the hand-set ratings (TMDb's US data: Look Back "NR", Never After Dark
   no certification). The re-assert watchdog
   (`ersatztv-config/scripts/rating-assert.sh`, scheduled by the
   "kids rating assert (6h)" OpenCode automation) re-applies them
   idempotently — only touching a file whose value drifted — and
   triggers a restart-free scan (`POST http://localhost:8409/api/libraries/1/scan`
   with `X-Etv-Api-Key` from `api-secrets.json`) so the DB and Lucene
   re-land. Even mid-oscillation the gate holds: classification does not
   depend on the ratings being honest. Verified post-apply: Look Back =
   PG-13, Never After Dark = R.

- **Why no playout purge:** the built plan contained no further Look Back
  items (next weekend: Sing, Kiki's Delivery Service, Avatar Aang, KPop
  Demon Hunters, PAW Patrol: The Dino Movie — all G/PG), and rolling
  builds resolve the new collection for every day planned after the
  change. `RerunHistory` is untouched, so weekend episode reruns still
  match the current week's weekdays.
- Migration: `ersatztv-config/scripts/kids-v8-movie-rating-gate.sql`
  (one-shot; BEGIN/COMMIT; the item UPDATE only fires while items still
  point at collection 3). Applied 2026-12-20 18:33:55 AEDT with the
  container stopped per the standard procedure below; backup
  `ersatztv.sqlite3.backup-before-kids-v8-20261220-183357`; log
  `ersatztv-config/scripts/kids-v8-movie-rating-gate-apply.log`.
  Verified after apply: playout 10 build Success=1 (18:34:36 AEDT), rerun
  history intact, zero Look Back items forward, and the upcoming weekend
  movie slots are all G/PG (Happy Feet, Sing, My Neighbor Totoro, Avatar
  Aang, Kiki's, PAW Patrol: Dino Rescue, Ponyo, KPop Demon Hunters).
- **Known gap, not addressed tonight:** 10 of 34 shows have no rating
  (BeddyByes, City Island, Knee High Spies, Rafi, Supertato, Tayo among
  kids shows; several anime among adult shows) and all 10 other-videos
  (self-made bedtime/filler clips — no official ratings exist for them).
  None of these reach the Kids channel by rating: the show pools are
  title-allowlisted and the clips are library-pinned, so the gate does
  not depend on them. Hand-rating shows via their Sonarr-owned NFOs
  would be a separate batch job.
- **Force-include an unrated kids film** (e.g. an NR import that is
  fine): add `OR title:"<film>"` inside the rating group of smart 17's
  query, or set an honest rating in its NFO `<mpaa>`.
- Revert: `UPDATE ProgramScheduleItem SET SmartCollectionId = 3 WHERE Id
  IN (24,26,29,31);` (or restore the pre-apply backup), with the
  container stopped.

## Apply

```bash
# 1. stop the app (edits must not race EF)
docker stop ersatztv

# 2. checkpoint any WAL, then cold backup
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 'PRAGMA wal_checkpoint(TRUNCATE);'
cp /config/ersatztv-config/ersatztv.sqlite3 \
   /config/ersatztv-config/ersatztv.sqlite3.backup-before-kids-v2-mix-$(date +%Y%m%d-%H%M%S)

# 3. apply (one-shot; re-running fails on UNIQUE constraints, changes nothing)
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 < kids-v2-mix.sql

# 4. restart; the startup build pass rebuilds the playout and day files
docker start ersatztv
```

Notes:
- Apply on a **weekday** if possible: the first weekend's reruns are filtered
  against the weekday history recorded in the same build pass. Applied on a
  Monday evening, the channel is off-air from apply-time until 21:00 (the
  lullabies is the next fixed item), then follows the new pattern from
  Tuesday 05:00.
- `playout.days_to_build` / `xmltv.days_to_build` are **global**: all eight
  channels plan a week ahead after this; expect a heavier first build.

## Verify

```bash
# BEFORE starting the container: no orphaned enumerator state can remain
# (see the note in migration step 8 — this exact orphan fails builds)
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 "
SELECT COUNT(*) FROM ScheduleItemsEnumeratorState WHERE PlayoutAnchorPlayoutId = 10;
SELECT COUNT(*) FROM CollectionEnumeratorState
 WHERE PlayoutProgramScheduleAnchorId NOT IN (SELECT Id FROM PlayoutProgramScheduleAnchor);"
# both must return 0

# build ran clean — expect "Playout has been updated for channel 10";
# NO "Unable to rebuild playout", NO "Failed to schedule beyond",
# NO "has no valid items"
docker logs ersatztv --since 15m 2>&1 | grep -iE "channel 10|playout" | tail -20

# authoritative build status for playout 10 (1 = success)
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 \
  "SELECT LastBuild, Success, Message FROM PlayoutBuildStatus WHERE PlayoutId = 10;"

# structure sanity (schedules 10 and 11)
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 \
  "SELECT Id, ProgramScheduleId, \"Index\", CollectionType, RerunCollectionId, SmartCollectionId, StartTime
     FROM ProgramScheduleItem WHERE ProgramScheduleId IN (10, 11) ORDER BY ProgramScheduleId, \"Index\";"
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 \
  "SELECT PlayoutId, ProgramScheduleId, DaysOfWeek FROM ProgramScheduleAlternate;"

# collections resolve non-empty (hard fail otherwise at build time)
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 "SELECT Id, Name, Query FROM SmartCollection WHERE Id IN (10, 11, 13);"

# rerun history accumulates as weekdays air
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 \
  "SELECT RerunCollectionId, COUNT(*) FROM RerunHistory WHERE PlayoutId = 10 GROUP BY RerunCollectionId;"

# week horizon
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 \
  "SELECT MIN(datetime(Start)), MAX(datetime(Finish)) FROM PlayoutItem WHERE PlayoutId = 10;"

# dose audit: Bluey share of scheduled airtime over the built week
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 "
SELECT COALESCE(sm.Title,'(non-episode)') AS show, COUNT(*) AS items,
       ROUND(SUM(strftime('%s', pi.Finish) - strftime('%s', pi.Start))/3600.0, 1) AS hours
FROM PlayoutItem pi
LEFT JOIN Episode e ON e.Id = pi.MediaItemId
LEFT JOIN Season se ON se.Id = e.SeasonId
LEFT JOIN ShowMetadata sm ON sm.ShowId = se.ShowId
WHERE pi.PlayoutId = 10 GROUP BY sm.Id ORDER BY hours DESC;"

# nothing crosses the 21:00 lullabies
sqlite3 /config/ersatztv-config/ersatztv.sqlite3 \
  "SELECT COUNT(*) FROM PlayoutItem WHERE PlayoutId = 10 AND strftime('%H:%M', Finish) BETWEEN '21:01' AND '21:59';"
```

Day files (`/config/ersatztv-config/next/playouts/10/<build>/<start>_<end>.json`):

- **Weekday file**: Bluey 05:00–~05:29, variety to 07:00, a Gabby/Octonauts/
  Tiny Chef episode 07:00–~07:30, variety to 08:30, a gap 08:30–16:00,
  variety 16:00–17:00, Bluey 17:00–~17:29, variety to 21:00, lullabies
  21:00–~22:02, gap overnight.
- **Weekend file** (exists once the build horizon reaches Saturday): Bluey
  05:00, showcase ~05:30, variety, movie, variety, movie, variety, Bluey
  ~14:10, movie, variety, movie (ends ≤ 20:40), rerun flood, lullabies 21:00.
- Plex: force a guide refresh if stale; the off-air windows appear in the EPG.

## Rollback

```bash
docker stop ersatztv
cp /config/ersatztv-config/ersatztv.sqlite3.backup-before-kids-v2-mix-<TS> \
   /config/ersatztv-config/ersatztv.sqlite3
rm -f /config/ersatztv-config/ersatztv.sqlite3-wal /config/ersatztv-config/ersatztv.sqlite3-shm
docker start ersatztv
```

## Torrent quiet hours (qBittorrent)

Torrent traffic must never compete with the Kids channel for bandwidth —
**downloads only**: qBittorrent's built-in bandwidth scheduler applies
alternative limits during the channel's on-air span, throttling downloads
to 1 KiB/s (effectively paused; connections stay alive for a full-speed
resume) while **seeding continues at full speed** (upload limit unlimited,
per the household's seeding preference).

| Setting | Value |
|---|---|
| Quiet window | **05:00:00 – 22:05:00, every day** (downloads only) |
| Alternative DL limit | 1 KiB/s |
| Alternative UP limit | 0 (= unlimited — seeding unaffected) |
| Config keys | `[BitTorrent] Session\BandwidthSchedulerEnabled=true`, `Session\AlternativeGlobalDLSpeedLimit=1`, `Session\AlternativeGlobalUPSpeedLimit=0`; `[Preferences] Scheduler\start_time=05:00:00`, `Scheduler\end_time=22:05:00`, `Scheduler\days=0` (EveryDay) |

- This is deliberately **static** (no runtime checking of ErsatzTV state):
  the window is the union of both day types' on-air hours (weekday
  05:00–08:30 + 16:00–22:05; weekend 05:00–22:05). qBittorrent supports
  only one time range per day-set, so the exact weekday shape (two
  separate blocks) is approximated by the single daily window — the only
  over-blocked time is the weekday 08:30–16:00 school-hours off-air gap.
  Boundary semantics (source-verified): inclusive `(start <= now) &&
  (now <= end)`, checked every 30 s; the scheduler re-asserts the correct
  state on every (re)start, so a restart outside the window clears any
  persisted toggle.
- **Side effect to remember**: Sonarr/Radarr grabs started during the day
  trickle at 1 KiB/s and complete after 22:05 — while their seeding
  continues normally at all hours. The iview downloader is unaffected (it
  runs on the host, not through qBittorrent).
- Applied 2026-12-08 by editing the config with the container stopped
  (qBittorrent rewrites its config on exit — never edit it while running);
  backup: `qBittorrent.conf.backup-before-scheduler-*` next to the config.
- Runtime verification (WebUI localhost-bypass works from inside the
  gluetun network namespace):

```bash
docker exec qbittorrent curl -s http://localhost:8080/api/v2/transfer/info
# during the window: "dl_rate_limit":1024, "up_rate_limit":1024, speeds ~0
```

- Rollback: restore the config backup with the container stopped, or set
  `Session\BandwidthSchedulerEnabled=false`.



| Want | Change |
|---|---|
| Less Bluey (first knob) | delete item 19 (17:00 block) and renumber `"Index"` on schedule 10; dose drops to ~4 eps/day (~9% of entries) |
| Different Bluey times | `StartTime` on items 13 / 19 (weekday) — keep each block inside its content window |
| More/less weekend Bluey | item 28 duration (partitioned from pair 3 — keep the pair's episode time at 2:00 total, or shrink another pair to compensate) |
| Bigger showcase | items 16 / 22 `PlayoutDuration` (e.g. `01:00:00` = 2 episodes/day) |
| Showcase membership | smart collection 13 query (title-based, so new seasons flow in automatically) |
| Next dominant show (likely Blaze, ~27% of variety airtime) | same block pattern: a smart collection for the show + a rerun collection + two bounded blocks — **review trigger: any show >20% of guide entries or parental report** |
| Bedtime window length | items 34 / 35 `PlayoutDuration` (00:54:00 lands the off-air at ~22:05 after an ~11-min episode) |
| Bedtime episode source | item 14 / 33: swap the rerun collection, or change smart 16's query |
| Back to the bedtime mix | re-point items 14/33 at rerun coll 4 (smart 14) and delete items 34/35 — the v4 collections are kept dormant for exactly this revert |
| Lullaby loop membership | smart collection 15 query (title-based, so new clips flow in automatically) |
| More/fewer movies per weekend day | add/remove a (episode, movie) item pair on schedule 11 and renumber `"Index"` (keep bounded total ≤ 15:40) |
| Movie pool membership | smart collection 17 query — rating-gated by design; force-include an NR kids film with an extra `OR title:"…"` clause, or rate it honestly in its NFO |
| Nightly reset back | `UPDATE Playout SET DailyRebuildTime='23:00:00' WHERE Id=10;` — but every reset wipes rerun history, so weekend reruns degrade to the full collection |
| Shorter/longer planning window | `ConfigElement` rows `playout.days_to_build` / `xmltv.days_to_build` (global, all channels; keep both equal) |

**Do not** use the ErsatzTV UI "Reset" button on this playout — it queues a
Reset build which clears `RerunHistory` for **all four rerun collections**
(a plain rebuild is fine). If history ever needs a clean slate:
`DELETE FROM RerunHistory WHERE PlayoutId=10;` with the container stopped.

## CHANGELOG entry (applied 2026-12-07)

```markdown
- Kids channel (ErsatzTV 10) reworked in one migration: ADR-005's
  weekday/weekend split (weekdays 05:00–08:30 and 16:00–21:00 with off-air
  school hours; weekends all-day reruns of weekday content with animated
  movies interleaved; 7-day build/guide horizon; nightly reset removed)
  plus ADR-006's mix regulation: Bluey capped to two 30-minute blocks a day
  at predictable times (~8 episodes/day, down from ~33), removed from the
  variety pool; Tayo the Little Bus and Octonauts added to the pool; a
  daily 07:00 "showcase" block guarantees Gabby's Dollhouse, Octonauts and
  The Tiny Chef Show air (weekdays fixed, weekends after the 05:00 Bluey
  anchor). Fixes a latent bug in the original migration's playout-state
  reset: orphaned rows in ScheduleItemsEnumeratorState /
  CollectionEnumeratorState fail the first rebuild with a UNIQUE
  constraint error; the reset now clears all anchor-child state tables.
  Backups: `ersatztv.sqlite3.backup-before-kids-v2-mix-*`. Design in
  ADR-005/ADR-006, procedure in docs/kids-channel-schedule.md.
```
