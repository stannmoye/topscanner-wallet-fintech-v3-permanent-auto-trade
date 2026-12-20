#!/usr/bin/env python3
"""
Generate a <theme>-theme.css customer design layer that mirrors the Gold Luxe
reference design in *everything* (structure, layout, feature suite, responsive
composition, hero art composition) changing ONLY the theme colour.

Gold Luxe is the reference implementation. Each output is a faithful recolour
twin:
  * Every gold-scoped rule (:root[data-arb-theme="gold-luxe"] ... ) is copied,
    re-scoped to the target theme, and its colour values in the GOLD hue band
    (warm amber/brown/gold, hue ~20-78 deg) are rotated into the target theme's
    colour band, preserving lightness/saturation/alpha.
  * Neutral (navy/white/grey) and semantic (green/red/blue/violet) hues are kept.
  * Gold artwork (the bull raster, candlesticks/globe SVG line art) is kept as the
    same asset but recoloured with a hue-rotate filter, so only its colour changes.
  * Selector branches that target OTHER themes (e.g. the shared Gold+Clean-light
    :is(...) groups) are removed, so the twin never paints another theme.

The output is regenerated from source, never hand-edited.

Usage:
    python3 scripts/build-theme-twin.py                # build every configured theme
    python3 scripts/build-theme-twin.py emerald-finance
    python3 scripts/build-theme-twin.py aurora-modern emerald-finance
"""
import re, colorsys, sys

ROOT = "client/src"
GOLD_THEME = f"{ROOT}/gold-luxe-theme.css"
OVERRIDES = f"{ROOT}/customer-theme-overrides.css"

GOLD_TOKEN = '[data-arb-theme="gold-luxe"]'

# Per-target-theme configuration. `rotate` maps the reference (Gold) accent hue
# (~43deg) onto the target theme's accent hue; `band` clamps the rotated gold
# band (~20-78deg) into the target colour band.
THEMES = {
    "aurora-modern": {
        "label": "Aurora Modern",
        "rotate": 141.0,            # gold ~46deg -> cyan ~187deg
        "band": (163.0, 205.0),
        "band_label": "Aurora cyan band (~163-205deg)",
    },
    "emerald-finance": {
        "label": "Emerald Finance",
        "rotate": 112.0,            # gold ~43deg -> emerald ~155deg
        "band": (134.0, 176.0),
        "band_label": "Emerald green band (~134-176deg)",
    },
}

# hue band treated as "the gold theme colour" (same for every twin)
SOURCE_BAND_LO, SOURCE_BAND_HI = 20.0, 78.0

GOLDQ = re.compile(r'\[data-arb-theme="gold-luxe"\]')
# a full non-gold theme guard: :root[data-arb-theme="x"][data-arb-theme]...
OTHER_GUARD = re.compile(r'(?::root)?\[data-arb-theme="(?!gold-luxe)[^"]+"\](?:\[data-arb-theme\])*')
ANY_GUARD = re.compile(r'\[data-arb-theme="([^"]+)"\]')
ART_RE = re.compile(r"url\(/gold-(?:bull\.png|market-candlesticks\.svg|globe\.svg)\)")
PSEUDO_RE = re.compile(r"::(?:before|after)")
# Conditional group at-rules whose inner rules are selector-scoped and must be
# filtered; every other at-rule (@keyframes, @font-face, @property, ...) is a
# leaf block and is copied verbatim instead of being recursed into.
GROUP_AT = ("@media", "@supports", "@container", "@layer", "@scope", "@document")

# ----- per-build state, set by build() -------------------------------------
TARGET_THEME = ""
TARGET_TOKEN = ""
ROTATE = 0.0
CLAMP_LO, CLAMP_HI = 0.0, 0.0
# Keyframe names referenced by the retained rules; only these definitions are
# emitted (afSheen, referenced by a non-gold rule, is intentionally dropped).
REF_KEYFRAMES = set()


def read(path):
    return open(path, encoding="utf-8").read()


def strip_comments(s):
    return re.sub(r"/\*.*?\*/", "", s, flags=re.S)


def remap_hue(h):
    if not (SOURCE_BAND_LO <= h <= SOURCE_BAND_HI):
        return h
    # Rotate the gold band into the target band, wrapping into the target band's
    # circle before clamping so the result is independent of the wrap point.
    nh = h + ROTATE
    while nh < CLAMP_LO:
        nh += 360.0
    while nh >= CLAMP_LO + 360.0:
        nh -= 360.0
    return max(CLAMP_LO, min(CLAMP_HI, nh))


