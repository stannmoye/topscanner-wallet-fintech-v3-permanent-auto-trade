import { useEffect, useState } from "react";
import { ChevronRight, FileText, LoaderCircle } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { getContentCollection, type ContentCollectionKey } from "@shared/publishing";
import { ContentPageRenderer } from "@/components/ContentPageRenderer";
import "./content-page.css";

/**
 * Customer-facing renderer for the drawer information menus. It maps a
 * customer-drawer resource id to its publish collection, loads the published
 * page tree and renders the selected page (plus its sub-pages) with the exact
 * theme and blocks the administrator previewed.
 */
const RESOURCE_TO_COLLECTION: Record<string, ContentCollectionKey> = {
  whitepaper: "whitepaper",
  roadmap: "roadmap",
  "investment-research": "research",
  "knowledge-base": "knowledge-base",
  documentation: "documentation",
  faqs: "faqs",
  "trading-guides": "trading-guides",
  "risk-disclosure": "risk-disclosure",
  "legal-documents": "legal-documents",
  "news-updates": "news-updates",
};

export function CustomerContentPage({ resourceId }: { resourceId: string }) {
  const collection = RESOURCE_TO_COLLECTION[resourceId];
  if (!collection) return null;
  return <CustomerContentCollection collection={collection} />;
}

function CustomerContentCollection({ collection }: { collection: ContentCollectionKey }) {
  const meta = getContentCollection(collection);
  const [slug, setSlug] = useState<string | null>(null);
  const collectionQuery = trpc.publish.customerCollection.useQuery({ collection }, { retry: 2, staleTime: 30000 });
  const pageQuery = trpc.publish.customerPage.useQuery(
    { collection, slug: slug || "" },
    { enabled: Boolean(slug), retry: 1, staleTime: 30000 },
  );

  // Reset to the collection default whenever the customer switches menu entries.
  useEffect(() => { setSlug(null); }, [collection]);

  const active = slug ? pageQuery.data : collectionQuery.data?.defaultPage;
  const pages = collectionQuery.data?.pages || [];
  const topLevel = pages.filter((page) => page.parentId === null);

  if (collectionQuery.isLoading) {
    return <div className="content-page__status" role="status"><LoaderCircle className="content-page__spin" size={18} /> Loading {meta?.menuLabel || "content"}…</div>;
  }
  if (collectionQuery.isError) {
    return <div className="content-page__status is-error" role="alert">We could not load this page right now. Please try again shortly.</div>;
  }
  if (!pages.length) {
    return (
      <div className="content-page__empty-state">
        <FileText size={26} />
        <strong>{meta?.menuLabel || "Content"} is being prepared</strong>
        <span>This section will appear here as soon as the administrator publishes it.</span>
      </div>
    );
  }

  return (
    <div className="customer-content">
      <header className="customer-content__header">
        <div>
          <span className="eyebrow">{meta?.group || "Information"}</span>
          <h1>{meta?.menuLabel || "Information"}</h1>
          <p>{meta?.description}</p>
        </div>
      </header>

      {topLevel.length > 1 && (
        <nav className="customer-content__tabs" aria-label="Pages in this section">
          {topLevel.map((page) => (
            <button
              key={page.id}
              type="button"
              className={(!slug && collectionQuery.data?.defaultPage?.page.id === page.id) || slug === page.slug ? "active" : ""}
              onClick={() => setSlug(page.slug)}
            >
              {page.title}
            </button>
          ))}
        </nav>
      )}

      {active ? (
        <>
          {active.breadcrumbs.length > 0 && (
            <nav className="customer-content__breadcrumbs" aria-label="Breadcrumb">
              <button type="button" onClick={() => setSlug(null)}>{meta?.menuLabel || "Start"}</button>
              {active.breadcrumbs.map((crumb) => (
                <span key={crumb.id}>
                  <ChevronRight size={13} aria-hidden="true" />
                  <button type="button" onClick={() => setSlug(crumb.slug)}>{crumb.title}</button>
                </span>
              ))}
            </nav>
          )}

          {slug && (
            <button type="button" className="customer-content__back" onClick={() => setSlug(null)}>
              ← Back to {meta?.menuLabel || "start"}
            </button>
          )}

          <ContentPageRenderer version={active.version} heading={active.version.title} />

          {active.children.length > 0 && (
            <nav className="customer-content__subpages" aria-label="Sub-pages">
              <span className="customer-content__subpages-label">In this section</span>
              <div className="customer-content__subpages-list">
                {active.children.map((child) => (
                  <button key={child.id} type="button" onClick={() => setSlug(child.slug)}>
                    <span>{child.title}</span>
                    <ChevronRight size={15} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </nav>
          )}
        </>
      ) : (
        <div className="content-page__status" role="status"><LoaderCircle className="content-page__spin" size={18} /> Loading page…</div>
      )}
    </div>
  );
}
