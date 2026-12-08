/**
 * Customer account creation / linking for social sign-in (Stage O2).
 *
 * Given a verified provider identity, this module resolves the single customer
 * account it belongs to:
 *  - an existing link (`customer_social_identities`) wins, so a returning
 *    customer is signed straight in;
 *  - otherwise, when the provider asserts a *verified* email that matches an
 *    existing account, the identity is linked to that account (no duplicate);
 *  - otherwise a new customer account is created from the provider's asserted
 *    facts only — never a fabricated email or name.
 *
 * Guardrails honoured here:
 *  - fail closed: an unverified or missing email is refused, never guessed;
 *  - a closed (anonymised) account is never silently resurrected or linked;
 *  - money/ledger is untouched except the existing signup-credit provisioning
 *    that every newly created customer already receives.
 */
import { and, eq } from "drizzle-orm";
import { getDb, getRawDbPool, getUserByEmail, provisionSignupCredit } from "../db";
import {
  customerControls,
  customerPersonalDetails,
  customerSocialIdentities,
  users,
  v5AuditEvents,
} from "../../drizzle/schema";
import type { OAuthProviderId } from "../../shared/oauth-providers";
import type { ProviderIdentity } from "./oidc";

export type SocialLinkErrorCode = "email_unverified" | "db_unavailable" | "account_closed" | "account_not_customer";

/** Thrown when a social sign-in cannot be resolved to a customer account. */
export class SocialLinkError extends Error {
  readonly code: SocialLinkErrorCode;
  constructor(code: SocialLinkErrorCode, message: string) {
    super(message);
    this.name = "SocialLinkError";
    this.code = code;
  }
}

const CREATE_SOCIAL_IDENTITIES_TABLE_SQL = `CREATE TABLE IF NOT EXISTS customer_social_identities (
  id int NOT NULL AUTO_INCREMENT,
  userId int NOT NULL,
  provider enum('google','microsoft') NOT NULL,
  subject varchar(255) NOT NULL,
  email varchar(320) DEFAULT NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY customer_social_identity_provider_subject_idx (provider, subject),
  KEY customer_social_identity_user_idx (userId)
) ENGINE=InnoDB`;

let socialSchemaReady: Promise<void> | null = null;

/**
 * Lazily and defensively create the identity-links table so a host that only ran
 * the guarded main migrations still converges. Deliberately never throws.
 */
export function ensureCustomerSocialIdentitySchema(): Promise<void> {
  if (!socialSchemaReady) {
    socialSchemaReady = (async () => {
      try {
        if (!process.env.DATABASE_URL) return;
        const pool = await getRawDbPool();
        if (!pool) return;
        const [rows] = await pool.query<any[]>(
          "SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=? LIMIT 1",
          ["customer_social_identities"],
        );
        if (rows.length) return;
        await pool.query(CREATE_SOCIAL_IDENTITIES_TABLE_SQL);
        console.log("[OAuth] Created customer_social_identities table for social sign-in.");
      } catch (error) {
        console.error("[OAuth] Failed to ensure social-identity schema:", error instanceof Error ? error.name : "UnknownError");
      }
    })();
  }
  return socialSchemaReady;
}

/** Never fails the sign-in: a failed audit write is logged, not surfaced. */
async function recordSocialAudit(params: {
  userId: number;
  action: "oauth_account_created" | "oauth_account_linked";
  provider: OAuthProviderId;
  identity: ProviderIdentity;
}): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await db.insert(v5AuditEvents).values({
      actorUserId: params.userId,
      action: params.action,
      entityType: "customer_social_identity",
      entityId: `customer:${params.userId}`.slice(0, 128),
      reason: params.action === "oauth_account_created" ? "Customer account created through social sign-in" : "Social identity linked to an existing customer account",
      reference: `${params.provider}:${params.identity.subject}`.slice(0, 160),
      metadataJson: JSON.stringify({
        provider: params.provider,
        subject: params.identity.subject,
        email: params.identity.email || null,
        emailVerified: params.identity.emailVerified,
      }),
    });
  } catch (error) {
    console.error("[OAuth] Failed to record social sign-in audit:", error instanceof Error ? error.name : "UnknownError");
  }
}

export type SocialSignInResult = {
  user: typeof users.$inferSelect;
  created: boolean;
  linked: boolean;
};

async function loadUserById(userId: number) {
  const db = await getDb();
  if (!db) throw new SocialLinkError("db_unavailable", "Database is not available");
  return (await db.select().from(users).where(eq(users.id, userId)).limit(1))[0] ?? null;
}

function assertCustomerUsable(user: typeof users.$inferSelect | null): asserts user is typeof users.$inferSelect {
  if (!user) throw new SocialLinkError("account_closed", "The linked account could not be found.");
  if (user.loginMethod === "closed") throw new SocialLinkError("account_closed", "This account has been permanently closed.");
  if (user.role !== "user" && user.role !== "admin") throw new SocialLinkError("account_not_customer", "This identity is not a customer account.");
}