def map_rgb(r, g, b):
    r, g, b = r / 255.0, g / 255.0, b / 255.0
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    hd = h * 360.0
    nh = remap_hue(hd)
    if nh == hd:
        return r, g, b
    r2, g2, b2 = colorsys.hls_to_rgb(nh / 360.0, l, s)
    return r2, g2, b2


def to_hex(r, g, b):
    return "#%02x%02x%02x" % (round(r * 255), round(g * 255), round(b * 255))


def map_hex(match):
    raw = match.group(0)
    body = raw[1:]
    if len(body) == 3:
        body = "".join(c * 2 for c in body)
    if len(body) not in (6, 8):
        return raw
    r = int(body[0:2], 16); g = int(body[2:4], 16); b = int(body[4:6], 16)
    nr, ng, nb = map_rgb(r, g, b)
    suffix = body[6:] if len(body) == 8 else ""
    return to_hex(nr, ng, nb) + suffix


def map_rgba(match):
    func = match.group(1)
    inside = match.group(2)
    if func in ("hsl", "hsla"):
        return match.group(0)
    parts = [p.strip() for p in re.split(r"[,/]", inside) if p.strip() != ""]
    if len(parts) < 3:
        return match.group(0)
    try:
        r = float(parts[0]); g = float(parts[1]); b = float(parts[2])
        alpha = parts[3] if len(parts) > 3 else None
    except ValueError:
        return match.group(0)
    nr, ng, nb = map_rgb(r, g, b)
    rr = round(nr * 255); gg = round(ng * 255); bb = round(nb * 255)
    if alpha is not None:
        return f"rgba({rr},{gg},{bb},{alpha})"
    return f"rgb({rr},{gg},{bb})"


def map_encoded_hex(match):
    r = int(match.group(1), 16); g = int(match.group(2), 16); b = int(match.group(3), 16)
    nr, ng, nb = map_rgb(r, g, b)
    return "%23" + to_hex(nr, ng, nb)[1:]


def recolour(text):
    text = re.sub(r"#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b", map_hex, text)
    text = re.sub(r"(rgba?)\(([^()]*)\)", map_rgba, text)
    text = re.sub(r"%23([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})", map_encoded_hex, text)
    return text


def extract_chunks(css):
    """Split a stylesheet into top-level chunks: comments and rule/at-rule blocks."""
    chunks = []
    i, n = 0, len(css)
    while i < n:
        if css[i].isspace():
            i += 1; continue
        start = i
        if css[i:i + 2] == "/*":
            end = css.find("*/", i + 2)
            end = n if end < 0 else end + 2
            chunks.append(css[start:end]); i = end; continue
        depth = 0
        while i < n:
            c = css[i]
            if c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    i += 1; break
            elif c == ";" and depth == 0:
                i += 1; break
            elif c == "/" and css[i:i + 2] == "/*" and depth == 0:
                e = css.find("*/", i + 2)
                i = n if e < 0 else e + 2; continue
            i += 1
        chunks.append(css[start:i])
    return chunks


def split_top_level(text, sep=","):
    """Split on `sep` only at bracket/paren depth 0, ignoring separators inside
    (), [] and quoted strings."""
    parts, buf, depth, quote = [], [], 0, None
    for ch in text:
        if quote:
            buf.append(ch)
            if ch == quote:
                quote = None
            continue
        if ch in ("'", '"'):
            quote = ch; buf.append(ch); continue
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth -= 1
        if ch == sep and depth == 0:
            parts.append("".join(buf)); buf = []
        else:
            buf.append(ch)
    parts.append("".join(buf))
    return parts


def clean_empty_slots(s):
    """After removing a member from :is(a, b) style lists, collapse the empty
    slots left behind (e.g. `:is(x,)` -> `:is(x)`, `,,` -> `,`)."""
    prev = None
    while prev != s:
        prev = s
        s = re.sub(r"\(\s*,", "(", s)
        s = re.sub(r",\s*\)", ")", s)
        s = re.sub(r",\s*,", ",", s)
    return s


