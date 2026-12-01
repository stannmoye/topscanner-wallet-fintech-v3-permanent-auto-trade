/**
 * Sector art generator — writes the offline procedural SVG library that backs
 * the catalogue card imagery.
 *
 * Run from the repo root:
 *   node --import tsx scripts/generate-sector-art.ts
 *
 * For every sector in `shared/sector-art.ts` it writes
 * `SECTOR_ART_PER_SECTOR` tiny, minified SVGs to
 * `client/public/assets/sector-art/<sector>/<n>.svg`, plus a `manifest.json`
 * describing the library. The composition (gradient angle, decorative pattern,
 * highlight, glyph scale/rotation) is derived from a hash of `<sector>/<n>`, so
 * regeneration is byte-stable and the same record always renders the same
 * picture while neighbouring indices look clearly different.
 *
 * Total library size: 125 sectors × 80 = 10,000 images.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SECTOR_ART_DEFS,
  SECTOR_ART_GLYPHS,
  SECTOR_ART_PALETTES,
  SECTOR_ART_PER_SECTOR,
  SECTOR_ART_ROOT,
  SECTOR_ART_TOTAL,
  hashString,
  type SectorArtGlyph,
  type SectorArtPalette,
} from "../shared/sector-art.ts";

type Palette = { bg1: string; bg2: string; accent: string; glow: string };

const PALETTES: Record<SectorArtPalette, Palette> = {
  green: { bg1: "#0b3d2b", bg2: "#0e6b5c", accent: "#d8a028", glow: "#157a52" },
  emerald: { bg1: "#064e3b", bg2: "#0f9d6b", accent: "#facc15", glow: "#10b981" },
  teal: { bg1: "#115e59", bg2: "#14b8a6", accent: "#f59e0b", glow: "#2dd4bf" },
  cyan: { bg1: "#0e7490", bg2: "#0891b2", accent: "#fde047", glow: "#22d3ee" },
  blue: { bg1: "#1e3a8a", bg2: "#2563eb", accent: "#fbbf24", glow: "#3b82f6" },
  indigo: { bg1: "#312e81", bg2: "#4f46e5", accent: "#38bdf8", glow: "#6366f1" },
  violet: { bg1: "#4c1d95", bg2: "#7c3aed", accent: "#22d3ee", glow: "#8b5cf6" },
  purple: { bg1: "#6d28a5", bg2: "#9333ea", accent: "#f0abfc", glow: "#a855f7" },
  magenta: { bg1: "#86198f", bg2: "#c026d3", accent: "#fde68a", glow: "#d946ef" },
  pink: { bg1: "#9d174d", bg2: "#db2777", accent: "#fbcfe8", glow: "#ec4899" },
  rose: { bg1: "#881337", bg2: "#e11d48", accent: "#fecdd3", glow: "#f43f5e" },
  red: { bg1: "#7f1d1d", bg2: "#dc2626", accent: "#fecaca", glow: "#ef4444" },
  orange: { bg1: "#7c2d12", bg2: "#ea580c", accent: "#fde047", glow: "#f97316" },
  amber: { bg1: "#78350f", bg2: "#d97706", accent: "#fef3c7", glow: "#f59e0b" },
  gold: { bg1: "#713f12", bg2: "#b4841f", accent: "#fef9c3", glow: "#d8a028" },
  lime: { bg1: "#3f6212", bg2: "#65a30d", accent: "#d9f99d", glow: "#84cc16" },
  olive: { bg1: "#4d4a12", bg2: "#7f7d2e", accent: "#ecfccb", glow: "#a3a635" },
  brown: { bg1: "#4a2c17", bg2: "#7c4a24", accent: "#f5deb3", glow: "#9a5b2b" },
  slate: { bg1: "#1e293b", bg2: "#475569", accent: "#cbd5e1", glow: "#64748b" },
  steel: { bg1: "#111c2e", bg2: "#334155", accent: "#94a3b8", glow: "#475569" },
  charcoal: { bg1: "#0b1220", bg2: "#283449", accent: "#d8a028", glow: "#3b4a63" },
};

/** Deterministic PRNG (mulberry32) — the same seed always yields the same art. */
function rng(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value |= 0;
    value = (value + 0x6d2b79f5) | 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The glyph drawings, each authored in a 400×240 viewBox centred on (200,120).
 * `{a}` is replaced with the palette accent colour. Everything else is drawn in
 * white so it reads on every palette.
 */
const GLYPHS: Record<SectorArtGlyph, string> = {
  plane: '<path d="M200 58 L210 104 L256 132 L256 146 L210 128 L209 158 L232 178 L232 188 L200 176 L168 188 L168 178 L191 158 L190 128 L144 146 L144 132 L190 104 Z"/>',
  building: '<rect x="150" y="86" width="34" height="94" rx="3"/><rect x="188" y="66" width="34" height="114" rx="3"/><rect x="226" y="98" width="30" height="82" rx="3"/><g fill="#0b1220" opacity="0.22"><rect x="157" y="98" width="8" height="8"/><rect x="169" y="98" width="8" height="8"/><rect x="157" y="114" width="8" height="8"/><rect x="169" y="114" width="8" height="8"/><rect x="195" y="78" width="8" height="8"/><rect x="207" y="78" width="8" height="8"/><rect x="195" y="94" width="8" height="8"/><rect x="207" y="94" width="8" height="8"/><rect x="233" y="110" width="8" height="8"/><rect x="245" y="110" width="8" height="8"/></g>',
  chip: '<rect x="152" y="72" width="96" height="96" rx="12"/><rect x="180" y="100" width="40" height="40" rx="6" fill="{a}"/><g><rect x="166" y="60" width="7" height="14"/><rect x="186" y="60" width="7" height="14"/><rect x="206" y="60" width="7" height="14"/><rect x="226" y="60" width="7" height="14"/><rect x="166" y="166" width="7" height="14"/><rect x="186" y="166" width="7" height="14"/><rect x="206" y="166" width="7" height="14"/><rect x="226" y="166" width="7" height="14"/><rect x="140" y="86" width="14" height="7"/><rect x="140" y="106" width="14" height="7"/><rect x="140" y="126" width="14" height="7"/><rect x="140" y="146" width="14" height="7"/><rect x="246" y="86" width="14" height="7"/><rect x="246" y="106" width="14" height="7"/><rect x="246" y="126" width="14" height="7"/><rect x="246" y="146" width="14" height="7"/></g>',
  cow: '<rect x="128" y="104" width="112" height="52" rx="22"/><rect x="236" y="98" width="44" height="36" rx="12"/><polygon points="240,100 250,84 258,100"/><rect x="146" y="152" width="12" height="26" rx="4"/><rect x="176" y="152" width="12" height="26" rx="4"/><rect x="206" y="152" width="12" height="26" rx="4"/><rect x="118" y="100" width="9" height="42" rx="4"/><circle cx="262" cy="112" r="3.5" fill="#0b1220"/>',
  wheat: '<rect x="196" y="70" width="8" height="110" rx="4"/><g><ellipse cx="188" cy="86" rx="10" ry="6" transform="rotate(-40 188 86)"/><ellipse cx="212" cy="86" rx="10" ry="6" transform="rotate(40 212 86)"/><ellipse cx="188" cy="106" rx="10" ry="6" transform="rotate(-40 188 106)"/><ellipse cx="212" cy="106" rx="10" ry="6" transform="rotate(40 212 106)"/><ellipse cx="188" cy="126" rx="10" ry="6" transform="rotate(-40 188 126)"/><ellipse cx="212" cy="126" rx="10" ry="6" transform="rotate(40 212 126)"/><ellipse cx="200" cy="66" rx="8" ry="13"/></g>',
  seed: '<path d="M200 66 C224 96 234 112 234 130 A34 34 0 1 1 166 130 C166 112 176 96 200 66 Z"/><rect x="197" y="98" width="6" height="50" rx="3" fill="#0b1220" opacity="0.18"/>',
  apple: '<path d="M200 88 c-14 -12 -44 -6 -50 22 c-7 34 22 62 50 62 c28 0 57 -28 50 -62 c-6 -28 -36 -34 -50 -22 Z"/><rect x="196" y="64" width="8" height="24" rx="4"/><ellipse cx="216" cy="72" rx="16" ry="8" transform="rotate(-24 216 72)" fill="{a}"/>',
  grape: '<g><circle cx="200" cy="84" r="12"/><circle cx="182" cy="104" r="12"/><circle cx="218" cy="104" r="12"/><circle cx="164" cy="126" r="12"/><circle cx="200" cy="126" r="12"/><circle cx="236" cy="126" r="12"/><circle cx="182" cy="148" r="12"/><circle cx="218" cy="148" r="12"/><circle cx="200" cy="168" r="12"/></g><rect x="196" y="60" width="8" height="20" rx="4"/><ellipse cx="222" cy="66" rx="18" ry="9" transform="rotate(-20 222 66)" fill="{a}"/>',
  coffee: '<path d="M150 108 h86 v34 a34 34 0 0 1 -34 34 h-18 a34 34 0 0 1 -34 -34 Z"/><path d="M236 116 h14 a16 16 0 0 1 0 32 h-14" fill="none" stroke="#fff" stroke-width="8"/><g stroke="#fff" stroke-width="6" stroke-linecap="round" fill="none"><path d="M172 92 q6 -10 0 -20"/><path d="M196 92 q6 -10 0 -20"/><path d="M220 92 q6 -10 0 -20"/></g>',
  milk: '<rect x="176" y="60" width="48" height="20" rx="6"/><rect x="168" y="78" width="64" height="102" rx="12"/><rect x="180" y="106" width="40" height="46" rx="6" fill="{a}"/>',
  egg: '<ellipse cx="200" cy="128" rx="46" ry="60"/><ellipse cx="200" cy="128" rx="26" ry="36" fill="{a}"/>',
  fish: '<ellipse cx="192" cy="122" rx="62" ry="34"/><polygon points="252,122 292,96 292,148"/><circle cx="166" cy="114" r="5" fill="#0b1220"/>',
  flower: '<g><circle cx="200" cy="90" r="20"/><circle cx="200" cy="150" r="20"/><circle cx="156" cy="120" r="20"/><circle cx="244" cy="120" r="20"/><circle cx="169" cy="99" r="16"/><circle cx="231" cy="99" r="16"/><circle cx="169" cy="141" r="16"/><circle cx="231" cy="141" r="16"/></g><circle cx="200" cy="120" r="18" fill="{a}"/>',
  flask: '<path d="M186 62 h28 v26 l42 84 a8 8 0 0 1 -7 12 h-98 a8 8 0 0 1 -7 -12 l42 -84 Z"/><circle cx="188" cy="152" r="9" fill="#0b1220" opacity="0.2"/>',
  tractor: '<rect x="150" y="112" width="70" height="40" rx="8"/><rect x="196" y="86" width="40" height="30" rx="6"/><circle cx="166" cy="158" r="24"/><circle cx="230" cy="162" r="15"/><circle cx="166" cy="158" r="9" fill="#0b1220" opacity="0.2"/><rect x="214" y="106" width="54" height="8" rx="4"/>',
  factory: '<rect x="128" y="140" width="146" height="44"/><polygon points="128,140 160,116 160,140 192,116 192,140 224,116 224,140 256,116 256,140"/><rect x="188" y="70" width="22" height="52"/><g opacity="0.85"><circle cx="216" cy="64" r="12"/><circle cx="234" cy="52" r="15"/></g>',
  store: '<rect x="140" y="116" width="120" height="68" rx="4"/><polygon points="136,116 148,92 252,92 264,116"/><g fill="{a}"><rect x="150" y="96" width="12" height="20"/><rect x="174" y="96" width="12" height="20"/><rect x="198" y="96" width="12" height="20"/><rect x="222" y="96" width="12" height="20"/></g><rect x="186" y="146" width="28" height="38" fill="#0b1220" opacity="0.2"/>',
  tree: '<rect x="194" y="130" width="12" height="54" rx="4"/><circle cx="200" cy="104" r="34"/><circle cx="176" cy="120" r="24"/><circle cx="224" cy="120" r="24"/>',
  sapling: '<rect x="196" y="120" width="8" height="60" rx="4"/><ellipse cx="178" cy="116" rx="22" ry="12" transform="rotate(-30 178 116)"/><ellipse cx="222" cy="116" rx="22" ry="12" transform="rotate(30 222 116)"/><ellipse cx="200" cy="92" rx="14" ry="20"/>',
  recycle: '<g><path d="M200 74 l24 42 h-48 z"/><path d="M200 74 l24 42 h-48 z" transform="rotate(120 200 120)"/><path d="M200 74 l24 42 h-48 z" transform="rotate(240 200 120)"/></g><circle cx="200" cy="120" r="10" fill="#0b1220" opacity="0.25"/>',
  droplet: '<path d="M200 58 C238 108 250 128 250 148 A50 50 0 1 1 150 148 C150 128 162 108 200 58 Z"/>',
  sun: '<circle cx="200" cy="120" r="34"/><g stroke="#fff" stroke-width="8" stroke-linecap="round"><line x1="200" y1="60" x2="200" y2="76"/><line x1="200" y1="164" x2="200" y2="180"/><line x1="140" y1="120" x2="156" y2="120"/><line x1="244" y1="120" x2="260" y2="120"/><line x1="158" y1="78" x2="169" y2="89"/><line x1="231" y1="151" x2="242" y2="162"/><line x1="242" y1="78" x2="231" y2="89"/><line x1="169" y1="151" x2="158" y2="162"/></g>',
  turbine: '<rect x="196" y="118" width="8" height="66" rx="4"/><circle cx="200" cy="112" r="10"/><g><path d="M200 112 L200 56 L208 56 L206 112 Z"/><path d="M200 112 L200 56 L208 56 L206 112 Z" transform="rotate(120 200 112)"/><path d="M200 112 L200 56 L208 56 L206 112 Z" transform="rotate(240 200 112)"/></g>',
  water: '<g stroke="#fff" stroke-width="12" stroke-linecap="round" fill="none"><path d="M128 104 q24 -20 48 0 t48 0 t48 0"/><path d="M128 132 q24 -20 48 0 t48 0 t48 0"/><path d="M128 160 q24 -20 48 0 t48 0 t48 0"/></g>',
  battery: '<rect x="146" y="86" width="96" height="68" rx="10"/><rect x="242" y="106" width="14" height="28" rx="4"/><rect x="156" y="96" width="52" height="48" rx="6" fill="{a}"/><polygon points="206,96 192,126 208,126 194,158 226,116 208,116" fill="#0b1220" opacity="0.5"/>',
  grid: '<g stroke="#fff" stroke-width="6"><line x1="140" y1="90" x2="260" y2="90"/><line x1="140" y1="120" x2="260" y2="120"/><line x1="140" y1="150" x2="260" y2="150"/><line x1="170" y1="72" x2="170" y2="168"/><line x1="200" y1="72" x2="200" y2="168"/><line x1="230" y1="72" x2="230" y2="168"/></g><g fill="{a}"><circle cx="170" cy="90" r="7"/><circle cx="230" cy="120" r="7"/><circle cx="200" cy="150" r="7"/></g>',
  bulb: '<circle cx="200" cy="104" r="36"/><rect x="184" y="138" width="32" height="12" rx="4"/><rect x="188" y="150" width="24" height="8" rx="4"/><rect x="190" y="158" width="20" height="8" rx="4"/><g stroke="{a}" stroke-width="6" stroke-linecap="round"><line x1="200" y1="116" x2="200" y2="140"/><line x1="188" y1="128" x2="212" y2="128"/></g>',
  derrick: '<polygon points="176,170 200,60 224,170" fill="none" stroke="#fff" stroke-width="8"/><g stroke="#fff" stroke-width="6"><line x1="183" y1="140" x2="217" y2="140"/><line x1="189" y1="112" x2="211" y2="112"/><line x1="182" y1="148" x2="218" y2="122"/><line x1="218" y1="148" x2="182" y2="122"/></g><rect x="158" y="170" width="84" height="12" rx="4"/>',
  pickaxe: '<rect x="195" y="82" width="10" height="96" rx="5" transform="rotate(20 200 130)"/><path d="M148 100 q52 -34 104 0" fill="none" stroke="#fff" stroke-width="14" stroke-linecap="round"/>',
  atom: '<circle cx="200" cy="120" r="12"/><g fill="none" stroke="#fff" stroke-width="7"><ellipse cx="200" cy="120" rx="66" ry="26"/><ellipse cx="200" cy="120" rx="66" ry="26" transform="rotate(60 200 120)"/><ellipse cx="200" cy="120" rx="66" ry="26" transform="rotate(120 200 120)"/></g>',
  gem: '<polygon points="200,64 252,104 200,176 148,104"/><polygon points="200,64 224,104 200,120 176,104" fill="{a}"/><g stroke="#0b1220" opacity="0.25" stroke-width="3"><line x1="148" y1="104" x2="252" y2="104"/><line x1="176" y1="104" x2="200" y2="176"/><line x1="224" y1="104" x2="200" y2="176"/></g>',
  brick: '<g><rect x="140" y="88" width="118" height="24" rx="4"/><rect x="158" y="118" width="118" height="24" rx="4"/><rect x="140" y="148" width="118" height="24" rx="4"/></g>',
  box: '<polygon points="200,70 258,102 200,134 142,102"/><polygon points="142,102 200,134 200,182 142,150" fill-opacity="0.72"/><polygon points="258,102 200,134 200,182 258,150" fill-opacity="0.52"/>',
  shirt: '<path d="M162 74 l-30 22 16 26 16 -10 v72 h72 v-72 l16 10 16 -26 -30 -22 a34 34 0 0 1 -76 0 Z"/>',
  chair: '<rect x="168" y="76" width="64" height="14" rx="4"/><rect x="168" y="128" width="64" height="14" rx="4"/><rect x="168" y="90" width="10" height="52" rx="4"/><rect x="222" y="90" width="10" height="52" rx="4"/><rect x="172" y="142" width="10" height="34" rx="4"/><rect x="218" y="142" width="10" height="34" rx="4"/>',
  rocket: '<path d="M200 56 c22 24 30 56 30 86 h-60 c0 -30 8 -62 30 -86 Z"/><circle cx="200" cy="106" r="12" fill="{a}"/><polygon points="170,142 158,178 186,160"/><polygon points="230,142 242,178 214,160"/><path d="M188 162 q12 26 24 0" fill="{a}"/>',
  car: '<path d="M140 138 l16 -32 a14 14 0 0 1 12 -8 h64 a14 14 0 0 1 12 8 l16 32 Z"/><rect x="136" y="136" width="128" height="24" rx="8"/><circle cx="168" cy="164" r="16"/><circle cx="232" cy="164" r="16"/>',
  ship: '<path d="M138 130 h124 l-16 40 h-92 Z"/><rect x="156" y="104" width="26" height="24" rx="3"/><rect x="186" y="104" width="26" height="24" rx="3"/><rect x="216" y="104" width="26" height="24" rx="3" fill="{a}"/><rect x="186" y="86" width="26" height="16" rx="3"/><circle cx="240" cy="86" r="10" opacity="0.7"/>',
  train: '<rect x="146" y="76" width="108" height="72" rx="12"/><rect x="160" y="90" width="26" height="24" rx="4" fill="#0b1220" opacity="0.22"/><rect x="196" y="90" width="26" height="24" rx="4" fill="#0b1220" opacity="0.22"/><rect x="140" y="148" width="120" height="12" rx="6"/><circle cx="170" cy="164" r="12"/><circle cx="230" cy="164" r="12"/>',
  truck: '<rect x="116" y="98" width="116" height="60" rx="6"/><path d="M236 112 h30 l26 28 v18 h-56 Z"/><path d="M244 118 h22 l16 18 h-38 Z" fill="{a}"/><circle cx="152" cy="166" r="15"/><circle cx="246" cy="166" r="15"/><circle cx="152" cy="166" r="6" fill="#0b1220" opacity="0.3"/><circle cx="246" cy="166" r="6" fill="#0b1220" opacity="0.3"/>',
  gear: '<circle cx="200" cy="120" r="40"/><circle cx="200" cy="120" r="16" fill="#0b1220" opacity="0.3"/><g><rect x="190" y="60" width="20" height="20" rx="4"/><rect x="190" y="160" width="20" height="20" rx="4"/><rect x="140" y="110" width="20" height="20" rx="4"/><rect x="240" y="110" width="20" height="20" rx="4"/><rect x="152" y="72" width="18" height="18" rx="4" transform="rotate(45 161 81)"/><rect x="230" y="72" width="18" height="18" rx="4" transform="rotate(45 239 81)"/><rect x="152" y="150" width="18" height="18" rx="4" transform="rotate(45 161 159)"/><rect x="230" y="150" width="18" height="18" rx="4" transform="rotate(45 239 159)"/></g>',
  robot: '<rect x="172" y="60" width="56" height="44" rx="10"/><circle cx="188" cy="80" r="6" fill="{a}"/><circle cx="212" cy="80" r="6" fill="{a}"/><rect x="164" y="108" width="72" height="56" rx="10"/><rect x="148" y="112" width="12" height="44" rx="6"/><rect x="240" y="112" width="12" height="44" rx="6"/><rect x="196" y="46" width="8" height="16" rx="4"/>',
  ball: '<circle cx="200" cy="120" r="50"/><polygon points="200,96 222,112 214,138 186,138 178,112" fill="#0b1220" opacity="0.25"/><g stroke="#0b1220" opacity="0.25" stroke-width="4"><line x1="200" y1="96" x2="200" y2="72"/><line x1="222" y1="112" x2="246" y2="104"/><line x1="178" y1="112" x2="154" y2="104"/><line x1="214" y1="138" x2="230" y2="160"/><line x1="186" y1="138" x2="170" y2="160"/></g>',
  crane: '<rect x="186" y="70" width="14" height="106"/><rect x="100" y="66" width="180" height="12"/><rect x="240" y="78" width="6" height="30"/><rect x="228" y="108" width="30" height="18" rx="3"/><rect x="150" y="176" width="88" height="12" rx="4"/>',
  house: '<polygon points="200,66 268,122 132,122"/><rect x="150" y="122" width="100" height="64"/><rect x="186" y="146" width="28" height="40" fill="#0b1220" opacity="0.22"/><rect x="160" y="134" width="18" height="18" fill="{a}"/>',
  container: '<rect x="128" y="120" width="72" height="52" rx="4"/><rect x="206" y="120" width="72" height="52" rx="4" fill="{a}"/><rect x="168" y="70" width="72" height="44" rx="4"/>',
  code: '<g fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"><path d="M176 84 L140 120 L176 156"/><path d="M224 84 L260 120 L224 156"/></g><line x1="212" y1="72" x2="188" y2="168" stroke="{a}" stroke-width="10" stroke-linecap="round"/>',
  brain: '<path d="M200 68 a34 34 0 0 0 -34 20 a26 26 0 0 0 -12 44 a26 26 0 0 0 22 32 a30 30 0 0 0 24 12 Z"/><path d="M200 68 a34 34 0 0 1 34 20 a26 26 0 0 1 12 44 a26 26 0 0 1 -22 32 a30 30 0 0 1 -24 12 Z"/><g stroke="{a}" stroke-width="5" fill="none"><path d="M200 78 v90"/><path d="M178 104 q16 10 0 22"/><path d="M222 104 q-16 10 0 22"/></g>',
  lock: '<path d="M170 108 v-16 a30 30 0 0 1 60 0 v16" fill="none" stroke="#fff" stroke-width="14"/><rect x="152" y="108" width="96" height="76" rx="12"/><circle cx="200" cy="140" r="10" fill="{a}"/><rect x="196" y="146" width="8" height="20" rx="4" fill="{a}"/>',
  card: '<rect x="132" y="82" width="136" height="84" rx="12"/><rect x="132" y="104" width="136" height="16" fill="#0b1220" opacity="0.28"/><rect x="148" y="132" width="26" height="20" rx="4" fill="{a}"/><rect x="184" y="138" width="60" height="8" rx="4" fill="#0b1220" opacity="0.2"/>',
  cart: '<g fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"><path d="M140 78 h20 l18 74 h80"/><path d="M172 100 h96 l-14 48 h-72"/></g><circle cx="184" cy="170" r="12"/><circle cx="244" cy="170" r="12"/>',
  cloud: '<g><circle cx="176" cy="126" r="30"/><circle cx="216" cy="112" r="36"/><circle cx="244" cy="134" r="26"/><rect x="150" y="128" width="106" height="30" rx="15"/></g>',
  megaphone: '<path d="M158 102 l86 -30 v96 l-86 -30 Z"/><rect x="138" y="98" width="24" height="44" rx="9"/><g fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round"><path d="M258 98 q16 22 0 44"/><path d="M276 86 q28 34 0 68"/></g><rect x="176" y="140" width="14" height="32" rx="5"/>',
  film: '<rect x="130" y="76" width="140" height="88" rx="10"/><g fill="#0b1220" opacity="0.3"><rect x="142" y="86" width="12" height="12"/><rect x="142" y="106" width="12" height="12"/><rect x="142" y="126" width="12" height="12"/><rect x="142" y="146" width="12" height="12"/><rect x="246" y="86" width="12" height="12"/><rect x="246" y="106" width="12" height="12"/><rect x="246" y="126" width="12" height="12"/><rect x="246" y="146" width="12" height="12"/></g><polygon points="186,96 226,120 186,144" fill="{a}"/>',
  music: '<ellipse cx="172" cy="152" rx="20" ry="15" transform="rotate(-20 172 152)"/><ellipse cx="228" cy="140" rx="20" ry="15" transform="rotate(-20 228 140)"/><rect x="186" y="76" width="8" height="72"/><rect x="242" y="64" width="8" height="72"/><polygon points="186,76 250,64 250,86 186,98"/>',
  book: '<path d="M140 84 q30 -14 60 0 q30 -14 60 0 v66 q-30 -14 -60 0 q-30 -14 -60 0 Z"/><line x1="200" y1="86" x2="200" y2="150" stroke="{a}" stroke-width="6"/>',
  bank: '<polygon points="200,64 268,104 132,104"/><rect x="146" y="110" width="14" height="52"/><rect x="176" y="110" width="14" height="52"/><rect x="210" y="110" width="14" height="52"/><rect x="240" y="110" width="14" height="52"/><rect x="132" y="164" width="136" height="12" rx="3"/>',
  umbrella: '<path d="M132 122 a68 68 0 0 1 136 0 Z"/><rect x="196" y="122" width="8" height="44" rx="4"/><path d="M204 166 q0 16 -16 16" fill="none" stroke="#fff" stroke-width="8"/>',
  chart: '<g stroke="#fff" stroke-width="10" stroke-linecap="round"><line x1="140" y1="70" x2="140" y2="170"/><line x1="140" y1="170" x2="264" y2="170"/></g><rect x="156" y="120" width="20" height="50" fill="{a}"/><rect x="190" y="98" width="20" height="72"/><rect x="224" y="80" width="20" height="90"/>',
  bond: '<rect x="140" y="70" width="120" height="86" rx="8"/><g fill="#0b1220" opacity="0.22"><rect x="156" y="86" width="60" height="8" rx="4"/><rect x="156" y="104" width="88" height="8" rx="4"/><rect x="156" y="122" width="72" height="8" rx="4"/></g><circle cx="238" cy="168" r="20" fill="{a}"/>',
  leaf: '<path d="M200 176 C140 150 132 96 200 60 C268 96 260 150 200 176 Z"/><line x1="200" y1="168" x2="200" y2="70" stroke="#0b1220" opacity="0.22" stroke-width="5"/>',
  scale: '<rect x="196" y="66" width="8" height="76"/><rect x="150" y="140" width="100" height="10" rx="4"/><rect x="180" y="150" width="40" height="12" rx="4"/><line x1="140" y1="92" x2="260" y2="92" stroke="#fff" stroke-width="8"/><g fill="{a}"><polygon points="140,92 120,124 160,124"/><polygon points="260,92 240,124 280,124"/></g>',
  calculator: '<rect x="160" y="66" width="80" height="112" rx="10"/><rect x="172" y="78" width="56" height="24" rx="4" fill="{a}"/><g fill="#0b1220" opacity="0.3"><rect x="172" y="110" width="14" height="14" rx="3"/><rect x="193" y="110" width="14" height="14" rx="3"/><rect x="214" y="110" width="14" height="14" rx="3"/><rect x="172" y="132" width="14" height="14" rx="3"/><rect x="193" y="132" width="14" height="14" rx="3"/><rect x="214" y="132" width="14" height="14" rx="3"/></g>',
  briefcase: '<rect x="140" y="94" width="120" height="76" rx="10"/><rect x="182" y="76" width="36" height="20" rx="6" fill="none" stroke="#fff" stroke-width="8"/><rect x="140" y="118" width="120" height="10" fill="{a}"/>',
  users: '<circle cx="176" cy="100" r="22"/><path d="M138 170 a38 38 0 0 1 76 0 Z"/><circle cx="234" cy="106" r="18"/><path d="M204 170 a30 30 0 0 1 60 0 Z" fill-opacity="0.82"/>',
  shield: '<path d="M200 60 L256 80 v40 c0 40 -30 62 -56 74 c-26 -12 -56 -34 -56 -74 v-40 Z"/><polygon points="200,92 210,116 236,116 214,132 224,158 200,142 176,158 186,132 164,116 190,116" fill="{a}"/>',
  cross: '<rect x="176" y="70" width="48" height="112" rx="10"/><rect x="144" y="102" width="112" height="48" rx="10"/>',
  pill: '<rect x="150" y="96" width="100" height="50" rx="25" transform="rotate(-30 200 121)"/><rect x="150" y="96" width="50" height="50" rx="25" transform="rotate(-30 200 121)" fill="{a}"/>',
  dna: '<g fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round"><path d="M172 62 q56 58 0 116"/><path d="M228 62 q-56 58 0 116"/></g><g stroke="{a}" stroke-width="6" stroke-linecap="round"><line x1="176" y1="88" x2="224" y2="88"/><line x1="171" y1="120" x2="229" y2="120"/><line x1="176" y1="152" x2="224" y2="152"/></g>',
  gradcap: '<polygon points="200,70 272,104 200,138 128,104"/><rect x="152" y="120" width="96" height="30" rx="4"/><line x1="266" y1="106" x2="266" y2="146" stroke="{a}" stroke-width="6"/><circle cx="266" cy="150" r="8" fill="{a}"/>',
  landmark: '<polygon points="200,60 236,84 164,84"/><rect x="180" y="84" width="40" height="10"/><rect x="150" y="126" width="14" height="44"/><rect x="176" y="126" width="14" height="44"/><rect x="210" y="126" width="14" height="44"/><rect x="236" y="126" width="14" height="44"/><rect x="134" y="170" width="132" height="12" rx="3"/>',
  postal: '<rect x="132" y="86" width="136" height="82" rx="8"/><path d="M132 94 L200 140 L268 94" fill="none" stroke="{a}" stroke-width="8" stroke-linejoin="round"/>',
  heart: '<path d="M200 172 C120 122 128 72 172 72 c14 0 24 8 28 18 c4 -10 14 -18 28 -18 c44 0 52 50 -28 100 Z"/>',
  bolt: '<polygon points="216,58 150,132 194,132 184,182 250,104 206,104"/>',
};

type GradientDir = [number, number, number, number];
const GRADIENT_DIRS: GradientDir[] = [
  [0, 0, 1, 1], [0, 0, 0, 1], [0, 0, 1, 0.6], [0.2, 0, 1, 1],
  [0, 1, 1, 0], [0, 0.4, 1, 1], [0.1, 0, 0.9, 1], [0, 0, 0.7, 1],
];

function patternMarkup(kind: number, r: () => number): string {
  if (kind === 0) {
    // Diagonal speed-lines.
    let out = '<g stroke="#ffffff" opacity="0.07" stroke-width="3">';
    for (let i = 0; i < 9; i += 1) {
      const x = -120 + i * 60 + Math.floor(r() * 24);
      out += `<line x1="${x}" y1="240" x2="${x + 160}" y2="0"/>`;
    }
    return `${out}</g>`;
  }
  if (kind === 1) {
    // Dot field.
    let out = '<g fill="#ffffff" opacity="0.08">';
    for (let y = 24; y < 240; y += 40) {
      for (let x = 24; x < 400; x += 40) {
        if (r() > 0.45) out += `<circle cx="${x}" cy="${y}" r="3.5"/>`;
      }
    }
    return `${out}</g>`;
  }
  if (kind === 2) {
    // Fine grid.
    let out = '<g stroke="#ffffff" opacity="0.06" stroke-width="2">';
    for (let x = 20; x < 400; x += 34) out += `<line x1="${x}" y1="0" x2="${x}" y2="240"/>`;
    for (let y = 20; y < 240; y += 34) out += `<line x1="0" y1="${y}" x2="400" y2="${y}"/>`;
    return `${out}</g>`;
  }
  // Concentric rings.
  let out = '<g fill="none" stroke="#ffffff" opacity="0.08" stroke-width="3">';
  for (let i = 1; i <= 4; i += 1) out += `<circle cx="200" cy="120" r="${i * 46}"/>`;
  return `${out}</g>`;
}

/** Render one minified SVG for a sector image. */
function renderSvg(sector: string, index: number): string {
  const paletteKey = SECTOR_ART_PALETTES[sector];
  const palette = PALETTES[paletteKey] ?? PALETTES.green;
  const glyphKey = SECTOR_ART_GLYPHS[sector] ?? "briefcase";
  const seed = hashString(`${sector}/${index}`);
  const r = rng(seed);

  const [x1, y1, x2, y2] = GRADIENT_DIRS[index % GRADIENT_DIRS.length];
  const patternKind = (index >> 1) % 4;
  const glowX = Math.round(80 + r() * 240);
  const glowY = Math.round(30 + r() * 150);
  const glowR = Math.round(90 + r() * 70);
  const scale = 0.9 + (index % 6) * 0.03;
  const rotate = ((index * 13) % 9) - 4;
  const glyph = GLYPHS[glyphKey].replace(/\{a\}/g, palette.accent);

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 240" width="400" height="240" role="img" aria-label="${sector}">` +
    `<defs>` +
    `<linearGradient id="b" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">` +
    `<stop offset="0" stop-color="${palette.bg1}"/><stop offset="1" stop-color="${palette.bg2}"/>` +
    `</linearGradient>` +
    `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.32"/>` +
    `</linearGradient>` +
    `</defs>` +
    `<rect width="400" height="240" fill="url(#b)"/>` +
    `<circle cx="${glowX}" cy="${glowY}" r="${glowR}" fill="${palette.glow}" opacity="0.35"/>` +
    patternMarkup(patternKind, r) +
    `<g fill="#ffffff" opacity="0.95" transform="translate(200 120) rotate(${rotate}) scale(${scale.toFixed(2)}) translate(-200 -120)">${glyph}</g>` +
    `<rect y="140" width="400" height="100" fill="url(#s)"/>` +
    `</svg>`
  );
}

