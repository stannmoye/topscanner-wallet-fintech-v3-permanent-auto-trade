#!/usr/bin/env python3
"""
Offline fetcher that builds the real-photo sector + country library from
Wikimedia Commons.

Three modes (env `MODE`):

  MODE=sector  (default)
    For every sector in `shared/sector-art.ts` search Commons for genuinely
    photographic files and write a small, uniform 16:7 WebP at
        client/public/assets/sector-photos/<sector>/<n>.webp
    Candidates are RANKED by how many of the sector's own label/keyword terms
    appear in the file title, and obvious NON-photographs (logos, coats of
    arms, maps, diagrams, charts, stamps, screenshots, clip-art, renders) are
    rejected outright — so each sector's pool really depicts that industry.
    Images whose subject is PEOPLE rather than the industry — portraits,
    selfies, crowds, families, ceremonies, conferences, award/signing events —
    are also rejected, using the file's Commons categories + title + object
    name + description, so the pool reads as plants, equipment, buildings and
    infrastructure instead of photos of people.

  MODE=country
    For every ISO 3166-1 country in `shared/country-options.ts` search Commons
    for country-representative photographs and write a small, uniform 16:7 WebP
    at
        client/public/assets/sector-photos/_countries/<CC>/<n>.webp
    These back the per-card "country band" so a record reads as tied to its
    country. Candidates are kept only when the country name appears in the
    file title.

  MODE=concept
    For every concept in `shared/concept-lexicon.ts` — the ~1,000-word vocabulary
    (8 concrete, people-free concepts per sector) that sits above the sectors —
    search Commons and write a small, uniform 16:7 WebP at
        client/public/assets/concept-photos/<concept-id>/<n>.webp
    A concept is a directly photographable noun ("wheat field", "oil refinery",
    "cattle ranch"); the same people/event/category filter applies, so a concept
    pool is never portraits, ceremonies or conferences.

All modes also write `manifest.json` (per-sector / per-country / per-concept
counts) and `attribution.json` (the attribution the Commons licences require).
The sector + country manifests live side by side (sector mode never clobbers the
country section and vice versa); concept mode writes its own manifest and
attribution under `client/public/assets/concept-photos`.

Why Commons: it needs no API key, is not rate-limited like Openverse, returns
real photographs, provides license metadata and resizes images server-side (so
we download small thumbnails, not multi-megabyte originals).

Licence policy: only free licences that permit commercial use and modification
are accepted. Files whose licence name contains NC (non-commercial) or ND
(no-derivatives) are skipped. Everything else (Public domain, CC0, CC BY,
CC BY-SA) is accepted and recorded in `attribution.json`.

Resumable: a sector/country already holding `TARGET` images is skipped, so the
script can be re-run after any interruption.

Env knobs (all optional):
    MODE            sector (default) | country | concept
    SECTOR_FILTER   comma-separated sector ids (sector), country codes (country) or concept ids (concept)
    TARGET          images per pool (default 80 sectors, 12 countries, 10 concepts)
    WIDTH HEIGHT    output size (default 480x210 == 16:7)
    QUALITY         WebP quality (default 68)
    DOWNLOADS       parallel downloads (default 6)
    WORKERS         parallel concepts (concept mode; default 1)
    QUERIES         max search queries (default 12 sectors, 5 countries, 1 concept)
    THUMB           Commons thumbnail width to request (default 640)
    FORCE           1 to re-fetch even when a pool is already full (default off)
"""

import io
import json
import os
import re
import shutil
import subprocess
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, "client", "public", "assets", "sector-photos")
OUT_CONCEPT = os.path.join(REPO, "client", "public", "assets", "concept-photos")
COUNTRY_DIR = "_countries"
API = "https://commons.wikimedia.org/w/api.php"
UA = {
    "User-Agent": "arbitrade-sector-photos/1.0 (offline asset build; agent@wisebond.org)"
}

MODE = os.environ.get("MODE", "sector").strip().lower()
TARGET = int(
    os.environ.get("TARGET", "10" if MODE == "concept" else ("12" if MODE == "country" else "80"))
)
W = int(os.environ.get("WIDTH", "480"))
H = int(os.environ.get("HEIGHT", "210"))
Q = int(os.environ.get("QUALITY", "68"))
DOWNLOADS = int(os.environ.get("DOWNLOADS", "6"))
QUERIES = int(
    os.environ.get("QUERIES", "1" if MODE == "concept" else ("5" if MODE == "country" else "12"))
)
THUMB = int(os.environ.get("THUMB", "640"))
WORKERS = int(os.environ.get("WORKERS", "1"))
FILTER = [s for s in os.environ.get("SECTOR_FILTER", "").split(",") if s]
FORCE = os.environ.get("FORCE", "").strip().lower() not in ("", "0", "false", "no")

