import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from '@shared/const';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { enforceAdminMutationRateLimit } from "./adminRateLimit";
import { resolveAdminPermissionSnapshot } from "../db";
import { resolveAdminPermissionGroupId } from "@shared/admin-permissions";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
});

export const router = t.router;
export const publicProcedure = t.procedure;

const ADMIN_PERMISSION_DENIED_ERR_MSG =
  "Your administrator account does not have access to this section. Ask the main administrator to grant it.";

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = t.procedure.use(requireUser);

export const adminProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next, type, path } = opts;

    // The role gate runs first, so an unauthenticated or non-admin caller always
    // receives FORBIDDEN before any permission lookup happens.
    if (!ctx.user || ctx.user.role !== 'admin') {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    // Item 49: apply a generous per-account rate limit to administrator mutations.
    // Reads are never limited because the console polls them continuously.
    if (type === "mutation") {
      await enforceAdminMutationRateLimit(ctx.user.id);
    }

    // Server-enforced per-menu permission gate. Every administrator is created
    // with the full menu set and the main administrator always keeps full access;
    // only an account the main administrator restricted can be denied, and only
    // for the menu units it was denied. A missing permission store resolves to
    // full access (fail-open) so an outage can never lock an administrator out.
    const snapshot = await resolveAdminPermissionSnapshot(ctx.user.id);
    if (snapshot && !snapshot.isMainAdmin && snapshot.grantedGroups !== null) {
      const groupId = resolveAdminPermissionGroupId(path);
      if (groupId && !snapshot.grantedGroups.includes(groupId)) {
        throw new TRPCError({ code: "FORBIDDEN", message: ADMIN_PERMISSION_DENIED_ERR_MSG });
      }
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);
