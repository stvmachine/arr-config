#!/usr/bin/env python3
"""Build the full download manifest for the requested iview shows/episodes."""
import json
import re
import sys
import time
import urllib.request
import urllib.error
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

from iview_enum import fetch, flight_text

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"

FULL_SHOWS = {
    "flower-and-flour":              "/data/media/tv",
    "rafi-the-wishing-wizard":       "/data/media/tv",
    "knee-high-spies":               "/data/media/tv",
    "adventures-of-paddington":      "/data/media/tv",
    "supertato":                     "/data/media/tv",
    "city-island":                   "/data/media/tv",
    "beddybyes":                     "/data/media/kids-bedtime",  # sleep content
}

SPECIFIC = [
    # (slug, video id, target base dir)
    ("superkitties",                  "ZW5117A072S00", "/data/media/tv"),
    ("iron-man-and-his-awesome-friends", "ZW5119A029S00", "/data/media/tv"),
    ("santiago-of-the-seas",           "ZW4860A006S00", "/data/media/tv"),
    ("gurtha-nharana-lullaby",         "CH2429S001S00", "/data/media/kids-bedtime"),
    ("piki-lullaby",                  "CH2329H001S00", "/data/media/kids-bedtime"),
    ("ninganah-lullaby",              "CH2229H001S00", "/data/media/kids-bedtime"),
    ("marringa-lullaby",              "CK2164H001S00", "/data/media/kids-bedtime"),
    ("tjitji-lullaby",                "CK2050H001S00", "/data/media/kids-bedtime"),
    ("guess-how-much-i-love-you",     "ZX1091A017S00", "/data/media/kids-bedtime"),
    ("bing",                          "ZX9673A032S00", "/data/media/kids-bedtime"),
]


