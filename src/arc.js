// Arc network parameters and USDC Transfer log parsing.
//
// Every value below was checked on 2026-12-24 against the public Arc docs and,
// for the chain IDs, USDC contract and decimals, against a read-only RPC call:
// see docs/ARC-TESTNET-PARAMETERS.md and evidence/arc-testnet-probe-2026-12-24.json.
//
// Two USDC Transfer emitters exist on Arc (docs.arc.io/arc/references/usdc-system-events):
//   - ERC-20 USDC contract 0x3600...0000   : Transfer, 6 decimals
//   - native system emitter 0xffff...fffe  : Transfer (EIP-7708), 18 decimals
// An ERC-20 transfer() emits a log from both emitters for the same movement.
// A plain native send emits only the system emitter log.
// This module decodes both, keeps 6-decimal minor units as the common unit,
// and pairs the two logs of one movement so nothing is counted twice.

export const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export const USDC_DECIMALS = 6;
export const NATIVE_DECIMALS = 18;

// One 6-decimal USDC minor unit equals this many 18-decimal native units (10^12).
export const NATIVE_PER_MINOR = 10n ** BigInt(NATIVE_DECIMALS - USDC_DECIMALS);

const ZERO_ADDRESS = "0x" + "0".repeat(40);
export const ZERO_TX_HASH = "0x" + "0".repeat(64);

// Addresses shared by Arc mainnet and Arc testnet (docs.arc.io/integrate/infrastructure).
const USDC_ERC20 = "0x3600000000000000000000000000000000000000";
// EIP-7708 system emitter. The docs HTML prints a mixed-case literal that is 41 hex
// digits long; the address in real Arc logs is 40 hex digits (0xffff...fffe).
const NATIVE_EMITTER = "0xfffffffffffffffffffffffffffffffffffffffe";

export const ARC_TESTNET = Object.freeze({
  name: "Arc Testnet",
  network: "eip155:5042002",
  chainId: 5042002,
  rpcUrl: "https://rpc.testnet.arc.io",
  explorerUrl: "https://explorer.testnet.arc.io",
  usdcErc20: USDC_ERC20,
  nativeEmitter: NATIVE_EMITTER,
  usdcDecimals: USDC_DECIMALS,
  nativeDecimals: NATIVE_DECIMALS,
  cctpDomain: 26,
  faucetUrl: "https://faucet.circle.com",
});

// Arc mainnet is listed in the same official docs (chain 5042, explorer.arc.io).
// The default and the M1 demo stay on Arc testnet; mainnet is configured so a caller
// that asks for eip155:5042 gets the right chain guard instead of a false match.
export const ARC_MAINNET = Object.freeze({
  name: "Arc",
  network: "eip155:5042",
  chainId: 5042,
  rpcUrl: "https://rpc.mainnet.arc.io",
  explorerUrl: "https://explorer.arc.io",
  usdcErc20: USDC_ERC20,
  nativeEmitter: NATIVE_EMITTER,
  usdcDecimals: USDC_DECIMALS,
  nativeDecimals: NATIVE_DECIMALS,
  cctpDomain: 26,
});

export const NETWORKS = Object.freeze({
  [ARC_TESTNET.network]: ARC_TESTNET,
  [ARC_MAINNET.network]: ARC_MAINNET,
});

export const DEFAULT_NETWORK = ARC_TESTNET.network;

export function isAddress(value) {
  return typeof value === "string" && /^0x[\da-f]{40}$/i.test(value)
    && value.toLowerCase() !== ZERO_ADDRESS;
}

function isTopicAddress(value) {
  return typeof value === "string" && /^0x0{24}[\da-f]{40}$/i.test(value);
}

// Accepts viem-style receipts ("success" / "reverted" / "pending") and raw
// JSON-RPC receipts ("0x1" / "0x0"). Returns null for anything unrecognised.
export function normalizeStatus(status) {
  if (status === "success" || status === true || status === "0x1" || status === 1) return "success";
  if (status === "reverted" || status === false || status === "0x0" || status === 0) return "reverted";
  if (status === "pending") return "pending";
  return null;
}

export function toBlockNumber(value) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === "string" && /^0x[\da-f]+$/i.test(value)) {
    const n = Number.parseInt(value, 16);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  return null;
}