def filter_selector(prelude):
    """Keep only selector branches that carry the Gold guard, strip every other
    theme guard, then flip the Gold guard to the target theme guard."""
    kept = []
    for branch in split_top_level(prelude, ","):
        if not GOLDQ.search(branch):
            continue
        branch = OTHER_GUARD.sub("", branch)
        branch = clean_empty_slots(branch)
        branch = GOLDQ.sub(TARGET_TOKEN, branch)
        if branch.strip():
            kept.append(branch)
    return ",".join(kept)


def inject_filter(body):
    """Prepend the artwork hue-rotate to an existing `filter` declaration, or add
    one when the rule has none, so the shared gold artwork renders in the target
    theme colour."""
    rotate = "hue-rotate(%ddeg) saturate(1.08)" % int(ROTATE)
    if "filter:" in body:
        return re.sub(r"filter:\s*", "filter: " + rotate + " ", body, count=1)
    stripped = body.rstrip()
    sep = "" if stripped.endswith(";") or stripped == "" else ";"
    return stripped + sep + " filter: " + rotate + " !important;"


def chunk_body(chunk):
    """Return (prelude, body, tail) for a block chunk, or (None, None, None)."""
    brace = chunk.find("{")
    if brace < 0:
        return None, None, None
    depth, j, n = 0, brace, len(chunk)
    while j < n:
        if chunk[j] == "{":
            depth += 1
        elif chunk[j] == "}":
            depth -= 1
            if depth == 0:
                j += 1; break
        j += 1
    return chunk[:brace], chunk[brace + 1:j - 1], chunk[j:]


def collect_keyframes(css):
    """Map every @keyframes name (including ones nested in group at-rules) to
    its defining chunk."""
    defined = {}

    def walk(text):
        for chunk in extract_chunks(text):
            brace = chunk.find("{")
            if brace < 0:
                continue
            prelude, body, _ = chunk_body(chunk)
            head = prelude.lstrip()
            if head.startswith("@"):
                m = re.match(r"@keyframes\s+([^\s{]+)", head)
                if m:
                    defined[m.group(1)] = chunk
                elif head.startswith(GROUP_AT):
                    walk(body)

    walk(css)
    return defined


def collect_animation_refs(css):
    """Collect the `animation`/`animation-name` values of every rule that carries
    the Gold guard (the rules that survive into the twin)."""
    refs = []

    def walk(text):
        for chunk in extract_chunks(text):
            brace = chunk.find("{")
            if brace < 0:
                continue
            prelude, body, _ = chunk_body(chunk)
            head = prelude.lstrip()
            if head.startswith("@"):
                if head.startswith(GROUP_AT):
                    walk(body)
                continue
            if GOLDQ.search(prelude):
                refs.extend(re.findall(r"animation(?:-name)?\s*:\s*([^;}]*)", body))

    walk(css)
    return " ".join(refs)


