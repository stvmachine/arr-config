# ADR-003: Hardlink imports so torrent seeding survives library renames

## Status

Accepted

## Context

qBittorrent (behind gluetun) downloads into `/data/torrents/<category>` and seeds
indefinitely. The *arr stack imports finished downloads into `/data/media/{tv,movies}`
with clean, renamed filenames that Plex and ErsatzTV can use. The requirements:

1. Torrents must **keep seeding** under their original filenames after import.
2. The library must hold **renamed** files — never the release names.
3. Disk usage must stay at **one copy** of the data, not two.
4. Removing a torrent **with its data** later (when seeding is done) must not harm the
   library copy.

A concern specific to this setup: the stack runs on Docker Desktop for macOS, and the
containers see the host filesystem through VirtioFS. Whether `link(2)` survives that
boundary had to be proven before trusting imports to it.

### Verification performed

- A hardlink created **inside the sonarr container** between `/data/torrents/...` and
  `/data/media/...` succeeded, and both paths resolved to the same inode when checked
  **from the host** (`stat -f %i`): hardlinks work through the bind mount.
- Real imports confirmed it in production:
  - `Pocoyo - S04E48 ... .mkv` (library) and its seeding torrent file share inode
    `327089175`, link count 2 on both names.
  - `Gabby's Dollhouse - S14E01 ... .mkv` (library) and its torrent share inode
    `327089079`.
- A live simulation (create file, hardlink, delete the "torrent" name) showed the
  library name surviving with content intact.

## Decision

Import via **hardlinks**, which is already the stack's convention
("Use hardlinks instead of Copy: `true`" in Sonarr/Radarr media management):

- Keep **one bind mount** (`/data`) covering both `/data/torrents` and `/data/media`
  in every container that imports media. Hardlinks cannot cross filesystems or mounts;
  a split layout (`/downloads` + `/media`) would silently degrade imports to
  space-doubling copies.
- Leave "Use Hardlinks instead of Copy" enabled in Sonarr and Radarr. On import, the
  arr app creates a **second directory entry for the same inode** — renamed, in the
  right season folder — while qBittorrent continues seeding the original entry.
- Leave Completed Download Handling's "Remove" disabled: torrents seed until removed
  manually, and manual removal (with data) is safe (see below).

### Why no extra configuration is needed for "keep the media when the torrent goes"

A hardlink has **no direction and no original**: both names are equal directory entries
pointing at the same inode and data. "Move the file into the library and hardlink it
back into the torrent folder" produces byte-for-byte the same on-disk state as the
standard import arrangement — there is nothing to flip. This is the key difference
from **symlinks**, which die when their target is removed: deleting the torrent's name
(qBittorrent "Remove torrent" + delete data) removes exactly one directory entry; the
library name keeps the inode alive, the content stays playable, and the space is
reclaimed only when the *last* name is deleted.

## Alternatives Considered

- **Copy imports**: seeding survives and removal is safe, but every seeding torrent
  exists twice on disk. Rejected on the no-double-space requirement.
- **Move imports**: the torrent client loses its files and seeding breaks. Sonarr only
  moves when the download client reports seeding complete, which conflicts with
  indefinite seeding. Rejected.
- **Symlinks** (library points at torrent file): removing the torrent + data kills the
  library file. Rejected; also less universally followed by media scanners.
- **Reversing which name is the "original"**: meaningless — hardlinks are symmetric
  (see above). No change required.

## Consequences

### Positive

- Seeding and the renamed library coexist with one copy of the data; imports are
  instant (no byte copying).
- Torrent removal with data is safe at any time; the library copy is self-sufficient.
- The whole flow is automatic: show exists in Sonarr → torrent completes → import
  (hardlink + rename + NFO metadata) → ErsatzTV/Plex see it on the next scan.

### Negative

- Hardlinks are created **at import time only**. Media reorganized before this
  arrangement (e.g. via rename operations) is a single name; there is no torrent to
  keep in sync with those.
- **No in-place edits**: modifying a file's content (e.g. rewriting tags) through
  either name changes the data for all names — which for a seeding torrent breaks
  the piece hashes. Never edit library files that are still linked to a torrent.
- The single-`/data`-mount layout is now a hard constraint: introducing a separate
  downloads/media mount (or moving either tree to another volume) silently turns
  imports back into copies.
- Removing a torrent **without** deleting its data leaves an orphan file in
  `/data/torrents` that must be deleted manually to reclaim space (deleting it is
  safe for the library).

## Verification Commands

```bash
# same inode on both names = one file, two names; link count 2 = hardlinked
stat -f "inode %i, links %l" \
  "/data/media/tv/Pocoyo/Season 4/Pocoyo - S04E48 - The Tennis Racket WEBDL-1080p.mkv" \
  "$(find /data/torrents/tv/Pocoyo.S04.1080p.MAX.WEB-DL.Web-DL.EAC3.h264 -name '*S04E48*')"
```

## References

- [Servarr Wiki — Sonarr FAQ: "Why are there two files?"](https://wiki.servarr.com/en/sonarr/faq)
- [Servarr Wiki — Sonarr Settings: Use Hardlinks instead of Copy](https://wiki.servarr.com/sonarr/settings)
- [TRaSH Guides — Hardlinks and Instant Moves](https://trash-guides.info/File-and-Folder-Structure/Hardlinks-and-Instant-Moves)
- [SSD Nodes — Arr stack folder structure and hardlinks](https://www.ssdnodes.com/learn/arr-stack-folder-structure-and-hardlinks)
