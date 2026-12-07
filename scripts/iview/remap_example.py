#!/usr/bin/env python3
"""Re-map Paddington files from the broken 31x1-season layout to 3 proper seasons.

Reads manifest.json (episode metadata) + queue.json (broken path per id),
moves files (and .vtt sidecars) to the correct Season/E episode naming,
and removes the emptied Season folders.
"""
import json
import re
import shutil
from pathlib import Path

SHOW = "The Adventures Of Paddington"
BASE = Path("/data/media/tv") / SHOW


def house(vid):
    m = re.match(r"^([A-Z]{2}\d{4}[A-Z])", vid)
    return m.group(1) if m else None


def ep_suffix(vid):
    m = re.match(r"^[A-Z]{2}\d{4}[A-Z](\d+)S", vid)
    return int(m.group(1)) if m else None


def main():
    manifest = json.load(open("manifest.json"))
    queue = json.load(open("queue.json"))
    eps = manifest["full_shows"]["adventures-of-paddington"]["seasons"]["0"]
    # drop promos
    eps = [e for e in eps if not e["id"].startswith("MP")]

    groups = {}
    for e in eps:
        h = house(e["id"])
        if h:
            groups.setdefault(h, []).append(e)
    order = sorted(groups, key=lambda h: min(e["pubDate"] or "" for e in groups[h]))
    print("season order (by earliest pubDate):")
    for i, h in enumerate(order, 1):
        print(f"  S{i:02d} = {h}: {len(groups[h])} eps")

    # id -> broken path from queue.json
    broken = {}
    for item in queue:
        m = re.search(r"/video/(\w+)$", item["url"])
        if m and item.get("show") == SHOW:
            broken[m.group(1)] = Path(item["dir"]) / (item["name"] + ".mkv")

    moves = []
    for snum, h in enumerate(order, 1):
        ranked = sorted(groups[h], key=lambda e: (ep_suffix(e["id"]) or 0, e["id"]))
        for i, e in enumerate(ranked, 1):
            src = broken.get(e["id"])
            if not src or not src.exists():
                print(f"  !! missing on disk: {e['id']} ({src})")
                continue
            tdir = BASE / f"Season {snum:02d}"
            tdir.mkdir(parents=True, exist_ok=True)
            dst = tdir / f"{SHOW} - S{snum:02d}E{i:02d} - {e['title']}.mkv"
            if src == dst:
                continue
            moves.append((src, dst, e["id"]))

    print(f"moving {len(moves)} files...")
    for src, dst, vid in moves:
        shutil.move(str(src), str(dst))
        vtt = src.with_suffix(".en.vtt")
        if vtt.exists():
            shutil.move(str(vtt), str(dst.with_suffix(".en.vtt")))

    # remove now-empty broken season folders
    for d in sorted(BASE.glob("Season *"), reverse=True):
        try:
            d.rmdir()  # only succeeds when empty
            print(f"removed empty {d.name}")
        except OSError:
            pass

    print("\nfinal layout:")
    for d in sorted(BASE.glob("Season *")):
        n = len(list(d.glob("*.mkv")))
        first = sorted(d.glob("*.mkv"))[:1]
        print(f"  {d.name}: {n} files" + (f"  e.g. {first[0].name}" if first else ""))


if __name__ == "__main__":
    main()