// Decodes USDC Transfer logs from both emitters. Other contracts' logs are skipped
// and counted. A malformed Transfer log from a USDC emitter, or a log flagged
// removed, is never guessed at: the caller gets an exception ("malformed_log")
// or stale:true and must not return a verified result.
export function extractUsdcTransfers(logs, network) {
  const usdc = network.usdcErc20.toLowerCase();
  const native = network.nativeEmitter.toLowerCase();
  const raw = [];
  let otherTokenLogs = 0;
  let otherLogs = 0;
  let stale = false;

  for (const log of logs) {
    if (!log || typeof log !== "object" || Array.isArray(log)) throw new Error("malformed_log");
    const emitter = typeof log.address === "string" ? log.address.toLowerCase() : null;
    const topics = log.topics;
    const fromUsdcEmitter = emitter === usdc || emitter === native;

    if (!fromUsdcEmitter) {
      // A Transfer from some other token contract (for example EURC) is not USDC.
      const looksLikeTransfer = Array.isArray(topics) && topics.length === 3
        && typeof topics[0] === "string" && topics[0].toLowerCase() === TRANSFER_TOPIC;
      if (looksLikeTransfer) otherTokenLogs += 1;
      else otherLogs += 1;
      continue;
    }

    // Logs from the USDC contract that are not Transfer (Blocklisted, UnBlocklisted...).
    if (!Array.isArray(topics) || typeof topics[0] !== "string"
      || topics[0].toLowerCase() !== TRANSFER_TOPIC) {
      otherLogs += 1;
      continue;
    }

    if (topics.length !== 3 || !isTopicAddress(topics[1]) || !isTopicAddress(topics[2])
      || typeof log.data !== "string" || !/^0x[\da-f]{64}$/i.test(log.data)) {
      throw new Error("malformed_log");
    }
    if (log.removed === true) stale = true;

    raw.push({
      emitter: emitter === usdc ? "erc20" : "native",
      from: "0x" + topics[1].slice(26).toLowerCase(),
      to: "0x" + topics[2].slice(26).toLowerCase(),
      value: BigInt(log.data),
      logIndex: typeof log.logIndex === "string" || typeof log.logIndex === "number"
        ? String(log.logIndex)
        : null,
    });
  }

  return { raw, stale, otherTokenLogs, otherLogs };
}

// Turns raw logs into canonical movements. An ERC-20 log and a native log with the
// same from/to and native value === erc20 value * 10^12 are one movement (emitters
// ["erc20", "native"]). A native-only value that is not a whole multiple of 10^12
// has no 6-decimal equivalent and keeps amountMinor = null.
export function canonicalTransfers(raw) {
  const erc20 = raw.filter((t) => t.emitter === "erc20");
  const native = raw.filter((t) => t.emitter === "native");
  const nativeUsed = new Array(native.length).fill(false);
  const out = [];

  for (const e of erc20) {
    const pairIndex = native.findIndex((n, i) => !nativeUsed[i]
      && n.from === e.from && n.to === e.to && n.value === e.value * NATIVE_PER_MINOR);
    if (pairIndex >= 0) {
      nativeUsed[pairIndex] = true;
      const n = native[pairIndex];
      out.push({
        from: e.from,
        to: e.to,
        amountMinor: e.value.toString(),
        amountNative18: n.value.toString(),
        emitters: ["erc20", "native"],
        logIndexes: [e.logIndex, n.logIndex],
      });
    } else {
      out.push({
        from: e.from,
        to: e.to,
        amountMinor: e.value.toString(),
        amountNative18: null,
        emitters: ["erc20"],
        logIndexes: [e.logIndex],
      });
    }
  }

  for (let i = 0; i < native.length; i++) {
    if (nativeUsed[i]) continue;
    const n = native[i];
    const exact = n.value % NATIVE_PER_MINOR === 0n;
    out.push({
      from: n.from,
      to: n.to,
      amountMinor: exact ? (n.value / NATIVE_PER_MINOR).toString() : null,
      amountNative18: n.value.toString(),
      emitters: ["native"],
      logIndexes: [n.logIndex],
    });
  }

  return out;
}

// Expected amounts are 6-decimal minor units, the same unit x402-evidence-check uses.
// An ERC-20 movement is compared in 6 decimals; a native-only movement is compared
// in 18 decimals against expectedMinor * 10^12, so a sub-minor native value can
// never round into a match.
export function transferMatchesExpected(transfer, expectedAmountMinor) {
  if (transfer.emitters.includes("erc20")) {
    return transfer.amountMinor === expectedAmountMinor;
  }
  return transfer.amountNative18 === (BigInt(expectedAmountMinor) * NATIVE_PER_MINOR).toString();
}
