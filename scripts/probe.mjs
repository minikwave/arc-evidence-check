// Read-only probe of the Arc RPC endpoint.
// Calls eth_chainId, eth_blockNumber, eth_getCode and eth_call (decimals, symbol).
// It never signs, never sends a transaction and needs no wallet or key.
//
//   node scripts/probe.mjs                 # Arc testnet (default)
//   node scripts/probe.mjs --network mainnet
//   node scripts/probe.mjs --network testnet --out some-file.json

import { writeFileSync } from "node:fs";
import { ARC_TESTNET, ARC_MAINNET } from "../src/arc.js";

const args = process.argv.slice(2);
const networkName = args.includes("--network") ? args[args.indexOf("--network") + 1] : "testnet";
const outPath = args.includes("--out") ? args[args.indexOf("--out") + 1] : null;
const network = networkName === "mainnet" ? ARC_MAINNET : ARC_TESTNET;

const DECIMALS_SELECTOR = "0x313ce567";
const SYMBOL_SELECTOR = "0x95d89b41";

async function rpc(method, params, id) {
  const response = await fetch(network.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${method}`);
  const payload = await response.json();
  if (payload.error) throw new Error(`${method}: ${payload.error.code} ${payload.error.message}`);
  return payload.result;
}

function decodeString(hex) {
  if (typeof hex !== "string" || hex.length < 130) return null;
  const len = Number.parseInt(hex.slice(66, 130), 16);
  const body = hex.slice(130, 130 + len * 2);
  return Buffer.from(body, "hex").toString("utf8");
}

const startedAt = new Date().toISOString();
const checks = {};

checks.chainId = { method: "eth_chainId", expected: network.chainId };
checks.blockNumber = { method: "eth_blockNumber" };
checks.usdcCode = { method: "eth_getCode", address: network.usdcErc20 };
checks.usdcDecimals = { method: "eth_call", address: network.usdcErc20, selector: DECIMALS_SELECTOR, expected: network.usdcDecimals };
checks.usdcSymbol = { method: "eth_call", address: network.usdcErc20, selector: SYMBOL_SELECTOR };
checks.nativeEmitterCode = { method: "eth_getCode", address: network.nativeEmitter };

try {
  const chainIdHex = await rpc("eth_chainId", [], 1);
  checks.chainId.observed = Number.parseInt(chainIdHex, 16);
  checks.chainId.match = checks.chainId.observed === network.chainId;

  const blockHex = await rpc("eth_blockNumber", [], 2);
  checks.blockNumber.observed = Number.parseInt(blockHex, 16);

  const usdcCode = await rpc("eth_getCode", [network.usdcErc20, "latest"], 3);
  checks.usdcCode.bytecodeBytes = typeof usdcCode === "string" && usdcCode.startsWith("0x")
    ? (usdcCode.length - 2) / 2
    : null;
  checks.usdcCode.isContract = checks.usdcCode.bytecodeBytes > 0;

  const decimalsHex = await rpc("eth_call", [{ to: network.usdcErc20, data: DECIMALS_SELECTOR }, "latest"], 4);
  checks.usdcDecimals.observed = Number.parseInt(decimalsHex, 16);
  checks.usdcDecimals.match = checks.usdcDecimals.observed === network.usdcDecimals;

  const symbolHex = await rpc("eth_call", [{ to: network.usdcErc20, data: SYMBOL_SELECTOR }, "latest"], 5);
  checks.usdcSymbol.observed = decodeString(symbolHex);

  const emitterCode = await rpc("eth_getCode", [network.nativeEmitter, "latest"], 6);
  checks.nativeEmitterCode.bytecodeBytes = typeof emitterCode === "string" && emitterCode.startsWith("0x")
    ? (emitterCode.length - 2) / 2
    : null;
  checks.nativeEmitterCode.hasCode = checks.nativeEmitterCode.bytecodeBytes > 0;
} catch (error) {
  checks.error = String(error?.message ?? error);
}

const probe = {
  probe: "arc-readonly-probe",
  readOnly: true,
  signs: false,
  sendsTransactions: false,
  network: network.network,
  networkName: network.name,
  rpcUrl: network.rpcUrl,
  explorerUrl: network.explorerUrl,
  startedAt,
  finishedAt: new Date().toISOString(),
  ok: checks.chainId.match === true,
  checks,
};

const text = JSON.stringify(probe, null, 2) + "\n";
if (outPath) writeFileSync(outPath, text);
process.stdout.write(text);
process.exitCode = probe.ok ? 0 : 1;
