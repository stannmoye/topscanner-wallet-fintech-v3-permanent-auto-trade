import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { resolvePromotionalBannerWindow, type PromotionalBannerFeed } from "@shared/promotional-banners";

type FeedBanner = PromotionalBannerFeed["banners"][number];

/**
 * The rotating promotional adverts shown in the customer rail, in the space
 * between the account navigation and the workspace tools. Administrators set how
 * many banners are shown at once (1–3) and how many days each set stays before
 * the rail switches on; this component only reads the published feed and lays
 * the current set out as a stack that fills the rail.
 */
export function CustomerPromoBanners() {
  const query = trpc.customer.promotionalBanners.useQuery(undefined, {
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const feed = query.data;
  const banners = feed?.banners ?? [];
  const rotationDays = feed?.rotationDays ?? 1;
  const visibleCount = feed?.visibleCount ?? 1;

  // The visible set is derived from the wall clock so it is identical for every
  // customer and advances at a day boundary instead of restarting on each page
  // load. A slow tick keeps a long-open tab in step.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!feed?.enabled || banners.length === 0) return null;

  const indices = resolvePromotionalBannerWindow(rotationDays, visibleCount, banners.length, now);
  const shown = indices.map(index => banners[index]).filter((banner): banner is FeedBanner => Boolean(banner));
  const single = shown.length === 1;

  return (
    <div className="customer-rail-promo-stack" data-count={shown.length}>
      {shown.map((banner, position) => {
        const isExternal = /^https:\/\//i.test(banner.linkUrl);
        const body = (
          <span className="customer-rail-promo-slide">
            <img className="customer-rail-promo-image" src={banner.imageUrl} alt="" loading="lazy" />
            <span className="customer-rail-promo-copy">
              <strong>{banner.title}</strong>
              {banner.description ? <span>{banner.description}</span> : null}
              {banner.ctaLabel ? (
                <em className="customer-rail-promo-cta">{banner.ctaLabel}<ArrowRight size={12} /></em>
              ) : null}
            </span>
            {single && banners.length > 1 ? (
              <span className="customer-rail-promo-dots" aria-hidden="true">
                {banners.map((item, dot) => (
                  <i key={item.id} className={dot === indices[position] ? "is-active" : ""} />
                ))}
              </span>
            ) : null}
          </span>
        );

        if (banner.linkUrl) {
          return (
            <a
              key={banner.id}
              className="customer-rail-promo"
              href={banner.linkUrl}
              target={isExternal ? "_blank" : undefined}
              rel={isExternal ? "noreferrer noopener" : undefined}
              aria-label={`Promotion: ${banner.title}`}
            >
              {body}
            </a>
          );
        }

        return (
          <div key={banner.id} className="customer-rail-promo" role="group" aria-label={`Promotion: ${banner.title}`}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

export default CustomerPromoBanners;