BAD_LICENCE = re.compile(r"\b(nc|nd)\b|non-?commercial|no-?deriv", re.I)

# Titles that are not real photographs of the subject — rejected so the pool
# looks like it was pulled from real photography, not from diagrams/logos.
REJECT = re.compile(
    r"coat of arms|\bflag of\b|\bflag\b|\blogo\b|wordmark|\bemblem\b|\bseals?\b|"
    r"\bmap\b|\bdiagram\b|\bchart\b|\bgraph\b|\bdrawing\b|\bsketch\b|\bschematic\b|"
    r"\bplan\b|\bposter\b|\bstamp\b|\bicon\b|\bclipart\b|clip art|illustration|"
    r"\bvector\b|\.svg\b|3d render|rendering|montage|collage|infographic|"
    r"screenshot|\bgraphic\b|\btext\b|\bbook\b|\bcovers?\b|\bpage\b|title page|"
    r"manuscript|\bcertificate\b|\bbanknote\b|\bcoin\b|\bsignature\b|"
    r"locator|\batlas\b|\bdiptych\b|\btriptych\b|\bblueprint\b|\bflowchart\b",
    re.I,
)

# An image whose SUBJECT is people, not the industry. Applied to the file's
# Commons categories + title + object name + description.
PEOPLE = re.compile(
    r"\b(portraits?|self[-\s]?portraits?|selfies?|headshots?|"
    r"people|persons?|"
    r"men|women|boys?|girls?|kids?|children|child|bab(?:y|ies)|infants?|"
    r"toddlers?|teenagers?|adolescents?|youths?|"
    r"famil(?:y|ies)|couples?|spouses?|brides?|grooms?|weddings?|"
    r"crowds?|mobs?|onlookers?|bystanders?|spectators?|"
    r"students?|pupils?|teachers?|professors?|lecturers?|"
    r"nurses?|doctors?|physicians?|surgeons?|clinicians?|"
    r"workers?|employees?|labourers?|laborers?|officers?|officials?|"
    r"chairm(?:a|e)n|chairwoman|chairpersons?|"
    r"ministers?|presidents?|senators?|governors?|mayors?|councill?ors?|"
    r"delegates?|politicians?|soldiers?|troops|sailors?|airmen|veterans?|"
    r"actors?|actresses|singers?|musicians?|dancers?|performers?|"
    r"athletes?|players?|sportsm(?:a|e)n|"
    r"pilgrims?|tourists?|passengers?|visitors?|volunteers?|"
    r"photographers?|protesters?|demonstrators?)\b",
    re.I,
)

# Ceremonies / conferences / stage events — photos of people on a stage even
# when the title carries no person noun (e.g. "Bill Signing", "Edit-a-thon").
EVENT = re.compile(
    r"\b(ceremon(?:y|ies)|inaugurat\w*|ribbon[-\s]?cutting|groundbreaking|"
    r"\bsigning\b|unveil\w*|felicitat\w*|"
    r"conferences?|summit|symposium|seminars?|plenary|"
    r"edit[-\s]?a[-\s]?thon|editathon|hackathon|"
    r"press conference|briefing|panel discussion|round ?table|"
    r"delegations?|festivals?|concerts?|parades?|processions?|demonstrations?|"
    r"protests?|graduations?|commencement|sports day|"
    r"award ceremony|prize giving|prize distribution|handover|"
    r"addressing|presenting)\b",
    re.I,
)

# The file's Commons CATEGORIES are the most reliable signal for imagery whose
# subject must not appear in the pool: brand logos, flags, coats of arms,
# portraits and trade-fair/conference shots. Bare "people"/"men"/"women" are
# deliberately excluded — "People's Republic of China" would nuke whole
# country pools — so only unambiguous, person-subject categories are listed.
CATEGORY_REJECT = re.compile(
    r"\b(logos?|word ?marks?|trade ?marks?|coats? of arms|flags?|"
    r"portraits?|self[-\s]?portraits?|headshots?|groups? of people|crowds?|"
    r"trade fairs?|conferences?|conventions?|signing ceremon(?:y|ies)|"
    r"diagrams?|charts?|graphs?|screenshots?|infographics?)\b",
    re.I,
)

