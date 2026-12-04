import { useCallback, useEffect, useState } from "react";

/**
 * Progressive list rendering for the customer desks.
 *
 * A live desk catalogue can hold thousands of records. Painting them all in a
 * single commit blocks the menu, so this hook renders the first `initial` rows
 * immediately (default 50) and reveals `step` more each time the customer asks —
 * the full catalogue stays one action away without the upfront render cost. This
 * matches the server-side warm-up: the first screenful appears instantly and the
 * rest is already cached for the next reveal.
 *
 * The visible window resets to `initial` whenever `resetKey` changes (for
 * example when the search text or a filter changes), so a new result set always
 * starts from its first page.
 */
export function useProgressiveList<T>(
  items: readonly T[],
  options: { initial?: number; step?: number; resetKey?: unknown } = {},
) {
  const initial = options.initial ?? 50;
  const step = options.step ?? 50;
  const [limit, setLimit] = useState(initial);

  useEffect(() => {
    setLimit(initial);
  }, [options.resetKey, initial]);

  const visible = items.length > limit ? items.slice(0, limit) : items;
  const remaining = Math.max(0, items.length - limit);
  const loadMore = useCallback(() => setLimit((current) => current + step), [step]);
  const showAll = useCallback(() => setLimit(items.length), [items.length]);

  return { visible, remaining, hasMore: remaining > 0, loadMore, showAll, total: items.length };
}
