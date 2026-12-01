import { resolveSectorArtForIndustry } from "@shared/sector-art";
import "./sector-art.css";

type SectorArtVariant = "wide" | "panorama" | "square";

type SectorArtProps = {
  /** Free-text industry/sector of the catalogue record (e.g. a tender industry). */
  industry?: string | null;
  /** Stable per-record seed — usually the record id — so records rotate images. */
  seed?: string | number | null;
  /** Aspect ratio of the rendered image. Defaults to `wide`. */
  variant?: SectorArtVariant;
  className?: string;
  /** Accessible label. When empty the image is decorative (`aria-hidden`). */
  alt?: string;
};

/**
 * The image slot used by every catalogue card.
 *
 * The picture is chosen deterministically from the record's industry and id via
 * the shared sector-art library (`@shared/sector-art`): the same record always
 * shows the same image, while two records of one industry rotate through many
 * different pictures so a repeat is never noticeable. The library itself is a
 * 10,000-image, ~125-sector set of tiny procedural SVGs served from
 * `/assets/sector-art/...`.
 */
export function SectorArt({ industry, seed, variant = "wide", className, alt = "" }: SectorArtProps) {
  const { sector, src } = resolveSectorArtForIndustry(industry, seed);
  const decorative = !alt;
  return <img
    className={`sector-art sector-art--${variant}${className ? ` ${className}` : ""}`}
    src={src}
    alt={alt}
    data-sector={sector}
    loading="lazy"
    decoding="async"
    {...(decorative ? { "aria-hidden": true as const } : {})}
  />;
}