async function findIdentityLink(provider: OAuthProviderId, subject: string) {
  const db = await getDb();
  if (!db) throw new SocialLinkError("db_unavailable", "Database is not available");
  return (await db.select().from(customerSocialIdentities)
    .where(and(eq(customerSocialIdentities.provider, provider), eq(customerSocialIdentities.subject, subject)))
    .limit(1))[0] ?? null;
}

async function createIdentityLink(userId: number, provider: OAuthProviderId, identity: ProviderIdentity): Promise<void> {
  const db = await getDb();
  if (!db) throw new SocialLinkError("db_unavailable", "Database is not available");
  await db.insert(customerSocialIdentities).values({
    userId,
    provider,
    subject: identity.subject.slice(0, 255),
    email: identity.email ? identity.email.slice(0, 320) : null,
  });
}

/**
 * Resolve the customer account a verified provider identity belongs to, creating
 * or linking as needed and returning the user row to sign in.
 */
export async function findOrLinkSocialCustomer(params: {
  provider: OAuthProviderId;
  identity: ProviderIdentity;
}): Promise<SocialSignInResult> {
  const { provider, identity } = params;
  await ensureCustomerSocialIdentitySchema();

  const db = await getDb();
  if (!db) throw new SocialLinkError("db_unavailable", "Database is not available");

  // 1. Returning customer: an existing link wins.
  const existingLink = await findIdentityLink(provider, identity.subject);
  if (existingLink) {
    const user = await loadUserById(existingLink.userId);
    assertCustomerUsable(user);
    await db.update(users).set({ lastSignedIn: new Date() }).where(eq(users.id, user.id));
    return { user, created: false, linked: false };
  }

  // 2. New identity: a verified email is mandatory before anything is created or
  //    linked, so an unverified address can never claim an existing account.
  if (!identity.email || !identity.emailVerified) {
    throw new SocialLinkError("email_unverified", "The provider did not assert a verified email address for this account.");
  }
  const email = identity.email.toLowerCase();

  // 3. Link to an existing email account when the verified email matches.
  const existingUser = await getUserByEmail(email);
  if (existingUser) {
    assertCustomerUsable(existingUser);
    // A legacy social row may already exist for this openId; link by user either way.
    try {
      await createIdentityLink(existingUser.id, provider, identity);
    } catch (error) {
      const again = await findIdentityLink(provider, identity.subject);
      if (!again) throw error;
    }
    await db.update(users).set({ lastSignedIn: new Date() }).where(eq(users.id, existingUser.id));
    await recordSocialAudit({ userId: existingUser.id, action: "oauth_account_linked", provider, identity });
    return { user: existingUser, created: false, linked: true };
  }

  // 4. Create a new customer account from the provider's asserted facts.
  const openId = `${provider}:${identity.subject}`.slice(0, 64);
  const displayName = identity.name || [identity.givenName, identity.familyName].filter(Boolean).join(" ") || email;
  let user: typeof users.$inferSelect | null = null;
  let created = true;
  try {
    const inserted = await db.insert(users).values({
      openId,
      email,
      name: displayName || null,
      loginMethod: provider,
      role: "user",
      lastSignedIn: new Date(),
    });
    user = await loadUserById(Number(inserted[0].insertId));
  } catch (error) {
    // The openId is unique; a concurrent request (or a legacy row) may have just
    // created this identity. Adopt the winning row instead of failing.
    const adopted = (await db.select().from(users).where(eq(users.openId, openId)).limit(1))[0] ?? null;
    if (!adopted) throw error;
    user = adopted;
    created = false;
  }
  if (!user) throw new SocialLinkError("db_unavailable", "The new customer account could not be loaded.");

  // Provision the supporting rows a customer account needs. Each is best-effort:
  // a hiccup here is retried on first login and must not lose the account.
  try {
    await db.insert(customerControls).values({ userId: user.id, registrationVerified: true, emailVerified: true })
      .onDuplicateKeyUpdate({ set: { registrationVerified: true, emailVerified: true } });
  } catch { /* controls provisioning is retried on first login */ }
  try {
    await db.insert(customerPersonalDetails).values({
      userId: user.id,
      firstName: identity.givenName || null,
      lastName: identity.familyName || null,
    });
  } catch { /* details row may already exist */ }
  try {
    await createIdentityLink(user.id, provider, identity);
  } catch (error) {
    const again = await findIdentityLink(provider, identity.subject);
    if (!again) throw error;
  }

  await provisionSignupCredit(user.id);
  await recordSocialAudit({ userId: user.id, action: "oauth_account_created", provider, identity });
  return { user, created, linked: false };
}
