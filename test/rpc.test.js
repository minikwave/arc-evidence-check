import { test } from "node:test";
import assert from "node:assert/strict";
import { createJsonRpcReader } from "../src/rpc.js";
import { ARC_TESTNET } from "../src/arc.js";

function fakeFetch(reply) {
  const calls = [];
  async function fetchImpl(url, init) {
    const body = JSON.parse(init.body);
    calls.push({ url, method: init.method, body });
    const out = typeof reply === "function" ? reply(body) : reply;
    if (out instanceof Error) throw out;
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
  }
  return { fetchImpl, calls };
}

test("reader posts JSON-RPC to the network rpcUrl and returns the chain ID", async () => {
  const { fetchImpl, calls } = fakeFetch({ jsonrpc: "2.0", id: 1, result: "0x4cef52" });
  const reader = createJsonRpcReader(ARC_TESTNET, { fetchImpl });
  assert.equal(await reader.getChainId(), 5042002);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://rpc.testnet.arc.io");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].body.method, "eth_chainId");
  assert.equal(reader.network, "eip155:5042002");
});

test("reader normalizes a raw receipt and keeps null for not found", async () => {
  const raw = {
    status: "0x1",
    transactionHash: "0x" + "a".repeat(64),
    blockNumber: "0x4b47eaa",
    blockHash: "0x" + "b".repeat(64),
    logs: [],
  };
  const { fetchImpl, calls } = fakeFetch({ jsonrpc: "2.0", id: 1, result: raw });
  const reader = createJsonRpcReader(ARC_TESTNET, { fetchImpl });
  const receipt = await reader.getTransactionReceipt({ hash: raw.transactionHash });
  assert.deepEqual(receipt, {
    status: "success",
    transactionHash: raw.transactionHash,
    blockNumber: 78937770,
    blockHash: raw.blockHash,
    logs: [],
  });
  assert.deepEqual(calls[0].body.params, [raw.transactionHash]);

  const empty = fakeFetch({ jsonrpc: "2.0", id: 1, result: null });
  const reader2 = createJsonRpcReader(ARC_TESTNET, { fetchImpl: empty.fetchImpl });
  assert.equal(await reader2.getTransactionReceipt({ hash: raw.transactionHash }), null);

  const reverted = fakeFetch({ jsonrpc: "2.0", id: 1, result: { ...raw, status: "0x0" } });
  const reader3 = createJsonRpcReader(ARC_TESTNET, { fetchImpl: reverted.fetchImpl });
  assert.equal((await reader3.getTransactionReceipt({ hash: raw.transactionHash })).status, "reverted");
});

test("reader asks for the canonical block by hex number without transactions", async () => {
  const { fetchImpl, calls } = fakeFetch({
    jsonrpc: "2.0", id: 1, result: { number: "0x4b47eaa", hash: "0x" + "b".repeat(64) },
  });
  const reader = createJsonRpcReader(ARC_TESTNET, { fetchImpl });
  const block = await reader.getBlockByNumber(78937770);
  assert.deepEqual(block, { number: 78937770, hash: "0x" + "b".repeat(64) });
  assert.deepEqual(calls[0].body.params, ["0x4b47eaa", false]);
  assert.equal(calls[0].body.method, "eth_getBlockByNumber");
});

test("reader only calls read methods", async () => {
  const { fetchImpl, calls } = fakeFetch({ jsonrpc: "2.0", id: 1, result: "0x1" });
  const reader = createJsonRpcReader(ARC_TESTNET, { fetchImpl });
  await reader.getChainId();
  const allowed = new Set(["eth_chainId", "eth_getTransactionReceipt", "eth_getBlockByNumber"]);
  assert.ok(calls.every((c) => allowed.has(c.body.method)));
});

test("HTTP failure becomes HttpRequestError", async () => {
  const fetchImpl = async () => new Response("nope", { status: 502 });
  const reader = createJsonRpcReader(ARC_TESTNET, { fetchImpl });
  await assert.rejects(reader.getChainId(), (error) => error.name === "HttpRequestError");
});

test("JSON-RPC error becomes RpcError and keeps the code", async () => {
  const { fetchImpl } = fakeFetch({ jsonrpc: "2.0", id: 1, error: { code: -32014, message: "requested data not available" } });
  const reader = createJsonRpcReader(ARC_TESTNET, { fetchImpl });
  await assert.rejects(reader.getBlockByNumber(1), (error) => error.name === "RpcError" && error.code === -32014);
});

test("aborted request becomes TimeoutError", async () => {
  const fetchImpl = async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); };
  const reader = createJsonRpcReader(ARC_TESTNET, { fetchImpl, timeoutMs: 50 });
  await assert.rejects(reader.getChainId(), (error) => error.name === "TimeoutError");
});

test("a non-hex chain ID result is refused as RpcError", async () => {
  const { fetchImpl } = fakeFetch({ jsonrpc: "2.0", id: 1, result: "arc" });
  const reader = createJsonRpcReader(ARC_TESTNET, { fetchImpl });
  await assert.rejects(reader.getChainId(), (error) => error.name === "RpcError");
});