def select_keyframes(raw):
    """Names of keyframes that the retained Gold rules actually animate."""
    defined = collect_keyframes(raw)
    anim_text = collect_animation_refs(raw)
    chosen = {name for name in defined if re.search(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", anim_text)}
    return chosen, defined


def transform_rule(chunk):
    prelude, body, tail = chunk_body(chunk)
    if prelude is None:
        return ""
    head = prelude.lstrip()
    if head.startswith("@"):
        if head.startswith(GROUP_AT):
            inner = transform(body)
            if inner.strip() == "":
                return ""
            return prelude + "{" + inner + "}" + tail
        # Leaf at-rules (@keyframes, @font-face, @property, ...) carry no
        # per-theme selector, so copy them verbatim; keep a @keyframes only when
        # a retained rule animates it.
        m = re.match(r"@keyframes\s+([^\s{]+)", head)
        if m and m.group(1) not in REF_KEYFRAMES:
            return ""
        return chunk
    new_prelude = filter_selector(prelude)
    if new_prelude.strip() == "":
        return ""
    if PSEUDO_RE.search(new_prelude) and ART_RE.search(body):
        body = inject_filter(body)
    return new_prelude + "{" + body + "}" + tail


def transform(css):
    """Recursively rebuild a stylesheet, keeping Gold-scoped rules only and
    carrying each kept rule's preceding comment block along with it."""
    out, buffer = [], ""
    for chunk in extract_chunks(css):
        if chunk.lstrip().startswith("/*"):
            buffer += chunk
            continue
        rebuilt = transform_rule(chunk)
        if rebuilt.strip() == "":
            buffer = ""
            continue
        out.append(buffer + rebuilt)
        buffer = ""
    return "".join(out)


def build(theme):
    global TARGET_THEME, TARGET_TOKEN, ROTATE, CLAMP_LO, CLAMP_HI
    if theme not in THEMES:
        raise SystemExit(f"unknown theme '{theme}'; known: {', '.join(THEMES)}")
    cfg = THEMES[theme]
    TARGET_THEME = theme
    TARGET_TOKEN = f'[data-arb-theme="{theme}"]'
    ROTATE = cfg["rotate"]
    CLAMP_LO, CLAMP_HI = cfg["band"]
    label = cfg["label"]
    out_path = f"{ROOT}/{theme}-theme.css"

    overrides = read(OVERRIDES)
    gold_theme = read(GOLD_THEME)

    # Every chunk is passed through `transform`, which keeps only Gold-scoped
    # rules (and the comment blocks that introduce them). The file-identity
    # header of gold-luxe-theme.css is dropped so the twin carries one header.
    gold_chunks = extract_chunks(gold_theme)
    if gold_chunks and gold_chunks[0].lstrip().startswith("/*"):
        gold_chunks = gold_chunks[1:]
    ov_chunks = extract_chunks(overrides)
    gold_rule_count = sum(1 for c in gold_chunks if GOLDQ.search(strip_comments(c)))
    ov_rule_count = sum(1 for c in ov_chunks if GOLDQ.search(strip_comments(c)))
    sys.stderr.write(f"[{theme}] gold-theme gold rules: {gold_rule_count}  override gold rules: {ov_rule_count}\n")

    raw = "\n".join(gold_chunks) + "\n" + "\n".join(ov_chunks)
    chosen_keyframes, defined_keyframes = select_keyframes(raw)
    REF_KEYFRAMES.clear()
    REF_KEYFRAMES.update(chosen_keyframes)
    sys.stderr.write(f"[{theme}] keyframes kept {sorted(chosen_keyframes)} of {sorted(defined_keyframes)}\n")

    body = transform(raw)
    # The transform rewrites the selector guards, but preserved doc comments may
    # still name the reference theme's attribute; flip those too.
    body = body.replace(GOLD_TOKEN, TARGET_TOKEN)
    body = recolour(body)

    header = f"""/*
 * ARBITRADE {label.upper()} — CUSTOMER PORTAL ONLY
 * -----------------------------------------------------------------------------
 * Faithful recolour twin of the Gold Luxe reference design layer. Owner request:
 * {label} must match Gold Luxe in every design aspect and structure, with
 * ONLY the theme colour changed.
 *
 * Generated from gold-luxe-theme.css + the Gold-scoped rules of
 * customer-theme-overrides.css by scripts/build-theme-twin.py. Do not hand-edit;
 * regenerate with:  python3 scripts/build-theme-twin.py {theme}
 *
 * Transform: identical structure/selectors/declarations, scoped to
 * {TARGET_TOKEN}, with the gold hue band (~20-78deg) rotated
 * to the {cfg["band_label"]}; neutral and semantic hues are preserved;
 * the same hero artworks are recoloured with a hue-rotate filter. Gold+other-theme
 * shared selector groups are narrowed to {label} so no other theme is painted.
 * No admin selectors, no other-theme selectors, no DOM, no logic.
 */
"""
    final = header + body + "\n"
    open(out_path, "w", encoding="utf-8").write(final)

    # sanity
    if GOLD_TOKEN in final:
        sys.stderr.write(f"[{theme}] WARNING: gold attribute still present\n")
    leaked = sorted({g for g in ANY_GUARD.findall(final) if g != theme})
    if leaked:
        sys.stderr.write(f"[{theme}] WARNING: another theme attribute still present: {leaked}\n")
    if final.count("{") != final.count("}"):
        sys.stderr.write(f"[{theme}] WARNING: brace mismatch {final.count('{')} vs {final.count('}')}\n")
    sys.stderr.write(f"[{theme}] wrote {out_path}: {final.count(chr(10))} lines, {len(final)} bytes\n")


def main(argv):
    themes = argv[1:] or list(THEMES)
    for theme in themes:
        build(theme)


if __name__ == "__main__":
    main(sys.argv)
