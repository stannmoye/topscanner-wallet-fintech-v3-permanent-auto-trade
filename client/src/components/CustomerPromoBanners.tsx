import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { trpc } from "@/lib/trpc";

/**
 * The rotating promotional advert shown in the customer rail, in the space
 * between the account navigation and the workspace tools. Banner records and
 * the rotation policy are managed by administrators; this component only reads
 * the published feed and advances through it on the configured interval.
 */
export function CustomerPromoBanners() {
  const query = trpc.customer.promotionalBanners.useQuery(undefined, {
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const feed = query.data;
  const banners = feed?.banners ?? [];
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (index >= banners.length) setIndex(0);
  }, [banners.length, index]);

  const intervalMs = Math.max(3, feed?.rotationSeconds ?? 8) * 1000;

  useEffect(() => {
    if (banners.length <= 1) return;
    const timer = window.setInterval(() => {
      setIndex(current => (current + 1) % banners.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [banners.length, intervalMs]);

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
