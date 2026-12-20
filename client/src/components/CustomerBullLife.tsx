import { useEffect, useRef } from "react";

/**
 * Living bull — Gold Luxe welcome-hero prototype.
 *
 * The golden bull is a flat render painted by the hero's `::after`, so it cannot
 * animate its own limbs. This component supplies the "life": it renders an
 * aria-hidden overlay that paints the glowing eyes (their colour cycles
 * red/black/gold/green), the red dragon-fire breath, embers, smoke and dust and,
 * on a random schedule, toggles behaviour classes on the hero so the bull
 * breathes, turns its head, shifts its weight, stomps and periodically breathes
 * fire.
 *
 * It is purely decorative: no pointer events, no layout impact, and it does
 * nothing at all outside the `gold-luxe` theme or when the visitor prefers
 * reduced motion. The matching styles live in `client/src/bull-life.css`.
 */

type Behaviour = "fire" | "turn" | "stomp" | "sway" | "snort";

/* How long each behaviour class stays on the hero. Must be at least the length
   of the matching CSS animation in bull-life.css. */
const DURATION: Record<Behaviour, number> = {
  fire: 2750,
  turn: 3750,
  stomp: 1400,
  sway: 3550,
  snort: 1850,
};

/* Weighted pool: fire and the little tells happen often, the bigger moves less
   so. Repeated entries raise the odds. */
const POOL: Behaviour[] = [
  "fire", "fire", "fire", "fire",
  "snort", "snort",
  "turn", "turn",
  "sway",
  "stomp",
];

const classFor = (b: Behaviour) => `bull-${b}`;

export function CustomerBullLife() {
  const overlayRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const overlay = overlayRef.current;
    const hero = overlay?.closest(".customer-market-hero") as HTMLElement | null;
    if (!hero) return;

    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    const isGoldLuxe = () =>
      document.documentElement.getAttribute("data-arb-theme") === "gold-luxe";

    let disposed = false;
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(fn, ms));
    };
    const act = (b: Behaviour) => {
      if (disposed || !isGoldLuxe()) return;
      const cls = classFor(b);
      hero.classList.add(cls);
      later(() => hero.classList.remove(cls), DURATION[b]);
    };

    // One "round" = a short burst of one to three behaviours with small gaps,
    // then a longer rest before the next round. Random every time.
    const round = () => {
      if (disposed) return;
      if (!isGoldLuxe()) {
        later(round, 4000); // idle until / unless the theme becomes gold-luxe
        return;
      }
      const burst = 1 + Math.floor(Math.random() * 3);
      let offset = 0;
      for (let i = 0; i < burst; i += 1) {
        const behaviour = POOL[Math.floor(Math.random() * POOL.length)];
        later(() => act(behaviour), offset);
        offset += DURATION[behaviour] + 350 + Math.random() * 700;
      }
      const rest = 2200 + Math.random() * 5200;
      later(round, offset + rest);
    };

    // Small random delay before the very first act so the bull does not perform
    // the instant the hero appears.
    later(round, 1500 + Math.random() * 3000);

    return () => {
      disposed = true;
      timers.forEach((t) => window.clearTimeout(t));
      POOL.forEach((b) => hero.classList.remove(classFor(b)));
    };
  }, []);

  return (
    <span className="customer-bull-life" aria-hidden="true" ref={overlayRef}>
      <span className="bull-aura" />
      <span className="bull-eyes">
        <i className="bull-eye e1" />
        <i className="bull-eye e2" />
      </span>
      <span className="bull-fire">
        <i className="bull-flame f1" />
        <i className="bull-flame f2" />
        <i className="bull-flame f3" />
        <i className="bull-flame f4" />
        <span className="bull-mouth" />
      </span>
      <span className="bull-embers">
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
      <span className="bull-smoke">
        <i />
        <i />
        <i />
      </span>
      <span className="bull-dust" />
    </span>
  );
}
