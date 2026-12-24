// Loads the checked-in fixtures and turns one fixture's `rpc` block into a
// deterministic in-memory reader. No network is involved in fixture runs.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url));

export const FIXTURE_DIRS = Object.freeze({
  synthetic: join(PACKAGE_ROOT, "fixtures", "synthetic"),
  recorded: join(PACKAGE_ROOT, "fixtures", "recorded", "arc-testnet"),
});

export function listFixturePaths(kind) {
  const dir = FIXTURE_DIRS[kind];
  if (!dir) throw new Error("unknown fixture kind: " + kind);
  return readdirSync(dir).filter((name) => name.endsWith(".json")).sort()
    .map((name) => join(dir, name));
}

export function loadFixture(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function loadFixtures(kind) {
  return listFixturePaths(kind).map(loadFixture);
}

export function loadSyntheticFixtures() {
  return loadFixtures("synthetic");
}

export function loadRecordedFixtures() {
  return loadFixtures("recorded");
}

function namedError(name) {
  return Object.assign(new Error(name), { name });
}

export function createFixtureReader(fixture) {
  const rpc = fixture.rpc ?? {};
  return {
    async getChainId() {
      if (rpc.chainError) throw namedError(rpc.chainError);
      return rpc.chainId ?? null;
    },
    async getTransactionReceipt() {
      if (rpc.receiptError) throw namedError(rpc.receiptError);
      return rpc.receipt === undefined ? null : rpc.receipt;
    },
    async getBlockByNumber() {
      if (rpc.blockError) throw namedError(rpc.blockError);
      return rpc.block === undefined ? null : rpc.block;
    },
  };
}
