// Public demo mode. It accepts only one property, {"scenario": "<name>"}, and
// never reads a transaction from a caller or from the network. Every response is
// labelled demo:true and never carries a top-level verified flag, so a demo
// answer cannot be mistaken for settlement evidence for a real order.

import { join } from "node:path";
import { FIXTURE_DIRS, loadFixture, createFixtureReader } from "./fixtures.js";
import { checkArcSettlement } from "./index.js";

const SCENARIO_FIXTURES = Object.freeze({
  settled: "01-settled-erc20-pair",
  pending: "02-pending-no-receipt",
  chain_id_mismatch: "03-chain-id-mismatch",
  token_address_mismatch: "04-token-address-mismatch",
  amount_short: "05-amount-short",
  empty_response: "06-empty-response-unknown",
  native_only: "07-settled-native-only",
  reverted: "08-reverted-tx",
  stale: "10-stale-blockhash",
});

export const DEMO_SCENARIOS = Object.freeze(Object.keys(SCENARIO_FIXTURES));

export async function runDemo(body) {
  const keys = body && typeof body === "object" && !Array.isArray(body) ? Object.keys(body) : [];
  if (keys.length !== 1 || keys[0] !== "scenario" || typeof body.scenario !== "string"
    || !Object.hasOwn(SCENARIO_FIXTURES, body.scenario)) {
    return { demo: true, sampleMatched: false, status: "REFUSED", reason: "invalid_request" };
  }

  const scenario = body.scenario;
  const fixture = loadFixture(join(FIXTURE_DIRS.synthetic, SCENARIO_FIXTURES[scenario] + ".json"));
  const check = await checkArcSettlement(fixture.request, createFixtureReader(fixture));

  return {
    demo: true,
    scenario,
    fixture: fixture.id,
    // sampleMatched reports only whether the synthetic sample contains a
    // matching transfer. It is not a settlement result.
    sampleMatched: check.verified,
    status: check.status,
    reason: check.reason,
    expectedStatus: fixture.expect.status,
    expectedReason: fixture.expect.reason,
    matchedExpectation: check.status === fixture.expect.status && check.reason === fixture.expect.reason,
    matchedTransfers: check.detail?.matched ?? 0,
  };
}
