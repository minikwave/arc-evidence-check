import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, httpStatusFor } from "../server.js";
import { loadSyntheticFixtures, createFixtureReader } from "../src/fixtures.js";

const fixtures = loadSyntheticFixtures();
const byId = new Map(fixtures.map((f) => [f.id, f]));

async function start(t, server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}

function readerFor(fixture) {
  return createFixtureReader(fixture);
}

test("lookup server: health, page, settled check, mismatch, refusal and unknown", async (t) => {
  const settled = byId.get("01-settled-erc20-pair");
  let next = settled;
  let current = createFixtureReader(next);
  const reader = {
    getChainId: () => current.getChainId(),
    getTransactionReceipt: (...a) => current.getTransactionReceipt(...a),
    getBlockByNumber: (...a) => current.getBlockByNumber(...a),
  };
  const base = await start(t, createServer(reader));

  const health = await (await fetch(base + "/health")).json();
  assert.equal(health.status, "ok");
  assert.equal(health.mode, "lookup");
  assert.equal(health.demo, false);
  assert.equal(health.network, "eip155:5042002");
  assert.equal(health.readOnly, true);
  assert.ok(health.networks.includes("eip155:5042"));

  assert.match(await (await fetch(base)).text(), /Arc/);

  async function check(fixture, status, reason) {
    next = fixture;
    current = readerFor(next);
    const response = await fetch(base + "/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(next.request),
    });
    assert.equal(response.status, status);
    const body = await response.json();
    assert.equal(body.reason, reason);
    assert.equal(body.status, fixture.expect.status);
    assert.equal(body.verified, reason === "ok");
    return body;
  }

  await check(settled, 200, "ok");
  await check(byId.get("05-amount-short"), 200, "transfer_mismatch");
  await check(byId.get("02-pending-no-receipt"), 200, "pending_or_unknown");
  await check(byId.get("03-chain-id-mismatch"), 200, "chain_mismatch");
  await check(byId.get("12-unsupported-network"), 400, "unsupported_network");
  await check(byId.get("11-rpc-timeout"), 503, "timeout");
  await check(byId.get("06-empty-response-unknown"), 503, "empty_response");
  await check(byId.get("10-stale-blockhash"), 200, "stale_receipt");

  const notFound = await fetch(base + "/check");
  assert.equal(notFound.status, 404);
  const badJson = await fetch(base + "/check", { method: "POST", body: "{" });
  assert.equal(badJson.status, 400);
  const tooBig = await fetch(base + "/check", { method: "POST", body: "x".repeat(17000) });
  assert.equal(tooBig.status, 413);
});

test("demo server accepts only a scenario name and labels every answer as demo", async (t) => {
  const base = await start(t, createServer(undefined, { demo: true }));

  const health = await (await fetch(base + "/health")).json();
  assert.equal(health.mode, "demo");
  assert.equal(health.demo, true);
  assert.match(await (await fetch(base)).text(), /DEMO/i);

  const ok = await fetch(base + "/check", {
    method: "POST",
    body: JSON.stringify({ scenario: "settled" }),
  });
  assert.equal(ok.status, 200);
  const okBody = await ok.json();
  assert.equal(okBody.demo, true);
  assert.equal(okBody.status, "VERIFIED");
  assert.equal("verified" in okBody, false);

  const refused = await fetch(base + "/check", {
    method: "POST",
    body: JSON.stringify({ transactionHash: "0x" + "a".repeat(64) }),
  });
  assert.equal(refused.status, 400);
  assert.equal((await refused.json()).reason, "invalid_request");

  const tooBig = await fetch(base + "/check", { method: "POST", body: "{" + " ".repeat(200) + "}" });
  assert.equal(tooBig.status, 413);
});

test("http status mapping is stable", () => {
  assert.equal(httpStatusFor("ok"), 200);
  assert.equal(httpStatusFor("transfer_mismatch"), 200);
  assert.equal(httpStatusFor("chain_mismatch"), 200);
  assert.equal(httpStatusFor("invalid_request"), 400);
  assert.equal(httpStatusFor("unsupported_network"), 400);
  assert.equal(httpStatusFor("timeout"), 503);
  assert.equal(httpStatusFor("lookup_failed"), 503);
  assert.equal(httpStatusFor("invalid_receipt"), 503);
  assert.equal(httpStatusFor("empty_response"), 503);
});
