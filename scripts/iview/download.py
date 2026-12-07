#!/usr/bin/env python3
"""Download the requested ABC iview content into the media library."""
import json
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from iview_enum import fetch, flight_text
from build_manifest import program_meta, show_episode_ids  # reuse helpers

QUEUE_JSON = "queue.json"
LOG = Path("download.log")
WORKERS = 2

YDL = ["yt-dlp",
       "-f", "bv*+ba/b",          # best variant (720p on iview)
       "--remux-video", "mkv",
       "--write-subs", "--sub-langs", "en", "--embed-subs",
       "--concurrent-fragments", "2",
       "--fragment-retries", "10", "--retries", "5",
       "--sleep-requests", "0.4",
       "--no-mtime",
       "--no-progress"]


def log(msg):
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    print(line, flush=True)
    with open(LOG, "a") as f:
        f.write(line + "\n")


def sanitize(name):
    name = re.sub(r"[/:]", "-", name).strip()
    return re.sub(r"\s+", " ", name)


def house_prefix(vid):
    # iview house-series prefix, e.g. ZW3729A033S00 -> "ZW3729A"
    # (no trailing \d*: it would eat the episode number and make every
    # episode its own "season" — the Paddington bug)
    m = re.match(r"^([A-Z]{2}\d{4}[A-Z])", vid)
    return m.group(1) if m else vid


def load_queue():
    m = json.load(open("manifest.json"))
    queue = []  # {url, dir, name, show, kind}

    def add_tv(show, season, ep, title, vid, base="/data/media/tv"):
        sdir = f"{base}/{sanitize(show)}/Season {season:02d}"
        name = f"{sanitize(show)} - S{season:02d}E{ep:02d} - {sanitize(title)}"
        queue.append({"url": f"https://iview.abc.net.au/video/{vid}",
                      "dir": sdir, "name": name, "show": show, "kind": "tv"})

    def add_flat(show, title, vid, base="/data/media/kids-bedtime"):
        name = f"{sanitize(show)} - {sanitize(title)}" if title and title != vid else sanitize(show)
        queue.append({"url": f"https://iview.abc.net.au/video/{vid}",
                      "dir": base, "name": name, "show": show, "kind": "flat"})

    # --- full shows ---
    for slug, info in m["full_shows"].items():
        show, base, seasons = info["show_title"], info["base"], info["seasons"]
        if slug == "adventures-of-paddington":
            # split the series-0 pool by house prefix -> seasons by earliest pubDate
            pool = [e for eps in seasons.values() for e in eps
                    if not e["id"].startswith("MP")]
            groups = {}
            for e in pool:
                groups.setdefault(house_prefix(e["id"]), []).append(e)
            order = sorted(groups, key=lambda h: min(e["pubDate"] or "" for e in groups[h]))
            for snum, h in enumerate(order, start=1):
                eps = sorted(groups[h], key=lambda e: (e["pubDate"] or "", e["id"]))
                for i, e in enumerate(eps, start=1):
                    add_tv(show, snum, i, e["title"], e["id"])
            continue
        seasons = {s: [e for e in eps if not e["id"].startswith("MP")]
                    for s, eps in seasons.items()}
        solo_zero = list(seasons) == ["0"]
        for s, eps in seasons.items():
            snum = 1 if (solo_zero and base == "/data/media/tv") else int(s)
            if base == "/data/media/kids-bedtime":
                # bedtime library: flat files (BeddyByes)
                for i, e in enumerate(sorted(eps, key=lambda e: (e["pubDate"] or "", e["id"])), start=1):
                    add_flat(show, f"{i:02d} {e['title']}", e["id"])
            else:
                for i, e in enumerate(sorted(eps, key=lambda e: (e["pubDate"] or "", e["id"])), start=1):
                    add_tv(show, snum, i, e["title"], e["id"])

    # --- specific episodes ---
    for e in m["specific"]:
        show, vid, base = e["show_title"], e["id"], e["base"]
        title = e["title"] if e["title"] and e["title"] != vid else None
        if base == "/data/media/kids-bedtime":
            add_flat(show, title, vid)
            continue
        # TV single: rank within its iview series for a proper episode number
        by_series = show_episode_ids(e["slug"])
        snum = e["season"]
        ids = [v for v in by_series.get(str(snum), by_series.get(snum, []))]
        metas = [(v, program_meta(v)) for v in ids]
        metas = [(v, meta) for v, meta in metas if "_error" not in meta]
        metas.sort(key=lambda vm: (vm[1].get("pubDate") or "", vm[0]))
        ep = next((i for i, (v, _) in enumerate(metas, start=1) if v == vid), None)
        if ep is None:
            log(f"  !! {vid} not found in {e['slug']} series {snum} listing; numbering by title")
            add_tv(show, snum if snum else 1, 1, title or vid, vid)
        else:
            add_tv(show, snum, ep, title or vid, vid)

    return queue


def run_one(item):
    out = Path(item["dir"])
    out.mkdir(parents=True, exist_ok=True)
    target = out / (item["name"] + ".mkv")
    if target.exists():
        return "exists", item
    tmp = out / (item["name"] + ".%(ext)s")
    cmd = YDL + ["-o", str(tmp), item["url"]]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=1800)
    except subprocess.TimeoutExpired:
        return "timeout", item
    if r.returncode != 0:
        return "fail", item
    # yt-dlp may leave .mp4 if merge not needed; normalize to the expected name
    if not target.exists():
        for alt in out.glob(item["name"] + ".*"):
            if alt.suffix in (".mp4", ".mkv"):
                alt.rename(target)
                break
    return "ok" if target.exists() else "fail", item


def main():
    queue = load_queue()
    json.dump(queue, open(QUEUE_JSON, "w"), indent=1)
    log(f"queue built: {len(queue)} items")
    results = {"ok": 0, "exists": 0, "fail": 0}
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        for status, item in ex.map(run_one, queue):
            results[status] += 1
            if status == "fail":
                log(f"FAIL {item['name']} ({item['url']})")
            elif status == "ok":
                log(f"done {results['ok'] + results['exists']}/{len(queue)} {item['name']}")
    log(f"SUMMARY: {results}, total {len(queue)}")
    json.dump(results, open("results.json", "w"))


if __name__ == "__main__":
    main()
