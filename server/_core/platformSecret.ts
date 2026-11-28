/**
 * The platform secret that protects administrator-saved credentials.
 *
 * `SESSION_SECRET` is the same signing secret the session layer already requires
 * at startup; `PASSWORD_PEPPER` is accepted as a fallback so an environment that
 * sets only one of the two still works.
 *
 * Any non-empty value is accepted — exactly the contract the session signer
 * uses (`server/_core/localAuth.ts`). The value is expanded to a 32-byte key by
 * scrypt below, so it does not need to be 32 bytes itself. An earlier arbitrary
 * 16-character minimum caused a real, silent failure: a deployment whose session
 * secret was shorter could still sign sessions and serve the portal, but every
 * attempt to save a tender or provider API key threw and persisted nothing. Only
 * a genuinely missing secret fails closed now.
 */

import crypto from "node:crypto";

export function platformSecret(): string {
  const secret = (process.env.SESSION_SECRET || process.env.PASSWORD_PEPPER || "").trim();
  if (!secret) {
    throw new Error("SESSION_SECRET (or PASSWORD_PEPPER) must be set to protect saved credentials.");
  }
  return secret;
}

/**
 * Expand the platform secret into a 32-byte AES-256-GCM key for one purpose.
 * `salt` separates the key used for one credential family from another, so two
 * stores never share an effective key even though both derive from the same
 * secret. Keep each store's salt stable or already-saved values become
 * undecryptable.
 */
export function derivePlatformEncryptionKey(salt: string): Buffer {
  return crypto.scryptSync(platformSecret(), salt, 32);
}
