// Runs every synthetic demo scenario in demo mode and prints the responses as
// one JSON document. No transaction is read from a caller and no network is used.

import { runDemo, DEMO_SCENARIOS } from "../src/demo.js";

const results = [];
for (const scenario of DEMO_SCENARIOS) {
  results.push(await runDemo({ scenario }));
}

process.stdout.write(JSON.stringify({ generatedAt: new Date().toISOString(), demo: true, results }, null, 2) + "\n");
