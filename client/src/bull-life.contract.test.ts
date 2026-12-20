import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./bull-life.css", import.meta.url), "utf8");
const component = readFileSync(new URL("./components/CustomerBullLife.tsx", import.meta.url), "utf8");
const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const main = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");

describe("Living bull — Gold Luxe welcome-hero prototype", () => {
  it("wires the overlay and behaviour hook into the welcome hero", () => {
    expect(app).toContain('import { CustomerBullLife } from "@/components/CustomerBullLife"');
    expect(app).toContain('<section className="customer-market-hero is-bull-live"><CustomerBullLife/>');
  });

  it("loads the prototype stylesheet last for the customer routes", () => {
    expect(main).toContain('await import("./bull-life.css")');
    // Loaded after the theme layers so its composed transform wins the cascade.
    expect(main.indexOf('await import("./bull-life.css")')).toBeGreaterThan(
      main.indexOf('await import("./emerald-finance-theme.css")'),
    );
  });

  it("schedules random combinations of behaviours and cleans up", () => {
    // Classes are built as `bull-${behaviour}`; the pool names each behaviour.
    expect(component).toContain("bull-${b}");
    for (const behaviour of ["fire", "turn", "stomp", "sway", "snort"]) {
      expect(component).toContain(`"${behaviour}"`);
      expect(css).toContain(`bull-${behaviour}`);
    }
    expect(component).toMatch(/Math\.random\(\)/);
    expect(component).toContain("closest(\".customer-market-hero\")");
    expect(component).toContain("prefers-reduced-motion: reduce");
    expect(component).toContain("clearTimeout");
    expect(component).toContain('className="customer-bull-life"');
    expect(component).toContain('aria-hidden="true"');
  });

  it("registers the custom properties the bull transform animates", () => {
    for (const prop of ["--bull-tx", "--bull-ty", "--bull-bs", "--bull-ry"]) {
      expect(css).toContain(`@property ${prop}`);
    }
  });

  it("composes the animated transform with the theme's mirrored bull", () => {
    const liveRule = css.slice(
      css.indexOf(".customer-market-hero.is-bull-live::after"),
      css.indexOf(".customer-market-hero.is-bull-live.bull-fire::after"),
    );
    expect(liveRule).toContain("transform: scaleX(-1)");
    expect(liveRule).toContain("translateX(var(--bull-tx");
    expect(liveRule).toContain("rotateY(var(--bull-ry");
    expect(liveRule).toContain("scale(var(--bull-bs");
    expect(liveRule).toContain("!important");
  });

  it("ships the fire, ember, smoke and dust effects with their keyframes", () => {
    for (const cls of ["bull-aura", "bull-fire", "bull-flame", "bull-mouth", "bull-embers", "bull-smoke", "bull-dust"]) {
      expect(css).toContain(`.${cls}`);
    }
    for (const kf of ["bull-breathe", "bull-lunge", "bull-turn", "bull-stomp", "bull-sway", "bull-snort", "bl-bloom", "bl-flame", "bl-mouth", "bl-ember", "bl-smoke", "bl-dust", "bl-eye"]) {
      expect(css).toContain(`@keyframes ${kf}`);
    }
  });

  it("emits the fire from the muzzle and renders a colour-cycling pair of eyes", () => {
    // The bull is mirrored to face LEFT, so the muzzle anchor is on the box's
    // left edge — not the mid-body point that hid the original fire.
    expect(css).toContain("--bull-fire-x: 2%");
    expect(css).toContain("--bull-fire-y: 49%");
    expect(css).toContain("var(--bull-fire-x, 2%)");
    // Four flame tongues plus a white-hot mouth flash, all on the fire keyframes.
    for (const f of ["f1", "f2", "f3", "f4"]) {
      expect(css).toContain(`.bull-flame.${f}`);
    }
    // Two eyes whose colour animates red -> black -> gold -> green -> red.
    expect(component).toContain('className="bull-eye e1"');
    expect(component).toContain('className="bull-eye e2"');
    expect(css).toContain("@keyframes bl-eye");
    for (const colour of ["#ff2b1a", "#0a0a0a", "#ffd23a", "#2ee66a"]) {
      expect(css).toContain(colour);
    }
  });

  it("is scoped to gold-luxe only and never leaks into the admin portal", () => {
    expect(css).toContain(':root[data-arb-theme="gold-luxe"][data-arb-theme]');
    expect(css).not.toMatch(/admin-portal|admin-mining|admin-rail/);
    // The decorative overlay is hidden everywhere by default.
    expect(css).toMatch(/\.customer-bull-life \{ display: none; \}/);
  });

  it("respects reduced motion and keeps comments balanced", () => {
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css.match(/\/\*/g)?.length ?? 0).toBe(css.match(/\*\//g)?.length ?? 0);
  });
});
