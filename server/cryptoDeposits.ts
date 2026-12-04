// Crypto deposits (BTC / ETH / USDT).
//
// Customers deposit crypto to a permanent, per-customer address the platform
// derives from a watch-only public key (xpub). This module owns the durable
// schema and the administrator-editable settings. It holds NO private key and NO
// seed — it can create addresses but can never spend.
//
// Everything here is additive and idempotent, mirroring the bank-transfer deposit
// module (`server/bankDeposits.ts`): the tables are provisioned by a memoized
// `CREATE TABLE IF NOT EXISTS` helper (so they also exist on hosts that run only
// the guarded main migrations) and are accessed through the shared raw pool.
//
// Detection, crediting and sweeping are implemented in later stages. A detected
// deposit never auto-credits: the administrator credits it manually through the
// authoritative `adjustCustomerBalance` ledger path.

import { getRawDbPool } from "./db";

// ---------------------------------------------------------------------------
// Administrator settings (stored via getAppSetting/setAppSetting)
// ---------------------------------------------------------------------------

/** JSON map of chain → boolean: which chains are offered to customers. */
export const CRYPTO_DEPOSIT_CHAINS_ENABLED_KEY = "cryptodeposit.chainsEnabled";
/** JSON map of chain → minimum deposit in the chain's minor units. */
export const CRYPTO_DEPOSIT_MINIMUMS_KEY = "cryptodeposit.minimums";
/** JSON map of chain → confirmations required before a deposit is settled. */
export const CRYPTO_DEPOSIT_CONFIRMATIONS_KEY = "cryptodeposit.confirmations";
/** The single ERC-20 USDT contract accepted; every other token is ignored. */
export const CRYPTO_DEPOSIT_USDT_CONTRACT_KEY = "cryptodeposit.usdtContract";
/** JSON watch policy (poll cadence for active vs quiet addresses). */
export const CRYPTO_DEPOSIT_WATCH_POLICY_KEY = "cryptodeposit.watchPolicy";

// ---------------------------------------------------------------------------
// Additive schema
// ---------------------------------------------------------------------------

const CREATE_ADDRESSES_TABLE_SQL = `CREATE TABLE IF NOT EXISTS crypto_deposit_addresses (
  id int NOT NULL AUTO_INCREMENT,
  userId int NOT NULL,
  chain varchar(8) NOT NULL,
  derivationIndex int NOT NULL,
  address varchar(120) NOT NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY crypto_deposit_addresses_user_chain (userId, chain),
  UNIQUE KEY crypto_deposit_addresses_chain_address (chain, address),
  KEY crypto_deposit_addresses_chain_index (chain, derivationIndex)
) ENGINE=InnoDB`;

const CREATE_DERIVATION_COUNTERS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS crypto_deposit_derivation_counters (
  chain varchar(8) NOT NULL,
  nextIndex int NOT NULL DEFAULT 0,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (chain)
) ENGINE=InnoDB`;

const CREATE_DEPOSITS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS crypto_deposits (
  id int NOT NULL AUTO_INCREMENT,
  userId int NOT NULL,
  chain varchar(8) NOT NULL,
  address varchar(120) NOT NULL,
  txHash varchar(80) NOT NULL,
  logIndex int NOT NULL DEFAULT 0,
  amountMinor bigint NOT NULL,
  confirmations int NOT NULL DEFAULT 0,
  requiredConfirmations int NOT NULL DEFAULT 0,
  blockNumber bigint NULL,
  fromAddress varchar(120) NULL,
  tokenContract varchar(80) NULL,
  status varchar(16) NOT NULL DEFAULT 'detected',
  detectedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  confirmedAt timestamp NULL,
  creditedAt timestamp NULL,
  creditedBy int NULL,
  creditedLedgerId int NULL,
  creditedUsdMinor bigint NULL,
  dismissedAt timestamp NULL,
  dismissedBy int NULL,
  note varchar(500) NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY crypto_deposits_chain_tx_log (chain, txHash, logIndex),
  KEY crypto_deposits_status_idx (status, id),
  KEY crypto_deposits_user_idx (userId, id),
  KEY crypto_deposits_address_idx (chain, address, id)
) ENGINE=InnoDB`;

const CREATE_AUDIT_TABLE_SQL = `CREATE TABLE IF NOT EXISTS crypto_deposit_audit_events (
  id int NOT NULL AUTO_INCREMENT,
  depositId int NULL,
  userId int NULL,
  actorType varchar(16) NOT NULL,
  actorId int NULL,
  event varchar(40) NOT NULL,
  detail varchar(1000) NULL,
  metadataJson text NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY crypto_deposit_audit_events_deposit (depositId, id),
  KEY crypto_deposit_audit_events_event (event, id)
) ENGINE=InnoDB`;

let cryptoDepositSchemaReady: Promise<void> | null = null;

/** Idempotently ensure the additive crypto-deposit tables exist (memoized). */
export function ensureCryptoDepositSchema(): Promise<void> {
  if (cryptoDepositSchemaReady) return cryptoDepositSchemaReady;
  cryptoDepositSchemaReady = (async () => {
    try {
      if (!process.env.DATABASE_URL) return;
      const pool = await getRawDbPool();
      if (!pool) return;
      await pool.query(CREATE_ADDRESSES_TABLE_SQL);
      await pool.query(CREATE_DERIVATION_COUNTERS_TABLE_SQL);
      await pool.query(CREATE_DEPOSITS_TABLE_SQL);
      await pool.query(CREATE_AUDIT_TABLE_SQL);
      console.log("[CryptoDeposits] Ensured crypto deposit schema.");
    } catch (error) {
      cryptoDepositSchemaReady = null;
      console.error("[CryptoDeposits] Failed to ensure schema:", error instanceof Error ? error.message : "UnknownError");
    }
  })();
  return cryptoDepositSchemaReady;
}
