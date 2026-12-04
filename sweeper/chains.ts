// Network + provider wiring for the offline sweeper.
//
// The sweeper talks to public chain data (to read live balances) and broadcasts
// signed transactions. All endpoints are resolved here, once, so the rest of the
// sweeper never hard-codes a URL. The same environment names as the web watcher
// (`CRYPTO_DEPOSIT_BTC_API`, `CRYPTO_DEPOSIT_ALCHEMY_URL`, ...) are honoured so a
// single `.env` configures both programs; `SWEEPER_*` overrides win when set.
//
// Mainnet vs testnet is taken from the protected sweeper config, so a testnet
// config can never accidentally broadcast to mainnet endpoints.

import { DEFAULT_USDT_CONTRACT, normalizeCryptoAddress } from "@shared/crypto-deposits";
import type { FeeSchedule } from "./plan";
import type { SweeperNetwork } from "./shared";

export const SWEEPER_BTC_API_ENV = "SWEEPER_BTC_API";
export const SWEEPER_ALCHEMY_URL_ENV = "SWEEPER_ALCHEMY_URL";
export const SWEEPER_USDT_CONTRACT_ENV = "SWEEPER_USDT_CONTRACT";
export const SWEEPER_ETH_CHAIN_ID_ENV = "SWEEPER_ETH_CHAIN_ID";

/** Fallbacks that mirror the web watcher, so one .env can drive both programs. */
export const FALLBACK_BTC_API_ENV = "CRYPTO_DEPOSIT_BTC_API";
export const FALLBACK_ALCHEMY_URL_ENV = "CRYPTO_DEPOSIT_ALCHEMY_URL";

export const DEFAULT_BTC_MAINNET_API = "https://mempool.space";
export const DEFAULT_BTC_TESTNET_API = "https://mempool.space/testnet4";

/** Ethereum chain ids. */
export const ETH_MAINNET_CHAIN_ID = 1;
export const ETH_SEPOLIA_CHAIN_ID = 11155111;

/** Gas model constants (see plan.ts FeeSchedule). */
export const ETH_TRANSFER_GAS_DEFAULT = 21_000n;
/** A USDT (ERC-20) transfer is roughly 65,000 gas on a warm balance. */
export const USDT_TRANSFER_GAS_DEFAULT = 65_000n;

export type SweeperChainEnv = {
  network: SweeperNetwork;
  /** BTC REST base (mempool.space or a self-hosted mirror). */
  btcApiBase: string;
  /** Full Alchemy JSON-RPC URL including the API key. */
  alchemyUrl: string;
  /** USDT (ERC-20) contract the sweeper will accept and transfer. */
  usdtContract: string;
  /** EVM chain id used for EIP-155 replay protection. */
  ethChainId: number;
};

function read(env: NodeJS.ProcessEnv, ...names: string[]): string {
  for (const name of names) {
    const value = String(env[name] ?? "").trim();
    if (value) return value;
  }
  return "";
}

export function defaultEthChainId(network: SweeperNetwork): number {
  return network === "testnet" ? ETH_SEPOLIA_CHAIN_ID : ETH_MAINNET_CHAIN_ID;
}

/**
 * Resolve every provider endpoint for a network. Fails closed: the Alchemy URL is
 * required (there is no default), and the chain id must be a positive integer.
 * If `SWEEPER_ETH_CHAIN_ID` is set it must match the network's expected id —
 * a mismatch is a configuration error that must never reach a send.
 */
export function resolveSweeperChainEnv(network: SweeperNetwork, env: NodeJS.ProcessEnv = process.env): SweeperChainEnv {
  const btcApiBase = (read(env, SWEEPER_BTC_API_ENV, FALLBACK_BTC_API_ENV) || (network === "testnet" ? DEFAULT_BTC_TESTNET_API : DEFAULT_BTC_MAINNET_API)).replace(/\/+$/, "");
  const alchemyUrl = read(env, SWEEPER_ALCHEMY_URL_ENV, FALLBACK_ALCHEMY_URL_ENV);
  if (!/^https?:\/\//.test(alchemyUrl)) {
    throw new Error(`${SWEEPER_ALCHEMY_URL_ENV} (or ${FALLBACK_ALCHEMY_URL_ENV}) must be a full http(s) JSON-RPC URL.`);
  }
  const usdtContract = normalizeCryptoAddress("ETH", read(env, SWEEPER_USDT_CONTRACT_ENV) || DEFAULT_USDT_CONTRACT);
  const expectedChainId = defaultEthChainId(network);
  const configured = Number(read(env, SWEEPER_ETH_CHAIN_ID_ENV));
  if (read(env, SWEEPER_ETH_CHAIN_ID_ENV)) {
    if (!Number.isInteger(configured) || configured <= 0) throw new Error(`${SWEEPER_ETH_CHAIN_ID_ENV} must be a positive integer.`);
    if (configured !== expectedChainId) {
      throw new Error(`${SWEEPER_ETH_CHAIN_ID_ENV}=${configured} does not match the ${network} chain id (${expectedChainId}).`);
    }
  }
  return { network, btcApiBase, alchemyUrl, usdtContract, ethChainId: expectedChainId };
}

/** The default fee model (tx-size and gas assumptions) for the planner/signer. */
export function defaultFeeModel(): Pick<FeeSchedule, "btcTxBaseVb" | "btcTxInputVb" | "btcTxOutputVb" | "ethTransferGas" | "usdtTransferGas"> {
  return { btcTxBaseVb: 11, btcTxInputVb: 68, btcTxOutputVb: 31, ethTransferGas: ETH_TRANSFER_GAS_DEFAULT, usdtTransferGas: USDT_TRANSFER_GAS_DEFAULT };
}

/** Assemble a concrete FeeSchedule from live reads + the default model. */
export function buildFeeSchedule(options: { btcSatPerVb: number; ethGasPriceWei: bigint }): FeeSchedule {
  return { ...defaultFeeModel(), btcSatPerVb: options.btcSatPerVb, ethGasPriceWei: options.ethGasPriceWei };
}
