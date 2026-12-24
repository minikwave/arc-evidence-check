// arc-evidence-check — deterministic, read-only settlement evidence for USDC on Arc.
//
// The response contract mirrors x402-evidence-check (Base USDC):
//   verified (only VERIFIED has verified=true) + reason.
// On top of it this check returns a five-state evidence status
// (VERIFIED / PENDING / STALE / UNKNOWN / REFUSED) and the evidence it observed.
//
// This tool does NOT move funds, does NOT prove finality beyond anchoring the
// receipt to the canonical block at its height, and does NOT check whether a
// transfer was already used for another order. See README.md.

import {
  NETWORKS,
  DEFAULT_NETWORK,
  ZERO_TX_HASH,
  USDC_DECIMALS,
  isAddress,
  normalizeStatus,
  toBlockNumber,
  extractUsdcTransfers,
  canonicalTransfers,
  transferMatchesExpected,
} from "./arc.js";
import { createJsonRpcReader } from "./rpc.js";

export const REASON_TO_STATUS = Object.freeze({
  ok: "VERIFIED",
  pending_or_unknown: "PENDING",
  stale_receipt: "STALE",
  timeout: "UNKNOWN",
  lookup_failed: "UNKNOWN",
  invalid_receipt: "UNKNOWN",
  empty_response: "UNKNOWN",
  transfer_mismatch: "REFUSED",
  tx_not_success: "REFUSED",
  invalid_request: "REFUSED",
  unsupported_network: "REFUSED",
  chain_mismatch: "REFUSED",
  demo_placeholder: "REFUSED",
});

export const EVIDENCE_STATUSES = Object.freeze([
  "VERIFIED",
  "PENDING",
  "STALE",
  "UNKNOWN",
  "REFUSED",
]);

function result(reason, {
  network = null,
  expectedChainId = null,
  observedChainId = null,
  transactionHash = null,
  detail = null,
} = {}) {
  return {
    verified: reason === "ok",
    status: REASON_TO_STATUS[reason],
    reason,
    network,
    expectedChainId,
    observedChainId,
    transactionHash,
    detail,
  };
}

function isTimeout(error) {
  return error?.name === "TimeoutError" || error?.name === "AbortError"
    || error?.cause?.name === "TimeoutError";
}

