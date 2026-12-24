// Read-only JSON-RPC reader for Arc. It only calls eth_chainId,
// eth_getTransactionReceipt and eth_getBlockByNumber. It never signs, never sends
// a transaction and never asks for an account.

import { toBlockNumber } from "./arc.js";

function namedError(name, message) {
  return Object.assign(new Error(message ?? name), { name });
}

function normalizeReceipt(raw) {
  const status = raw.status === "0x1" ? "success" : raw.status === "0x0" ? "reverted" : raw.status;
  return {
    status,
    transactionHash: raw.transactionHash,
    blockNumber: toBlockNumber(raw.blockNumber),
    blockHash: raw.blockHash ?? null,
    logs: raw.logs,
  };
}

export function createJsonRpcReader(network, { fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  if (typeof fetchImpl !== "function") throw new Error("fetch is required");

  async function call(method, params) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(network.rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: controller.signal,
      });
      if (!response.ok) throw namedError("HttpRequestError", "HTTP " + response.status);
      const payload = await response.json();
      if (payload.error) {
        // -32014: the load-balanced endpoint has not imported that block yet.
        // The docs say to back off briefly and retry the same request.
        throw Object.assign(namedError("RpcError", payload.error.message ?? "rpc error"), {
          code: payload.error.code,
        });
      }
      return payload.result;
    } catch (error) {
      if (error?.name === "AbortError" || error?.name === "TimeoutError") {
        throw namedError("TimeoutError", "rpc request timed out");
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    network: network.network,
    async getChainId() {
      const result = await call("eth_chainId", []);
      if (typeof result !== "string" || !/^0x[\da-f]+$/i.test(result)) throw namedError("RpcError");
      const chainId = Number.parseInt(result, 16);
      return Number.isSafeInteger(chainId) ? chainId : null;
    },
    async getTransactionReceipt({ hash }) {
      const result = await call("eth_getTransactionReceipt", [hash]);
      if (result === null || result === undefined) return null;
      if (typeof result !== "object" || Array.isArray(result)) return result;
      return normalizeReceipt(result);
    },
    async getBlockByNumber(blockNumber) {
      const result = await call("eth_getBlockByNumber", ["0x" + blockNumber.toString(16), false]);
      if (!result) return null;
      return { number: toBlockNumber(result.number), hash: result.hash };
    },
  };
}
