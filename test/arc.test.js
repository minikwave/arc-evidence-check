import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ARC_TESTNET,
  ARC_MAINNET,
  NETWORKS,
  DEFAULT_NETWORK,
  TRANSFER_TOPIC,
  NATIVE_PER_MINOR,
  USDC_DECIMALS,
  NATIVE_DECIMALS,
  isAddress,
  normalizeStatus,
  toBlockNumber,
  extractUsdcTransfers,
  canonicalTransfers,
  transferMatchesExpected,
} from "../src/arc.js";

const USDC = ARC_TESTNET.usdcErc20;
const NATIVE = ARC_TESTNET.nativeEmitter;
const EURC = "0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a";
const P1 = "0x" + "1".repeat(40);
const P2 = "0x" + "2".repeat(40);
const P3 = "0x" + "3".repeat(40);
const txAddr = (a) => "0x" + "0".repeat(24) + a.slice(2);
const uint = (v) => "0x" + BigInt(v).toString(16).padStart(64, "0");
const tlog = (address, from, to, value, extra = {}) => ({
  address,
  topics: [TRANSFER_TOPIC, txAddr(from), txAddr(to)],
  data: uint(value),
  logIndex: extra.logIndex ?? "0x0",
  removed: extra.removed ?? false,
});

test("Arc testnet parameters match the 2026-12-24 official docs check", () => {
  assert.equal(ARC_TESTNET.network, "eip155:5042002");
  assert.equal(ARC_TESTNET.chainId, 5042002);
  assert.equal(ARC_TESTNET.rpcUrl, "https://rpc.testnet.arc.io");
  assert.equal(ARC_TESTNET.explorerUrl, "https://explorer.testnet.arc.io");
  assert.equal(ARC_TESTNET.usdcErc20, "0x3600000000000000000000000000000000000000");
  assert.equal(ARC_TESTNET.nativeEmitter, "0xfffffffffffffffffffffffffffffffffffffffe");
  assert.equal(ARC_TESTNET.usdcErc20.length, 42);
  assert.equal(ARC_TESTNET.nativeEmitter.length, 42);
  assert.equal(ARC_TESTNET.usdcDecimals, 6);
  assert.equal(ARC_TESTNET.nativeDecimals, 18);
  assert.equal(ARC_TESTNET.cctpDomain, 26);
  assert.equal(DEFAULT_NETWORK, "eip155:5042002");
});

test("Arc mainnet parameters mirror the official docs", () => {
  assert.equal(ARC_MAINNET.network, "eip155:5042");
  assert.equal(ARC_MAINNET.chainId, 5042);
  assert.equal(ARC_MAINNET.rpcUrl, "https://rpc.mainnet.arc.io");
  assert.equal(ARC_MAINNET.explorerUrl, "https://explorer.arc.io");
  assert.equal(ARC_MAINNET.usdcErc20, ARC_TESTNET.usdcErc20);
  assert.equal(ARC_MAINNET.nativeEmitter, ARC_TESTNET.nativeEmitter);
  assert.deepEqual(Object.keys(NETWORKS).sort(), ["eip155:5042", "eip155:5042002"]);
});

test("decimals scale and Transfer topic are the documented values", () => {
  assert.equal(NATIVE_PER_MINOR, 1000000000000n);
  assert.equal(USDC_DECIMALS, 6);
  assert.equal(NATIVE_DECIMALS, 18);
  assert.equal(TRANSFER_TOPIC, "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef");
});

test("isAddress accepts nonzero 20-byte hex addresses only", () => {
  assert.equal(isAddress(P1), true);
  assert.equal(isAddress("0xAbCdEf0123456789aBcDeF0123456789AbCdEf01"), true);
  for (const bad of ["0x" + "0".repeat(40), "0x123", "1".repeat(40), null, 7, P1 + "0"]) {
    assert.equal(isAddress(bad), false, String(bad));
  }
});

test("normalizeStatus maps viem and JSON-RPC status values", () => {
  assert.equal(normalizeStatus("success"), "success");
  assert.equal(normalizeStatus("0x1"), "success");
  assert.equal(normalizeStatus("reverted"), "reverted");
  assert.equal(normalizeStatus("0x0"), "reverted");
  assert.equal(normalizeStatus("pending"), "pending");
  assert.equal(normalizeStatus("weird"), null);
  assert.equal(normalizeStatus(undefined), null);
});

test("toBlockNumber parses hex strings and integers", () => {
  assert.equal(toBlockNumber("0x4b47eaa"), 78937770);
  assert.equal(toBlockNumber(78937770), 78937770);
  assert.equal(toBlockNumber("0xzz"), null);
  assert.equal(toBlockNumber(-1), null);
  assert.equal(toBlockNumber(null), null);
});

