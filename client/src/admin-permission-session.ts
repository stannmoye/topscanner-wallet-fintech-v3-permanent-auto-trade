// Reads the signed-in administrator's per-menu permission summary from the
// existing `auth.me` query. Every administrator surface (left rail, Overview
// quick menus, top header, slide drawer and the ⌘K command palette) calls this
// so the visible menu set always matches the units the server will actually
// allow. React Query dedupes the shared `auth.me` key, so this adds no extra
// network traffic.
//
// Non-administrators (and any caller while `auth.me` is still loading) get
// `null`, which every gate treats as full access — the console never flashes an
// empty menu while the session resolves.

import { trpc } from "@/lib/trpc";
import type { AdminPermissionSummary } from "./admin-navigation";

export function useAdminPermissions(): AdminPermissionSummary | null {
  const me = trpc.auth.me.useQuery();
  const summary = (me.data as { adminPermissions?: AdminPermissionSummary } | null | undefined)?.adminPermissions;
  return summary ?? null;
}
