// Run against a local llama.cpp server loaded with DeepSeek-R1-Distill-Qwen-1.5B.
import assert from "node:assert/strict";
import { open, readFile } from "node:fs/promises";

const [output, port = "4181"] = process.argv.slice(2);
if (!output) throw Error("Usage: node scripts/deepseek-benchmark.mjs <output.jsonl> [local port]");
const endpoint = new URL("http://127.0.0.1:" + port + "/completion");
const sample = await readFile(new URL("../benchmark/usf-nouns.csv", import.meta.url), "utf8");
const pairs = sample.trimEnd().split("\n").slice(1).map(line => line.split(","))
  .filter(([split]) => split === "test");
const midpoints = { A: 1, B: 3.5, C: 7.5, D: 17.5, E: 37.5, F: 75 };
const prefix = "Estimate what percentage of people would give the target as their first free association to the cue. A: 0–2%; B: 2–5%; C: 5–10%; D: 10–25%; E: 25–50%; F: 50–100%. Answer with the letter only. ";
const results = await open(output, "ax");
let complete = 0;

async function score(cue, target) {
  const request = {
    prompt: prefix + `Cue: ${cue}. Target: ${target}. Answer: `,
    n_predict: 1, grammar: "root ::= [ABCDEF]", n_probs: 6, post_sampling_probs: true,
    temperature: 1, top_k: 0, top_p: 1, min_p: 0, seed: 0,
  };
  const response = await fetch(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request), signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) throw Error(`llama.cpp returned HTTP ${response.status} for ${cue} → ${target}`);
  const result = await response.json();
  const probabilities = result.completion_probabilities[0].top_probs;
  assert.deepEqual(probabilities.map(item => item.token).sort(), Object.keys(midpoints));
  assert.ok(Math.abs(probabilities.reduce((sum, item) => sum + item.prob, 0) - 1) < 1e-5);
  return probabilities.reduce((sum, item) => sum + item.prob * midpoints[item.token], 0);
}

try {
  const queue = pairs.values();
  const workers = Array.from({ length: 8 }, async () => {
    for (const [, cue, target] of queue) {
      // Workers share one iterator. Each next() assigns a unique pair.
      const estimate = await score(cue, target);
      await results.appendFile(JSON.stringify({ cue, target, estimate }) + "\n");
      if (++complete % 200 === 0) console.log(`${complete}/${pairs.length} pairs scored`);
    }
  });
  const outcomes = await Promise.allSettled(workers);
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") throw outcome.reason;
  }
  assert.equal(complete, pairs.length);
  console.log(`Scored all ${complete} held-out pairs.`);
} finally {
  await results.close();
}
