#!/usr/bin/env python3
"""Enumerate ABC iview show episodes from the Next.js RSC flight data."""
import json
import re
import sys
import time
import urllib.request

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"


def fetch(url):
    import urllib.error
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code == 500 and attempt < 2:
                time.sleep(2)
                continue
            raise


def flight_text(html):
    chunks = re.findall(r'self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)', html)
    return "".join(json.loads('"' + c + '"') for c in chunks)


def bracket_match(s, start):
    """s[start] == '['; return index just past the matching ']' (string-aware)."""
    depth, i, in_str, esc = 0, start, False, False
    while i < len(s):
        c = s[i]
        if in_str:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
        else:
            if c == '"':
                in_str = True
            elif c == "[":
                depth += 1
            elif c == "]":
                depth -= 1
                if depth == 0:
                    return i + 1
        i += 1
    return -1


def parse_series_block(txt):
    """Parse one selectedSeries block: returns (season_label, [episode dicts])."""
    m = re.search(r'"selectedSeries":\{"id":"[\w-]+","key":"[^"]*","title":"([^"]*)"', txt)
    label = m.group(1) if m else None
    # episodes block: "episodes":{"title":"Season N","items":[ ... ]}
    i = txt.find('"episodes":')
    if i == -1:
        return label, []
    j = txt.find('"items":[', i)
    if j == -1:
        return label, []
    k = txt.find("[", j)
    end = bracket_match(txt, k)
    raw = txt[k:end]
    raw = re.sub(r'"\$(?:undefined|Q[\w$]*)"', "null", raw)  # RSC refs -> null
    try:
        items = json.loads(raw)
    except json.JSONDecodeError as e:
        print(f"  !! JSON parse failed: {e}", file=sys.stderr)
        items = []
    return label, items


def episode_ids(items):
    out = []
    for it in items or []:
        vid = it.get("id")
        if not vid:
            continue
        out.append({
            "id": vid,
            "subtitle": it.get("subtitle"),
            "duration": it.get("duration"),
            "published": it.get("additionalInfo"),
        })
    return out


def find_series_list(txt):
    """Find all series (numbers) referenced by the page: /series/<slug>/<N> links."""
    return sorted({int(n) for n in re.findall(r'"/series/[\w-]+/(\d+)"', txt)})


def enumerate_show(slug):
    url = f"https://iview.abc.net.au/show/{slug}"
    html = fetch(url)
    txt = flight_text(html)
    label, items = parse_series_block(txt)
    series = find_series_list(txt)
    result = {"slug": slug, "selected": label, "episodes": episode_ids(items),
              "series_refs": series, "pages": {0: [e["id"] for e in episode_ids(items)]}}
    # fetch each referenced series page (skip the one already captured = selected)
    sel_num = None
    if label and label.startswith("Season "):
        try:
            sel_num = int(label.split()[-1])
        except ValueError:
            pass
    for n in series:
        if n == sel_num:
            continue
        surl = f"https://iview.abc.net.au/show/{slug}/series/{n}"
        try:
            stxt = flight_text(fetch(surl))
        except Exception as e:
            print(f"  !! series page {n} failed: {e}", file=sys.stderr)
            continue
        slabel, sitems = parse_series_block(stxt)
        result["pages"][n] = [e["id"] for e in episode_ids(sitems)]
    return result


def program_meta(vid):
    """Per-episode canonical metadata from the programs API."""
    import urllib.error
    url = f"https://iview.abc.net.au/api/programs/{vid}"
    req = urllib.request.Request(url, headers={"User-Agent": UA,
                                               "Referer": "https://iview.abc.net.au/"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        return {"_error": str(e)}


if __name__ == "__main__":
    slug = sys.argv[1]
    res = enumerate_show(slug)
    print(f"show: {slug}")
    print(f"selected series: {res['selected']}  (refs on page: {res['series_refs']})")
    for n in sorted(res["pages"]):
        ids = res["pages"][n]
        print(f"  series {n}: {len(ids)} episodes -> {ids[:4]}{'...' if len(ids) > 4 else ''}")
    if "--meta" in sys.argv and res["episodes"]:
        meta = program_meta(res["episodes"][0]["id"])
        print("  first episode meta:", json.dumps({k: meta.get(k) for k in
              ("seriesTitle", "title", "pubDate", "duration", "channel")}, indent=2))
