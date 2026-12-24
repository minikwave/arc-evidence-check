import { test } from "node:test";
import assert from "node:assert/strict";
import { checkArcSettlement, EVIDENCE_STATUSES, REASON_TO_STATUS } from "../src/index.js";
import {
  loadSyntheticFixtures,
  loadRecordedFixtures,
  createFixtureReader,
} from "../src/fixtures.js";

function assertAgainstExpect(fixture, result) {
  assert.equal(result.verified, fixture.expect.verified, fixture.id + " verified");
  assert.equal(result.status, fixture.expect.status, fixture.id + " status");
  assert.equal(result.reason, fixture.expect.reason, fixture.id + " reason");
  assert.ok(EVIDENCE_STATUSES.includes(result.status), fixture.id + " uses a known status");
  if (fixture.expect.matched !== undefined) {
    assert.equal(result.detail?.matched, fixture.expect.matched, fixture.id + " matched");
  }
  if (fixture.expect.transfers !== undefined) {
    assert.equal(result.detail?.transfers.length, fixture.expect.transfers, fixture.id + " transfers");
  }
  if (fixture.expect.otherTokenLogs !== undefined) {
    assert.equal(result.detail?.otherTokenLogs, fixture.expect.otherTokenLogs, fixture.id + " otherTokenLogs");
  }
  if (fixture.expect.otherLogs !== undefined) {
    assert.equal(result.detail?.otherLogs, fixture.expect.otherLogs, fixture.id + " otherLogs");
  }
}

test("the synthetic fixture set covers the six required categories", () => {
  const fixtures = loadSyntheticFixtures();
  assert.ok(fixtures.length >= 6);
  const ids = fixtures.map((f) => f.id).join(" ");
  for (const needed of [
    "01-settled", "02-pending", "03-chain-id-mismatch",
    "04-token-address-mismatch", "05-amount-short", "06-empty-response",
  ]) {
    assert.ok(ids.includes(needed), "missing " + needed);
  }
  assert.ok(fixtures.every((f) => f.kind === "synthetic" && f.rpc && f.expect && f.request));
});

for (const fixture of loadSyntheticFixtures()) {
  test("synthetic/" + fixture.id + " -> " + fixture.expect.status + "/" + fixture.expect.reason, async () => {
    const result = await checkArcSettlement(fixture.request, createFixtureReader(fixture));
    assertAgainstExpect(fixture, result);
  });
}

for (const fixture of loadRecordedFixtures()) {
  test("recorded/" + fixture.id + " -> " + fixture.expect.status + "/" + fixture.expect.reason, async () => {
    const result = await checkArcSettlement(fixture.request, createFixtureReader(fixture));
    assertAgainstExpect(fixture, result);
  });
}

test("recorded Arc testnet transactions carry the expected raw shape", () => {
  const recorded = loadRecordedFixtures();
  assert.ok(recorded.length >= 2);
  for (const fixture of recorded) {
    assert.equal(fixture.kind, "recorded-arc-testnet");
    assert.equal(fixture.rpc.chainId, 5042002);
    assert.equal(fixture.rpc.receipt.status, "0x1");
    assert.ok(Array.isArray(fixture.rpc.receipt.logs) && fixture.rpc.receipt.logs.length > 0);
    assert.equal(fixture.rpc.block.hash, fixture.rpc.receipt.blockHash);
  }
});

test("dual emitter movement is one canonical transfer and is matched once", async () => {
  const fixture = loadSyntheticFixtures().find((f) => f.id === "01-settled-erc20-pair");
  const result = await checkArcSettlement(fixture.request, createFixtureReader(fixture));
  assert.equal(result.verified, true);
  assert.equal(result.status, "VERIFIED");
  assert.equal(result.detail.transfers.length, 1);
  assert.deepEqual(result.detail.transfers[0].emitters, ["erc20", "native"]);
  assert.equal(result.detail.transfers[0].amountMinor, "1000000");
  assert.equal(result.detail.matched, 1);
  assert.equal(result.observedChainId, 5042002);
  assert.equal(result.expectedChainId, 5042002);
  assert.equal(result.detail.block.canonical, true);
});