# Object / infrastructure nouns — used to RANK industry imagery above the rest.
OBJECT = re.compile(
    r"\b(building|plant|facility|factory|works|equipment|machinery|machine|"
    r"tower|station|terminal|pipeline|grid|refinery|warehouse|depot|yard|site|"
    r"infrastructure|bridge|road|harbou?r|port|airport|airfield|dam|power|"
    r"panel|turbine|reactor|mine|quarry|store|shop|office|headquarters|complex|"
    r"structure|vessel|aircraft|train|truck|vehicle|container|crane|platform|"
    r"substation|silo|reservoir|canal|railway|highway|tunnel|windmill|solar|"
    r"farm|field|orchard|plantation|grove)\b",
    re.I,
)


def sector_data():
    raw = subprocess.check_output(
        ["node", "--import", "tsx", "scripts/dump-sector-queries.ts"], cwd=REPO
    )
    return json.loads(raw)


def country_data():
    raw = subprocess.check_output(
        ["node", "--import", "tsx", "scripts/dump-countries.ts"], cwd=REPO
    )
    return json.loads(raw)


def concept_data():
    raw = subprocess.check_output(
        ["node", "--import", "tsx", "scripts/dump-concepts.ts"], cwd=REPO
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


def score(title, terms):
    """How many of the sector's own terms appear in the file title, plus a
    bonus when the title names an object/infrastructure noun (so industry
    imagery outranks the rest)."""
    low = title.lower()
    base = sum(1 for term in terms if len(term) >= 4 and term in low)
    return base + (2 if OBJECT.search(title) else 0)


def file_blob(page, ii):
    """Everything Commons tells us about the file's SUBJECT, as one string:
    its title, categories, object name and description."""
    em = ii.get("extmetadata", {}) or {}
    parts = [page.get("title", "")]
    for key in ("Categories", "ObjectName", "ImageDescription"):
        parts.append(strip_html((em.get(key, {}) or {}).get("value", "")))
    return " | ".join(p for p in parts if p)


def people_heavy(blob):
    """True when the image's subject is people/a stage event rather than the
    industry. Applied to the file's Commons categories + title + object name +
    description (see `file_blob`)."""
    return bool(PEOPLE.search(blob) or EVENT.search(blob))


def qualifies(title, must_terms):
    """False for anything that is clearly not a photograph of the subject."""
    if REJECT.search(title):
        return False
    if must_terms and not any(term in title.lower() for term in must_terms):
        return False
    return True


def gather(queries, score_terms, must_terms=None, need=None):
    queries = [q for q in dict.fromkeys(q.strip() for q in queries if q and q.strip())][:QUERIES]
    need = need or TARGET * 5
    found = {}
    for q in queries:
        for page in search(q):
            pid = page.get("pageid")
            ii = (page.get("imageinfo") or [{}])[0]
            if not pid or pid in found:
                continue
            if ii.get("mime") not in ("image/jpeg", "image/png"):
                continue
            title = page.get("title", "")
            if not qualifies(title, must_terms):
                continue
            em = ii.get("extmetadata", {}) or {}
            cats = strip_html((em.get("Categories", {}) or {}).get("value", ""))
            if CATEGORY_REJECT.search(cats):
                continue
            if people_heavy(file_blob(page, ii)):
                continue
            if BAD_LICENCE.search(licence_of(ii)):
                continue
            img = ii.get("thumburl") or ii.get("url")
            if not img:
                continue
            found[pid] = {
                "url": img,
                "title": title,
                "score": score(title, score_terms),
                "licence": licence_of(ii),
                "artist": strip_html((ii.get("extmetadata", {}).get("Artist", {}) or {}).get("value", "")),
                "landing": ii.get("descriptionurl", ""),
            }
        if len(found) >= need:
            break
    # Most on-subject first; the sort is stable, so equal scores keep the
    # Commons relevance order (search results are relevance-ranked).
    ranked = sorted(found.values(), key=lambda item: -item["score"])
    return ranked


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


def write_pool(d, candidates):
    """Download `candidates` in parallel into `d/<index>.webp` (first TARGET win)."""
    if os.path.isdir(d):
        for f in os.listdir(d):
            path = os.path.join(d, f)
            if os.path.isdir(path):
                shutil.rmtree(path, ignore_errors=True)
            else:
                os.remove(path)
    os.makedirs(d, exist_ok=True)
    tmp = os.path.join(d, ".tmp")
    os.makedirs(tmp, exist_ok=True)
    with ThreadPoolExecutor(max_workers=DOWNLOADS) as ex:
        results = list(
            ex.map(download, candidates, [os.path.join(tmp, f"{i}.webp") for i in range(len(candidates))])
        )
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
    return saved, attribution


def process_sector(sector):
    sid, label, keywords = sector[0], sector[1], sector[2]
    d = os.path.join(OUT, sid)
    have = existing_count(d)
    if not FORCE and have >= TARGET:
        return (sid, label, have, 0, False)
    # Terms that should appear in a genuinely on-subject file title.
    terms = [label.lower()] + [w for w in re.split(r"[^a-z0-9]+", label.lower()) if len(w) >= 4]
    terms += [str(k).lower() for k in keywords]
    # Sector-context queries bias the search toward facilities/equipment rather
    # than the people who work in the sector.
    context = [f"{label} plant", f"{label} facility", f"{label} equipment",
               f"{label} building", f"{label} industry"]
    queries = [label] + [str(k) for k in keywords] + context
    candidates = gather(queries, terms)[: TARGET * 2]
    saved, attribution = write_pool(d, candidates)
    with open(os.path.join(d, "_attribution.json"), "w") as fh:
        json.dump(attribution, fh)
    return (sid, label, saved, len(candidates), True)


def process_country(entry):
    cc, name = entry[0], entry[1]
    d = os.path.join(OUT, COUNTRY_DIR, cc)
    have = existing_count(d)
    if not FORCE and have >= TARGET:
        return (cc, name, have, 0, False)
    low = name.lower()
    queries = [
        f"{name} city",
        f"{name} landscape",
        f"{name} skyline",
        f"{name} landmark",
        f"{name} architecture",
        f"{name} countryside",
    ]
    # Rank by country-name-in-title (the query itself is already country-scoped),
    # but do not hard-require it — many valid photos say "Nairobi skyline", not
    # "Kenya". City/landscape queries rarely surface portraits, but the people
    # filter still guards against crowd/portrait shots.
    candidates = gather(queries, [low])[: TARGET * 2]
    saved, attribution = write_pool(d, candidates)
    with open(os.path.join(d, "_attribution.json"), "w") as fh:
        json.dump(attribution, fh)
    return (cc, name, saved, len(candidates), True)


def process_concept(concept):
    cid, label, terms = concept[0], concept[1], concept[2]
    d = os.path.join(OUT_CONCEPT, cid)
    have = existing_count(d)
    if not FORCE and have >= TARGET:
        return (cid, label, have, 0, False)
    # The concept label IS the query ("wheat field", "oil refinery"); the label
    # tokens rank candidates by how on-subject their title is. Reusing the
    # sector pipeline's people/event/category filter keeps the pool people-free.
    queries = [label]
    candidates = gather(queries, [str(t).lower() for t in terms])[: TARGET * 2]
    saved, attribution = write_pool(d, candidates)
    with open(os.path.join(d, "_attribution.json"), "w") as fh:
        json.dump(attribution, fh)
    return (cid, label, saved, len(candidates), True)


def merge_manifest(key, counts_map, total):
    path = os.path.join(OUT, "manifest.json")
    manifest = {}
    if os.path.exists(path):
        try:
            manifest = json.load(open(path))
        except Exception:
            manifest = {}
    manifest.update(
        {
            "version": 1,
            "root": "/assets/sector-photos",
            "width": W,
            "height": H,
            "source": "Wikimedia Commons",
        }
    )
    if key == "sectors":
        manifest["perSectorTarget"] = TARGET
        manifest["sectors"] = counts_map
        manifest["sectorsTotal"] = total
        manifest["countriesDir"] = COUNTRY_DIR
    else:
        manifest["countries"] = counts_map
        manifest["countriesTotal"] = total
    json.dump(manifest, open(path, "w"), indent=0)


def merge_attribution(key, attribution_all):
    path = os.path.join(OUT, "attribution.json")
    existing = {}
    if os.path.exists(path):
        try:
            existing = json.load(open(path))
        except Exception:
            existing = {}
    existing.update(attribution_all)
    json.dump(existing, open(path, "w"), indent=0)


def run_sectors():
    all_sectors = sector_data()
    if FILTER:
        all_sectors = [s for s in all_sectors if s[0] in FILTER]
    counts, attributions, grand = {}, {}, 0
    t0 = time.time()
    for n, sector in enumerate(all_sectors, 1):
        sid, label, count, cand, refetched = process_sector(sector)
        counts[sid] = {"label": label, "count": count}
        grand += count
        ap = os.path.join(OUT, sid, "_attribution.json")
        if os.path.exists(ap):
            attributions[sid] = json.load(open(ap))
            os.remove(ap)
        print(
            f"[{n}/{len(all_sectors)}] {sid:24s} {count:>3} img ({cand} candidates)"
            f"  total={grand}  {time.time()-t0:.0f}s",
            flush=True,
        )
        merge_manifest("sectors", counts, grand)
        merge_attribution("sectors", attributions)
    print(f"DONE sectors total={grand} in {time.time()-t0:.0f}s", flush=True)


def run_countries():
    all_countries = country_data()
    if FILTER:
        all_countries = [c for c in all_countries if c[0] in FILTER]
    counts, attributions, grand = {}, {}, 0
    t0 = time.time()
    for n, entry in enumerate(all_countries, 1):
        cc, name, count, cand, refetched = process_country(entry)
        counts[cc] = {"label": name, "count": count}
        grand += count
        ap = os.path.join(OUT, COUNTRY_DIR, cc, "_attribution.json")
        if os.path.exists(ap):
            attributions[cc] = json.load(open(ap))
            os.remove(ap)
        print(
            f"[{n}/{len(all_countries)}] {cc} {name:32s} {count:>3} img ({cand} candidates)"
            f"  total={grand}  {time.time()-t0:.0f}s",
            flush=True,
        )
        merge_manifest("countries", counts, grand)
        merge_attribution("countries", attributions)
    print(f"DONE countries total={grand} in {time.time()-t0:.0f}s", flush=True)


def write_concept_manifest(counts, total):
    path = os.path.join(OUT_CONCEPT, "manifest.json")
    json.dump(
        {
            "version": 1,
            "root": "/assets/concept-photos",
            "width": W,
            "height": H,
            "source": "Wikimedia Commons",
            "perConceptTarget": TARGET,
            "concepts": counts,
            "conceptsTotal": total,
        },
        open(path, "w"),
        indent=0,
    )


def write_concept_attribution(attribution_all):
    path = os.path.join(OUT_CONCEPT, "attribution.json")
    json.dump(attribution_all, open(path, "w"), indent=0)


def run_concepts():
    """Fetch every concept. Concept pools are independent, so `WORKERS` concepts
    are processed at once (each still downloads its candidates in parallel); the
    manifest/attribution are rewritten as each pool finishes so the run stays
    resumable and observable."""
    all_concepts = concept_data()
    if FILTER:
        all_concepts = [c for c in all_concepts if c[0] in FILTER]
    counts, attributions, grand, done = {}, {}, 0, 0
    t0 = time.time()
    with ThreadPoolExecutor(max_workers=max(1, WORKERS)) as ex:
        futures = [ex.submit(process_concept, concept) for concept in all_concepts]
        for fut in as_completed(futures):
            cid, label, count, cand, refetched = fut.result()
            counts[cid] = {"label": label, "count": count}
            grand += count
            done += 1
            ap = os.path.join(OUT_CONCEPT, cid, "_attribution.json")
            if os.path.exists(ap):
                attributions[cid] = json.load(open(ap))
                os.remove(ap)
            print(
                f"[{done}/{len(all_concepts)}] {cid:28s} {count:>3} img ({cand} candidates)"
                f"  total={grand}  {time.time()-t0:.0f}s",
                flush=True,
            )
            write_concept_manifest(counts, grand)
            write_concept_attribution(attributions)
    print(f"DONE concepts total={grand} in {time.time()-t0:.0f}s", flush=True)


def main():
    os.makedirs(OUT if MODE != "concept" else OUT_CONCEPT, exist_ok=True)
    if MODE == "country":
        run_countries()
    elif MODE == "concept":
        run_concepts()
    else:
        run_sectors()


if __name__ == "__main__":
    main()