export async function checkArcSettlement(input, reader) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return result("invalid_request");

  const network = input.network === undefined ? DEFAULT_NETWORK : input.network;
  const txHash = typeof input.transactionHash === "string"
    ? input.transactionHash.toLowerCase()
    : null;

  if (typeof network !== "string" || !Object.hasOwn(NETWORKS, network)) {
    return result("unsupported_network", {
      network: typeof network === "string" ? network : null,
      transactionHash: txHash,
    });
  }
  const net = NETWORKS[network];
  const ctx = { network: net.network, expectedChainId: net.chainId, transactionHash: txHash };

  if (input.transactionHash === ZERO_TX_HASH) return result("demo_placeholder", ctx);

  if (
    typeof input.transactionHash !== "string" || !/^0x[\da-f]{64}$/i.test(input.transactionHash)
    || !isAddress(input.expectedPayer) || !isAddress(input.expectedPayee)
    || typeof input.expectedAmountMinor !== "string"
    || !/^[1-9]\d{0,77}$/.test(input.expectedAmountMinor)
    || BigInt(input.expectedAmountMinor) >= 2n ** 256n
  ) {
    return result("invalid_request", ctx);
  }

  const detail = {
    expected: {
      payer: input.expectedPayer.toLowerCase(),
      payee: input.expectedPayee.toLowerCase(),
      amountMinor: input.expectedAmountMinor,
      decimals: USDC_DECIMALS,
    },
    block: null,
    transfers: [],
    matched: 0,
    otherTokenLogs: 0,
    otherLogs: 0,
  };
  const withDetail = (reason, extra = {}) => result(reason, { ...ctx, ...extra, detail });

  const rpc = reader ?? createJsonRpcReader(net);

  // 1. Chain guard: refuse to read evidence from an endpoint on another chain.
  let observedChainId;
  try {
    observedChainId = await rpc.getChainId();
  } catch (error) {
    return withDetail(isTimeout(error) ? "timeout" : "lookup_failed");
  }
  if (typeof observedChainId !== "number" || !Number.isSafeInteger(observedChainId) || observedChainId <= 0) {
    return withDetail("lookup_failed");
  }
  if (observedChainId !== net.chainId) {
    return withDetail("chain_mismatch", { observedChainId });
  }

  // 2. Receipt.
  let receipt;
  try {
    receipt = await rpc.getTransactionReceipt({ hash: input.transactionHash });
  } catch (error) {
    if (error?.name === "TransactionReceiptNotFoundError") return withDetail("pending_or_unknown", { observedChainId });
    return withDetail(isTimeout(error) ? "timeout" : "lookup_failed", { observedChainId });
  }
  if (receipt === null || receipt === undefined) return withDetail("pending_or_unknown", { observedChainId });
  if (typeof receipt !== "object" || Array.isArray(receipt) || Object.keys(receipt).length === 0) {
    return withDetail("empty_response", { observedChainId });
  }
  if (typeof receipt.transactionHash !== "string"
    || receipt.transactionHash.toLowerCase() !== input.transactionHash.toLowerCase()) {
    return withDetail("lookup_failed", { observedChainId });
  }

  const status = normalizeStatus(receipt.status);
  if (status === "pending") return withDetail("pending_or_unknown", { observedChainId });
  if (status === "reverted") return withDetail("tx_not_success", { observedChainId });
  if (status !== "success") return withDetail("invalid_receipt", { observedChainId });
  if (!Array.isArray(receipt.logs)) return withDetail("invalid_receipt", { observedChainId });

  // 3. Anchor the receipt to the canonical block at its height.
  //    If the block hash at that height differs (or the block cannot be read),
  //    the receipt is not usable evidence: STALE.
  if (receipt.blockHash == null && receipt.blockNumber == null) {
    return withDetail("invalid_receipt", { observedChainId });
  }
  const blockNumber = toBlockNumber(receipt.blockNumber);
  if (blockNumber === null || typeof receipt.blockHash !== "string"
    || !/^0x[\da-f]{64}$/i.test(receipt.blockHash)) {
    return withDetail("invalid_receipt", { observedChainId });
  }
  if (typeof rpc.getBlockByNumber !== "function") return withDetail("lookup_failed", { observedChainId });

  let block;
  try {
    block = await rpc.getBlockByNumber(blockNumber);
  } catch (error) {
    return withDetail(isTimeout(error) ? "timeout" : "lookup_failed", { observedChainId });
  }
  if (!block || typeof block !== "object" || typeof block.hash !== "string") {
    return withDetail("stale_receipt", { observedChainId });
  }
  if (block.hash.toLowerCase() !== receipt.blockHash.toLowerCase()) {
    return withDetail("stale_receipt", { observedChainId });
  }
  detail.block = { number: blockNumber, hash: receipt.blockHash.toLowerCase(), canonical: true };

  // 4. Parse USDC Transfer logs from both documented emitters and compare.
  let parsed;
  try {
    parsed = extractUsdcTransfers(receipt.logs, net);
  } catch {
    return withDetail("invalid_receipt", { observedChainId });
  }
  detail.otherTokenLogs = parsed.otherTokenLogs;
  detail.otherLogs = parsed.otherLogs;
  if (parsed.stale) return withDetail("stale_receipt", { observedChainId });

  const transfers = canonicalTransfers(parsed.raw);
  detail.transfers = transfers;
  detail.matched = transfers.filter((t) => t.from === detail.expected.payer
    && t.to === detail.expected.payee
    && transferMatchesExpected(t, detail.expected.amountMinor)).length;

  return withDetail(detail.matched > 0 ? "ok" : "transfer_mismatch", { observedChainId });
}
