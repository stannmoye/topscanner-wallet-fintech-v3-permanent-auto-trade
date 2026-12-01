#!/usr/bin/env python3
"""
Offline fetcher that builds the real-photo sector library from Wikimedia
Commons.

For every sector in `shared/sector-art.ts` it searches Commons for genuinely
photographic files, downloads the server-resized thumbnail and re-encodes it as
a small, uniform 16:7 WebP at

    client/public/assets/sector-photos/<sector>/<n>.webp

plus `manifest.json` (per-sector counts) and `attribution.json` (the
attribution the Commons licences require).

Why Commons: it needs no API key, is not rate-limited like Openverse, returns
real photographs, provides license metadata and resizes images server-side (so
we download small thumbnails, not multi-megabyte originals).

Licence policy: only free licences that permit commercial use and modification
are accepted. Files whose licence name contains NC (non-commercial) or ND
(no-derivatives) are skipped. Everything else (Public domain, CC0, CC BY,
CC BY-SA) is accepted and recorded in `attribution.json`.

Resumable: a sector already holding `TARGET` images is skipped, so the script
can be re-run after any interruption.

Env knobs (all optional):
    SECTOR_FILTER   comma-separated sector ids to restrict the run
    TARGET          images per sector (default 80)
    WIDTH HEIGHT    output size (default 480x210 == 16:7)
    QUALITY         WebP quality (default 68)
    DOWNLOADS       parallel downloads per sector (default 6)
    QUERIES         max search queries per sector (default 8)
    THUMB           Commons thumbnail width to request (default 640)
"""

import io
import json
import os
import re
import subprocess
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "client", "public", "assets", "sector-photos")
API = "https://commons.wikimedia.org/w/api.php"
UA = {
    "User-Agent": "arbitrade-sector-photos/1.0 (offline asset build; agent@wisebond.org)"
}

TARGET = int(os.environ.get("TARGET", "80"))
W = int(os.environ.get("WIDTH", "480"))
H = int(os.environ.get("HEIGHT", "210"))
Q = int(os.environ.get("QUALITY", "68"))
DOWNLOADS = int(os.environ.get("DOWNLOADS", "6"))
QUERIES = int(os.environ.get("QUERIES", "8"))
THUMB = int(os.environ.get("THUMB", "640"))
FILTER = [s for s in os.environ.get("SECTOR_FILTER", "").split(",") if s]

BAD_LICENCE = re.compile(r"\b(nc|nd)\b|non-?commercial|no-?deriv", re.I)


def sectors():
    raw = subprocess.check_output(
        ["node", "--import", "tsx", "scripts/dump-sector-queries.ts"], cwd=REPO
    )
    return json.loads(raw)


def api(params):
    params = {**params, "format": "json"}
    req = urllib.request.Request(API + "?" + urllib.parse.urlencode(params), headers=UA)
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception:
            if attempt == 2:
                return {}
            time.sleep(1.0 + attempt)
    return {}


def strip_html(value):
    return re.sub(r"<[^>]+>", "", value or "").strip()


def licence_of(ii):
    em = ii.get("extmetadata", {}) or {}
    name = strip_html((em.get("LicenseShortName", {}) or {}).get("value", ""))
    if not name:
        # UsageTerms sometimes carries the raw licence string
        name = strip_html((em.get("UsageTerms", {}) or {}).get("value", ""))
    return name


def search(query, limit=50):
    d = api(
        {
            "action": "query",
            "generator": "search",
            "gsrsearch": f"{query} filetype:bitmap",
            "gsrnamespace": "6",
            "gsrlimit": str(limit),
            "prop": "imageinfo",
            "iiprop": "url|mime|extmetadata|size",
            "iiurlwidth": str(THUMB),
        }
    )
    return list((d.get("query", {}).get("pages", {}) or {}).values())