test("extractUsdcTransfers decodes both emitters and skips other contracts", () => {
  const logs = [
    tlog(EURC, P1, P2, 1000000, { logIndex: "0x0" }),
    tlog(NATIVE, P1, P2, 1000000n * NATIVE_PER_MINOR, { logIndex: "0x1" }),
    tlog(USDC, P1, P2, 1000000, { logIndex: "0x2" }),
    { address: P3, topics: [TRANSFER_TOPIC, txAddr(P1), txAddr(P2), "0x" + "0".repeat(64)], data: "0x", logIndex: "0x3" },
  ];
  const parsed = extractUsdcTransfers(logs, ARC_TESTNET);
  assert.equal(parsed.otherTokenLogs, 1);
  assert.equal(parsed.otherLogs, 1);
  assert.equal(parsed.stale, false);
  assert.equal(parsed.raw.length, 2);
  assert.deepEqual(parsed.raw.map((t) => t.emitter), ["native", "erc20"]);
  assert.equal(parsed.raw[0].from, P1);
  assert.equal(parsed.raw[0].to, P2);
  assert.equal(parsed.raw[0].value, 1000000n * NATIVE_PER_MINOR);
  assert.equal(parsed.raw[1].value, 1000000n);
});

test("extractUsdcTransfers refuses malformed Transfer logs from a USDC emitter", () => {
  const malformed = [
    { address: USDC, topics: [TRANSFER_TOPIC, txAddr(P1), txAddr(P2)], data: "0x" },
    { address: USDC, topics: [TRANSFER_TOPIC, txAddr(P1)], data: uint(1) },
    { address: NATIVE, topics: [TRANSFER_TOPIC, "0x" + "f".repeat(64), txAddr(P2)], data: uint(1) },
  ];
  for (const log of malformed) {
    assert.throws(() => extractUsdcTransfers([log], ARC_TESTNET), /malformed_log/);
  }
});

test("extractUsdcTransfers flags removed logs as stale", () => {
  const parsed = extractUsdcTransfers([tlog(USDC, P1, P2, 1000000, { removed: true })], ARC_TESTNET);
  assert.equal(parsed.stale, true);
});

test("canonicalTransfers pairs the two logs of one ERC-20 movement exactly once", () => {
  const raw = extractUsdcTransfers([
    tlog(NATIVE, P1, P2, 1000000n * NATIVE_PER_MINOR, { logIndex: "0x0" }),
    tlog(USDC, P1, P2, 1000000, { logIndex: "0x2" }),
  ], ARC_TESTNET).raw;
  const transfers = canonicalTransfers(raw);
  assert.equal(transfers.length, 1);
  assert.deepEqual(transfers[0].emitters, ["erc20", "native"]);
  assert.equal(transfers[0].amountMinor, "1000000");
  assert.equal(transfers[0].amountNative18, "1000000000000000000");
  assert.deepEqual(transfers[0].logIndexes, ["0x2", "0x0"]);
});

test("canonicalTransfers keeps unpaired native value with sub-minor precision as amountMinor null", () => {
  const raw = extractUsdcTransfers([tlog(NATIVE, P1, P2, 1000000n * NATIVE_PER_MINOR + 1n)], ARC_TESTNET).raw;
  const transfers = canonicalTransfers(raw);
  assert.equal(transfers.length, 1);
  assert.equal(transfers[0].amountMinor, null);
  assert.equal(transfers[0].amountNative18, "1000000000000000001");
  assert.deepEqual(transfers[0].emitters, ["native"]);
});

test("canonicalTransfers does not pair logs whose values disagree", () => {
  const raw = extractUsdcTransfers([
    tlog(NATIVE, P1, P2, 500n * NATIVE_PER_MINOR),
    tlog(USDC, P1, P2, 1000000),
  ], ARC_TESTNET).raw;
  const transfers = canonicalTransfers(raw);
  assert.equal(transfers.length, 2);
  assert.deepEqual(transfers.map((t) => t.emitters), [["erc20"], ["native"]]);
});

test("canonicalTransfers pairs two identical movements with two native logs", () => {
  const raw = extractUsdcTransfers([
    tlog(NATIVE, P1, P2, 1000000n * NATIVE_PER_MINOR, { logIndex: "0x0" }),
    tlog(USDC, P1, P2, 1000000, { logIndex: "0x1" }),
    tlog(NATIVE, P1, P2, 1000000n * NATIVE_PER_MINOR, { logIndex: "0x2" }),
    tlog(USDC, P1, P2, 1000000, { logIndex: "0x3" }),
  ], ARC_TESTNET).raw;
  const transfers = canonicalTransfers(raw);
  assert.equal(transfers.length, 2);
  assert.ok(transfers.every((t) => t.emitters.length === 2));
});

test("transferMatchesExpected compares ERC-20 in 6 decimals and native-only in 18 decimals", () => {
  const paired = { emitters: ["erc20", "native"], amountMinor: "1000000", amountNative18: "1000000000000000000" };
  const nativeOnly = { emitters: ["native"], amountMinor: "1000000", amountNative18: "1000000000000000000" };
  const subMinor = { emitters: ["native"], amountMinor: null, amountNative18: "1000000000000000001" };
  assert.equal(transferMatchesExpected(paired, "1000000"), true);
  assert.equal(transferMatchesExpected(paired, "1000001"), false);
  assert.equal(transferMatchesExpected(nativeOnly, "1000000"), true);
  assert.equal(transferMatchesExpected(subMinor, "1000000"), false);
});
