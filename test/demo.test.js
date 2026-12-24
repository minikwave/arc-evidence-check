import { test } from "node:test";
import assert from "node:assert/strict";
import { runDemo, DEMO_SCENARIOS } from "../src/demo.js";
import { loadSyntheticFixtures } from "../src/fixtures.js";

const byId = new Map(loadSyntheticFixtures().map((f) => [f.id, f]));

test("demo exposes the six required scenarios plus three more", () => {
  for (const name of [
    "settled", "pending", "chain_id_mismatch",
    "token_address_mismatch", "amount_short", "empty_response",
  ]) {
    assert.ok(DEMO_SCENARIOS.includes(name), name);
  }
  assert.equal(DEMO_SCENARIOS.length, 9);
});

for (const scenario of DEMO_SCENARIOS) {
  test("demo scenario " + scenario + " matches its fixture expectation", async () => {
    const result = await runDemo({ scenario });
    assert.equal(result.demo, true);
    assert.equal(result.scenario, scenario);
    assert.equal(result.matchedExpectation, true);
    const fixture = byId.get(result.fixture);
    assert.ok(fixture, "fixture exists");
    assert.equal(result.status, fixture.expect.status);
    assert.equal(result.reason, fixture.expect.reason);
    assert.equal(result.sampleMatched, fixture.expect.verified);
    assert.equal("verified" in result, false, "demo response must not carry a top-level verified flag");
    assert.equal(result.matchedTransfers, fixture.expect.matched ?? 0);
  });
}

test("demo rejects transaction details and extra properties", async () => {
  const rejected = [
    null,
    undefined,
    [],
    "settled",
    {},
    { scenario: "nope" },
    { scenario: "settled", extra: 1 },
    { transactionHash: "0x" + "a".repeat(64) },
    { scenario: "settled", transactionHash: "0x" + "a".repeat(64) },
    { expectedPayer: "0x" + "1".repeat(40) },
  ];
  for (const body of rejected) {
    const result = await runDemo(body);
    assert.equal(result.demo, true);
    assert.equal(result.reason, "invalid_request");
    assert.equal(result.status, "REFUSED");
    assert.equal(result.sampleMatched, false);
    assert.equal("verified" in result, false);
  }
});

test("demo never reads a fixture outside the fixed scenario map", async () => {
  const result = await runDemo({ scenario: "01-settled-erc20-pair" });
  assert.equal(result.reason, "invalid_request");
});