function main(): void {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(here, "..");
  const outDir = path.join(repoRoot, "client", "public", "assets", "sector-art");

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  let written = 0;
  let bytes = 0;
  const manifestSectors: Record<string, { label: string; count: number }> = {};

  for (const def of SECTOR_ART_DEFS) {
    const sectorDir = path.join(outDir, def.id);
    mkdirSync(sectorDir, { recursive: true });
    for (let index = 0; index < SECTOR_ART_PER_SECTOR; index += 1) {
      const svg = renderSvg(def.id, index);
      writeFileSync(path.join(sectorDir, `${index}.svg`), svg);
      written += 1;
      bytes += Buffer.byteLength(svg);
    }
    manifestSectors[def.id] = { label: def.label, count: SECTOR_ART_PER_SECTOR };
  }

  const manifest = {
    version: 1,
    generator: "scripts/generate-sector-art.ts",
    root: SECTOR_ART_ROOT,
    perSector: SECTOR_ART_PER_SECTOR,
    total: SECTOR_ART_TOTAL,
    sectors: manifestSectors,
  };
  const manifestPath = path.join(outDir, "manifest.json");
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  const kb = (bytes / 1024).toFixed(1);
  console.log(
    `Sector art generated: ${written} SVGs (${manifestSectors ? Object.keys(manifestSectors).length : 0} sectors) ` +
      `· ${kb} KiB total · manifest at ${path.relative(repoRoot, manifestPath)}`,
  );
  if (written !== SECTOR_ART_TOTAL) {
    throw new Error(`Expected ${SECTOR_ART_TOTAL} images, wrote ${written}`);
  }
}

main();
