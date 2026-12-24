// Runs one recorded fixture's request against the live, read-only Arc RPC.
// The request is a transaction hash and expected values only; nothing is signed
// and no transaction is sent.
//
//   node scripts/check-live.mjs fixtures/recorded/arc-testnet/recorded-tx-e8ddfa7a-erc20-swap.json

import { readFileSync } from "node:fs";
import { checkArcSettlement } from "../src/index.js";
import { NETWORKS, DEFAULT_NETWORK } from "../src/arc.js";
import { createJsonRpcReader } from "../src/rpc.js";

const fixturePath = process.argv[2];
if (!fixturePath) {
  console.error("usage: node scripts/check-live.mjs <fixture.json>");
  process.exit(2);
}

const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));
const networkKey = fixture.request.network ?? DEFAULT_NETWORK;
const network = NETWORKS[networkKey];
if (!network) {
  console.error("unsupported network in fixture: " + networkKey);
  process.exit(2);
}

const result = await checkArcSettlement(fixture.request, createJsonRpcReader(network));
const output = {
  live: true,
  readOnly: true,
  fixture: fixture.id ?? fixturePath,
  rpcUrl: network.rpcUrl,
  at: new Date().toISOString(),
  result,
};
process.stdout.write(JSON.stringify(output, null, 2) + "\n");
process.exitCode = result.verified ? 0 : 1;