def gather(sector_id, label, keywords):
    queries = []
    for q in [label] + list(keywords):
        q = (q or "").strip()
        if q and q.lower() not in [x.lower() for x in queries]:
            queries.append(q)
    queries = queries[:QUERIES]
    found = {}
    need = TARGET * 3
    for q in queries:
        for page in search(q):
            pid = page.get("pageid")
            ii = (page.get("imageinfo") or [{}])[0]
            if not pid or pid in found:
                continue
            if ii.get("mime") not in ("image/jpeg", "image/png"):
                continue
            if BAD_LICENCE.search(licence_of(ii)):
                continue
            img = ii.get("thumburl") or ii.get("url")
            if not img:
                continue
            found[pid] = {
                "url": img,
                "title": page.get("title", ""),
                "licence": licence_of(ii),
                "artist": strip_html((ii.get("extmetadata", {}).get("Artist", {}) or {}).get("value", "")),
                "landing": ii.get("descriptionurl", ""),
            }
        if len(found) >= need:
            break
    return [found[k] for k in sorted(found)]


def download(item, path):
    try:
        req = urllib.request.Request(item["url"], headers=UA)
        with urllib.request.urlopen(req, timeout=45) as r:
            raw = r.read()
        from PIL import Image, ImageOps

        im = Image.open(io.BytesIO(raw)).convert("RGB")
        im = ImageOps.fit(im, (W, H), method=Image.LANCZOS)
        im.save(path, "WEBP", quality=Q, method=5)
        return {
            "file": os.path.basename(path),
            "title": item["title"][:160],
            "artist": item["artist"][:120],
            "licence": item["licence"],
            "landing": item["landing"],
        }
    except Exception:
        return None


def existing_count(d):
    if not os.path.isdir(d):
        return 0
    return len([f for f in os.listdir(d) if f.endswith(".webp")])


def process(sector):
    sid, label, keywords = sector[0], sector[1], sector[2]
    d = os.path.join(OUT, sid)
    have = existing_count(d)
    if have >= TARGET:
        return (sid, label, have, 0)
    if os.path.isdir(d):
        for f in os.listdir(d):
            os.remove(os.path.join(d, f))
    os.makedirs(d, exist_ok=True)

    candidates = gather(sid, label, keywords)[: TARGET * 2]
    tmp = os.path.join(d, ".tmp")
    os.makedirs(tmp, exist_ok=True)
    with ThreadPoolExecutor(max_workers=DOWNLOADS) as ex:
        results = list(ex.map(download, candidates, [os.path.join(tmp, f"{i}.webp") for i in range(len(candidates))]))

    saved, index, attribution = 0, 0, []
    for rec in results:
        if not rec or saved >= TARGET:
            continue
        os.replace(os.path.join(tmp, rec["file"]), os.path.join(d, f"{index}.webp"))
        rec["file"] = f"{index}.webp"
        rec["index"] = index
        attribution.append(rec)
        saved += 1
        index += 1
    for f in os.listdir(tmp):
        os.remove(os.path.join(tmp, f))
    os.rmdir(tmp)
    with open(os.path.join(d, "_attribution.json"), "w") as fh:
        json.dump(attribution, fh)
    return (sid, label, saved, len(candidates))


def main():
    os.makedirs(OUT, exist_ok=True)
    all_sectors = sectors()
    if FILTER:
        all_sectors = [s for s in all_sectors if s[0] in FILTER]
    manifest_sectors, attribution_all, grand = {}, {}, 0
    t0 = time.time()
    for n, sector in enumerate(all_sectors, 1):
        sid, label, count, cand = process(sector)
        manifest_sectors[sid] = {"label": label, "count": count}
        grand += count
        ap = os.path.join(OUT, sid, "_attribution.json")
        if os.path.exists(ap):
            attribution_all[sid] = json.load(open(ap))
            os.remove(ap)
        print(
            f"[{n}/{len(all_sectors)}] {sid:24s} {count:>3} img ({cand} candidates)"
            f"  total={grand}  {time.time()-t0:.0f}s",
            flush=True,
        )
        json.dump(
            {
                "version": 1,
                "root": "/assets/sector-photos",
                "width": W,
                "height": H,
                "source": "Wikimedia Commons",
                "perSectorTarget": TARGET,
                "total": grand,
                "sectors": manifest_sectors,
            },
            open(os.path.join(OUT, "manifest.json"), "w"),
            indent=0,
        )
        json.dump(attribution_all, open(os.path.join(OUT, "attribution.json"), "w"), indent=0)
    print(f"DONE total={grand} in {time.time()-t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