test("the recorded swap ignores the EURC transfer and matches the paired USDC logs once", async () => {
  const fixture = loadRecordedFixtures().find((f) => f.id === "recorded-tx-e8ddfa7a-erc20-swap");
  const result = await checkArcSettlement(fixture.request, createFixtureReader(fixture));
  assert.equal(result.verified, true);
  assert.equal(result.detail.otherTokenLogs, 1);
  assert.equal(result.detail.otherLogs, 1);
  assert.equal(result.detail.transfers.length, 1);
  assert.equal(result.detail.transfers[0].amountMinor, "9042054");
  assert.equal(result.detail.transfers[0].amountNative18, "9042054000000000000");
  assert.deepEqual(result.detail.transfers[0].emitters, ["erc20", "native"]);
});

test("a chain mismatch never reads the receipt", async () => {
  const fixture = loadSyntheticFixtures().find((f) => f.id === "03-chain-id-mismatch");
  let receiptCalls = 0;
  const reader = createFixtureReader(fixture);
  const wrapped = {
    getChainId: () => reader.getChainId(),
    getTransactionReceipt: async (...args) => { receiptCalls += 1; return reader.getTransactionReceipt(...args); },
    getBlockByNumber: (...args) => reader.getBlockByNumber(...args),
  };
  const result = await checkArcSettlement(fixture.request, wrapped);
  assert.equal(result.reason, "chain_mismatch");
  assert.equal(result.observedChainId, 5042);
  assert.equal(result.expectedChainId, 5042002);
  assert.equal(receiptCalls, 0);
});

test("only VERIFIED sets verified=true across every fixture", async () => {
  for (const fixture of [...loadSyntheticFixtures(), ...loadRecordedFixtures()]) {
    const result = await checkArcSettlement(fixture.request, createFixtureReader(fixture));
    assert.equal(result.verified, result.status === "VERIFIED", fixture.id);
    assert.equal(result.verified, result.reason === "ok", fixture.id);
    assert.equal(REASON_TO_STATUS[result.reason], result.status, fixture.id);
  }
});

test("results are deterministic and JSON-serialisable", async () => {
  const fixture = loadRecordedFixtures()[0];
  const a = await checkArcSettlement(fixture.request, createFixtureReader(fixture));
  const b = await checkArcSettlement(fixture.request, createFixtureReader(fixture));
  assert.deepEqual(a, b);
  assert.deepEqual(JSON.parse(JSON.stringify(a)), a);
});

test("non-object input is invalid_request; a missing network defaults to Arc testnet", async () => {
  assert.equal((await checkArcSettlement(null)).reason, "invalid_request");
  assert.equal((await checkArcSettlement("x")).reason, "invalid_request");
  assert.equal((await checkArcSettlement([])).reason, "invalid_request");
  const fixture = loadSyntheticFixtures().find((f) => f.id === "01-settled-erc20-pair");
  const request = { ...fixture.request };
  delete request.network;
  const result = await checkArcSettlement(request, createFixtureReader(fixture));
  assert.equal(result.network, "eip155:5042002");
  assert.equal(result.status, "VERIFIED");
});

test("a reader that throws TransactionReceiptNotFoundError yields PENDING", async () => {
  const fixture = loadSyntheticFixtures().find((f) => f.id === "01-settled-erc20-pair");
  const reader = {
    getChainId: async () => 5042002,
    getTransactionReceipt: async () => { throw Object.assign(new Error("not found"), { name: "TransactionReceiptNotFoundError" }); },
    getBlockByNumber: async () => null,
  };
  const result = await checkArcSettlement(fixture.request, reader);
  assert.equal(result.status, "PENDING");
  assert.equal(result.reason, "pending_or_unknown");
});

test("invalid expected inputs are refused without consulting the reader", async () => {
  const fixture = loadSyntheticFixtures().find((f) => f.id === "01-settled-erc20-pair");
  let called = 0;
  const reader = {
    getChainId: async () => { called += 1; return 5042002; },
    getTransactionReceipt: async () => { called += 1; return null; },
    getBlockByNumber: async () => { called += 1; return null; },
  };
  const bad = [
    { ...fixture.request, expectedAmountMinor: "0" },
    { ...fixture.request, expectedAmountMinor: "01" },
    { ...fixture.request, expectedAmountMinor: 1000000 },
    { ...fixture.request, expectedPayer: "0x" + "0".repeat(40) },
    { ...fixture.request, expectedPayee: "0xff" },
    { ...fixture.request, transactionHash: "0x1234" },
  ];
  for (const request of bad) {
    const result = await checkArcSettlement(request, reader);
    assert.equal(result.status, "REFUSED");
    assert.equal(result.reason, "invalid_request");
  }
  assert.equal(called, 0);
});
