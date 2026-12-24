// Local HTTP service. Same shape as x402-evidence-check:
//   GET  /          lookup page (or the demo page in --demo mode)
//   GET  /health    process readiness, mode, network
//   POST /check     JSON request -> JSON result
// Run without flags: lookup mode with the default read-only Arc RPC reader.
// Run with --demo:  synthetic-only mode. Accepts {"scenario": "..."} only.

import http from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkArcSettlement } from "./src/index.js";
import { runDemo } from "./src/demo.js";
import { NETWORKS, DEFAULT_NETWORK } from "./src/arc.js";

const html = readFileSync(new URL("./public/index.html", import.meta.url));
const demoHtml = readFileSync(new URL("./public/demo.html", import.meta.url));
const sha = process.env.RAILWAY_GIT_COMMIT_SHA || "";

const STATUS_CODES = Object.freeze({
  invalid_request: 400,
  unsupported_network: 400,
  lookup_failed: 503,
  timeout: 503,
  invalid_receipt: 503,
  empty_response: 503,
});

export function httpStatusFor(reason) {
  return STATUS_CODES[reason] ?? 200;
}

export function createServer(reader, { demo = false } = {}) {
  return http.createServer(async (req, res) => {
    const json = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(data));
    };

    if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(demo ? demoHtml : html);
    }
    if (req.method === "GET" && req.url === "/health") {
      return json(200, {
        status: "ok",
        mode: demo ? "demo" : "lookup",
        demo,
        network: DEFAULT_NETWORK,
        networks: Object.keys(NETWORKS),
        readOnly: true,
        commit: /^[a-f0-9]{40}$/i.test(sha) ? sha : null,
      });
    }
    if (req.method !== "POST" || req.url !== "/check") return json(404, { reason: "not_found" });

    const invalid = { verified: false, status: "REFUSED", reason: "invalid_request" };
    const chunks = [];
    let size = 0;
    let input;
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > (demo ? 128 : 16384)) return json(413, invalid);
        chunks.push(chunk);
      }
      input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return json(400, invalid);
    }

    try {
      const result = demo ? await runDemo(input) : await checkArcSettlement(input, reader);
      return json(httpStatusFor(result.reason), result);
    } catch {
      return json(503, { verified: false, status: "UNKNOWN", reason: "lookup_failed" });
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const demo = process.argv.includes("--demo");
  createServer(undefined, { demo }).listen(port, () => {
    console.log(`arc-evidence-check listening on ${port} (${demo ? "demo" : "lookup"} mode)`);
  });
}