def program_meta(vid):
    url = f"https://iview.abc.net.au/api/programs/{vid}"
    req = urllib.request.Request(url, headers={"User-Agent": UA,
                                               "Referer": "https://iview.abc.net.au/"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except (urllib.error.HTTPError, urllib.error.URLError, json.JSONDecodeError) as e:
            if attempt == 2:
                return {"_error": str(e)}
            time.sleep(1)


def show_episode_ids(slug):
    """Return {series_num: [video ids]} from the show page + all series pages."""
    by_series = defaultdict(list)
    seen = set()

    def absorb(url):
        try:
            txt = flight_text(fetch(url))
        except Exception as e:
            print(f"    !! {url}: {e}", file=sys.stderr)
            return set()
        found = set()
        for s, v in re.findall(r'"deeplink":"/show/[\w-]+/series/(\d+)/video/(\w+)"', txt):
            found.add((int(s), v))
        return found

    pages = {f"https://iview.abc.net.au/show/{slug}"}
    first = absorb(list(pages)[0])
    series_nums = {s for s, _ in first}
    # also discover other series referenced by the series selector links
    try:
        txt = flight_text(fetch(f"https://iview.abc.net.au/show/{slug}"))
        series_nums |= {int(n) for n in re.findall(r'"/series/[\w-]+/(\d+)"', txt)}
    except Exception:
        pass
    for n in sorted(series_nums):
        pages.add(f"https://iview.abc.net.au/show/{slug}/series/{n}")

    with ThreadPoolExecutor(max_workers=4) as ex:
        for found in ex.map(absorb, sorted(pages)):
            for s, v in found:
                if v not in seen:
                    seen.add(v)
                    by_series[s].append(v)
    return dict(by_series)


def sanitize(name):
    return re.sub(r"[/:]", "-", name).strip()


def build_episode_target(show_title, season, ep_num, ep_title, base):
    sdir = f"{base}/{sanitize(show_title)}/Season {season:02d}"
    fname = f"{sanitize(show_title)} - S{season:02d}E{ep_num:02d} - {sanitize(ep_title)}"
    return sdir, fname


def ep_sort_key(vm):
    """Order episodes by the numeric id suffix (original production order),
    falling back to pubDate for ids without a numeric suffix."""
    vid, meta = vm
    m = re.match(r"^[A-Z]{2}\d{4}[A-Z](\d+)S", vid)
    if m:
        return (0, int(m.group(1)), "")
    return (1, 0, meta.get("pubDate") or "")


def main():
    manifest = {"full_shows": {}, "specific": [], "skipped": []}

    for slug, base in FULL_SHOWS.items():
        print(f"== enumerating {slug} ==", file=sys.stderr)
        by_series = show_episode_ids(slug)
        total = sum(len(v) for v in by_series.values())
        print(f"   {len(by_series)} series, {total} episodes", file=sys.stderr)
        entries = []
        # validate + enrich all episodes via programs API (parallel)
        all_ids = [(s, v) for s, vids in sorted(by_series.items()) for v in vids]
        with ThreadPoolExecutor(max_workers=8) as ex:
            metas = list(ex.map(lambda sv: (sv[0], sv[1], program_meta(sv[1])), all_ids))
        # order within series by id suffix (production order), assign numbers
        per_series = defaultdict(list)
        show_title = slug.replace("-", " ").title()
        for s, vid, meta in metas:
            if "_error" in meta:
                manifest["skipped"].append({"id": vid, "slug": slug, "reason": meta["_error"]})
                continue
            show_title = meta.get("seriesTitle") or show_title
            per_series[s].append((vid, meta))
        seasons = {}
        for s, lst in sorted(per_series.items()):
            lst.sort(key=ep_sort_key)
            eps = []
            for i, (vid, meta) in enumerate(lst, start=1):
                m = re.match(r"Series\s+(\d+)\s+(.*)$", meta.get("title") or "")
                ep_title = (m.group(2) if m else meta.get("title") or "").strip() or f"Episode {i}"
                if not m and not ep_title:
                    ep_title = f"Episode {i}"
                seasons.setdefault(str(s), []).append({
                    "id": vid,
                    "season": s,
                    "episode": i,
                    "title": ep_title,
                    "pubDate": meta.get("pubDate"),
                    "duration": int(meta["duration"]) if str(meta.get("duration") or "").isdigit() else None,
                })
        manifest["full_shows"][slug] = {
            "show_title": show_title, "base": base, "seasons": seasons,
        }

    for slug, vid, base in SPECIFIC:
        meta = program_meta(vid)
        if "_error" in meta:
            manifest["skipped"].append({"id": vid, "slug": slug, "reason": meta["_error"]})
            continue
        m = re.match(r"Series\s+(\d+)\s+(.*)$", meta.get("title") or "")
        ep_title = (m.group(2) if m else meta.get("title") or "").strip() or vid
        manifest["specific"].append({
            "id": vid, "slug": slug, "base": base,
            "show_title": meta.get("seriesTitle") or slug,
            "season": int(m.group(1)) if m else 0,
            "title": ep_title,
            "pubDate": meta.get("pubDate"),
            "duration": int(meta["duration"]) if str(meta.get("duration") or "").isdigit() else None,
        })

    json.dump(manifest, open("manifest.json", "w"), indent=1)

    # human summary
    for slug, info in manifest["full_shows"].items():
        n = sum(len(v) for v in info["seasons"].values())
        mins = sum(e["duration"] or 0 for v in info["seasons"].values() for e in v) / 60
        print(f"{info['show_title']}: {n} eps, {mins:.0f} min, seasons {sorted(info['seasons'])} -> {info['base']}")
    for e in manifest["specific"]:
        print(f"single: {e['show_title']} S{e['season']:02d} {e['title']} ({e['duration'] and e['duration']//60} min) {e['id']}")
    for s in manifest["skipped"]:
        print(f"SKIPPED {s['id']} ({s['slug']}): {s['reason']}")


if __name__ == "__main__":
    main()
