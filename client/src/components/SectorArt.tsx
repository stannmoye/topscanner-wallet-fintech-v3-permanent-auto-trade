import { findCountry, flagFor } from "@shared/country-options";
import { resolveCountryArt, resolveSectorArtForIndustry } from "@shared/sector-art";
import "./sector-art.css";

type SectorArtVariant = "wide" | "panorama" | "square";

type SectorArtProps = {
  /** Free-text industry/sector of the catalogue record (e.g. a tender industry). */
  industry?: string | null;
  /** Stable per-record seed — usually the record id — so records rotate images. */
  seed?: string | number | null;
  /** ISO 3166-1 alpha-2 country code of the record — drives the country band. */
  country?: string | null;
  /** Aspect ratio of the rendered image. Defaults to `wide`. */
  variant?: SectorArtVariant;
  className?: string;
  /** Accessible label. When empty the image is decorative (`aria-hidden`). */
  alt?: string;
};

/**
 * The image slot used by every catalogue card.
 *
 * Two real photographs are chosen deterministically from the record:
 *
 *  1. The **sector photo** — picked from the record's industry and id via the
 *     shared sector-art library (`@shared/sector-art`). The same record always
 *     shows the same picture, while two records of one industry rotate through
 *     many different pictures so a repeat is never noticeable.
 *  2. The **country band** — a second real photograph matched to the record's
 *     country (its ISO alpha-2 code), overlaid with the country's flag and full
 *     name so a card reads as tied to a place. Omitted when the record has no
 *     country photo (unknown or global codes).
 *
 * The photos are the real-photo library built offline from Wikimedia Commons
 * into `/assets/sector-photos/<sector>/<n>.webp` and
 * `/assets/sector-photos/_countries/<CC>/<n>.webp`.
 */
export function SectorArt({ industry, seed, country = null, variant = "wide", className, alt = "" }: SectorArtProps) {
  const { sector, src } = resolveSectorArtForIndustry(industry, seed);
  const place = resolveCountryArt(country, seed);
  const label = place ? findCountry(place.code)?.name || place.code : "";
  const decorative = !alt;
  return <>
    <img
      className={`sector-art sector-art--${variant}${className ? ` ${className}` : ""}`}
      src={src}
      alt={alt}
      data-sector={sector}
      loading="lazy"
      decoding="async"
      {...(decorative ? { "aria-hidden": true as const } : {})}
    />
    {place ? <span
      className="sector-art-country"
      style={{ backgroundImage: `url("${place.src}")` }}
      data-country={place.code}
      aria-hidden="true"
    >
      <span className="sector-art-country__label">{flagFor(place.code)} {label}</span>
    </span> : null}
  </>;
}
