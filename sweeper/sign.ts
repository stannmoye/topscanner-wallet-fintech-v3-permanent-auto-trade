// Transaction signing for the sweeper's one-time helper.
//
// Signing is deliberately split from broadcasting: these functions build and
// sign a transaction (or a batched set of inputs) entirely offline and return
// the raw bytes + tx id. The caller then broadcasts. This keeps the seed's
// exposure window as small as possible and makes signing unit-testable.
//
// BTC  : bitcoinjs-lib PSBT, BIP84 p2wpkh inputs (one 64-byte compact signature
//        per input, derived from ethers' secp256k1 — no extra ECC dependency).
// EVM  : ethers v6 Wallet.signTransaction (legacy type-0), offline.

import { Interface, Wallet, keccak256 } from "ethers";
import * as bitcoin from "bitcoinjs-lib";
import { normalizeCryptoAddress } from "@shared/crypto-deposits";
import type { BtcUtxo } from "./balances";
import type { SweeperNetwork } from "./shared";
import { btcSignerAt, type DerivedKeys } from "./seed";

function bitcoinNetwork(network: SweeperNetwork) {
  return network === "testnet" ? bitcoin.networks.testnet : bitcoin.networks.bitcoin;
}

export type BtcSweepRequest = {
  keys: DerivedKeys;
  index: number;
  utxos: BtcUtxo[];
  to: string;
  feeRateSatPerVb: number;
  feeBaseVb?: number;
  feeInputVb?: number;
  feeOutputVb?: number;
};

export type SignedBtc = { rawHex: string; txHash: string; feeSats: number; inputCount: number };

/**
 * Build and sign a BTC p2wpkh sweep that spends ALL provided UTXOs to `to` and
 * returns the change to the fee. Pure/offline.
 */
export function signBtcSweep(request: BtcSweepRequest): SignedBtc {
  const { keys, index, to } = request;
  const network = bitcoinNetwork(keys.network);
  const signer = btcSignerAt(keys, index);
  const payment = bitcoin.payments.p2wpkh({ pubkey: Buffer.from(signer.publicKey), network });
  if (!payment.output) throw new Error("Could not build the BTC script for the deposit address.");

  const utxos = request.utxos.filter((utxo) => utxo.confirmed);
  if (utxos.length === 0) throw new Error("No confirmed UTXOs to sign.");

  const total = utxos.reduce((sum, utxo) => sum + BigInt(utxo.value), 0n);
  const baseVb = request.feeBaseVb ?? 11;
  const inputVb = request.feeInputVb ?? 68;
  const outputVb = request.feeOutputVb ?? 31;
  const vbytes = BigInt(baseVb + inputVb * utxos.length + outputVb);
  const feeSats = vbytes * BigInt(Math.max(1, Math.ceil(request.feeRateSatPerVb)));
  const sendValue = total - feeSats;
  if (sendValue <= 0n) throw new Error("BTC fee would exceed the balance.");

  const psbt = new bitcoin.Psbt({ network });
  for (const utxo of utxos) {
    psbt.addInput({ hash: utxo.txid, index: utxo.vout, witnessUtxo: { script: payment.output, value: BigInt(utxo.value) } });
  }
  psbt.addOutput({ address: normalizeCryptoAddress("BTC", to), value: sendValue });
  for (let i = 0; i < utxos.length; i += 1) psbt.signInput(i, signer);
  psbt.finalizeAllInputs();
  const transaction = psbt.extractTransaction();
  return { rawHex: transaction.toHex(), txHash: transaction.getId(), feeSats: Number(feeSats), inputCount: utxos.length };
}

// ---------------------------------------------------------------------------
// EVM (ETH + USDT)
// ---------------------------------------------------------------------------

export type EvmTxRequest = {
  to: string;
  valueWei: bigint;
  data?: string;
  nonce: number;
  gasPriceWei: bigint;
  gasLimit: bigint;
  chainId: number;
};

export type SignedEvm = { rawTx: string; txHash: string };

/** Sign an EVM transaction offline (legacy type-0). Returns raw bytes + hash. */
export async function signEvmTransaction(privateKeyHex: string, request: EvmTxRequest): Promise<SignedEvm> {
  const wallet = new Wallet(privateKeyHex);
  const rawTx = await wallet.signTransaction({
    to: request.to,
    value: request.valueWei,
    data: request.data,
    nonce: request.nonce,
    gasPrice: request.gasPriceWei,
    gasLimit: request.gasLimit,
    chainId: request.chainId,
    type: 0,
  });
  return { rawTx, txHash: keccak256(rawTx) };
}

const ERC20 = new Interface(["function transfer(address to, uint256 amount) returns (bool)"]);

/** Encode `transfer(to, amount)` calldata for an ERC-20 token. */
export function encodeUsdtTransfer(to: string, amountMinor: bigint): string {
  return ERC20.encodeFunctionData("transfer", [normalizeCryptoAddress("ETH", to), amountMinor]);
}
