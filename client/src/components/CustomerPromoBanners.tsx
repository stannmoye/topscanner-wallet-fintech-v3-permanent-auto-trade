import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { resolvePromotionalBannerIndex } from "@shared/promotional-banners";

/**
 * The rotating promotional advert shown in the customer rail, in the space
 * between the account navigation and the workspace tools. Banner records and
 * the rotation policy are managed by administrators; administrators set how many
 * days each banner stays before the rail switches to the next one.
 */
export function CustomerPromoBanners() {
  const query = trpc.customer.promotionalBanners.useQuery(undefined, {
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const feed = query.data;
  const banners = feed?.banners ?? [];
  const rotationDays = feed?.rotationDays ?? 1;

  // The active banner is derived from the wall clock so it is identical for
  // every customer and advances at a day boundary instead of restarting on each
  // page load. A slow tick keeps a long-open tab in step.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  const index = resolvePromotionalBannerIndex(rotationDays, banners.length, now);

  if (!feed?.enabled || banners.length === 0) return null;

  const active = banners[index] ?? banners[0];
  const isExternal = /^https:\/\//i.test(active.linkUrl);

  const body = (
    <span className="customer-rail-promo-slide" key={active.id}>
      <img className="customer-rail-promo-image" src={active.imageUrl} alt="" loading="lazy" />
      <span className="customer-rail-promo-copy">
        <strong>{active.title}</strong>
        {active.description ? <span>{active.description}</span> : null}
        {active.ctaLabel ? (
          <em className="customer-rail-promo-cta">{active.ctaLabel}<ArrowRight size={12} /></em>
        ) : null}
      </span>
      {banners.length > 1 ? (
        <span className="customer-rail-promo-dots" aria-hidden="true">
          {banners.map((banner, dot) => (
            <i key={banner.id} className={dot === index ? "is-active" : ""} />
          ))}
        </span>
      ) : null}
    </span>
  );

  if (active.linkUrl) {
    return (
      <a
        className="customer-rail-promo"
        href={active.linkUrl}
        target={isExternal ? "_blank" : undefined}
        rel={isExternal ? "noreferrer noopener" : undefined}
        aria-label={`Promotion: ${active.title}`}
      >
        {body}
      </a>
    );
  }

  return (
    <div className="customer-rail-promo" role="group" aria-label={`Promotion: ${active.title}`}>
      {body}
    </div>
  );
}

export default CustomerPromoBanners;
