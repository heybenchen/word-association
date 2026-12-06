// Direct local-model ratings using the user's exact prompt.
import assert from "node:assert/strict";
import { appendFile, readFile } from "node:fs/promises";

const [output, port = "4182"] = process.argv.slice(2);
if (!output) throw Error("Usage: node scripts/local-llm-association.mjs <output.jsonl> [local port]");
const origin = "http://127.0.0.1:" + port;
const endpoint = origin + "/v1/chat/completions";
const readyDeadline = Date.now() + 300000;
while (true) {
  const response = await fetch(origin + "/health", { signal: AbortSignal.timeout(5000) });
  if (response.ok) break;
  if (response.status !== 503 || Date.now() >= readyDeadline) {
    throw Error("Local model did not become ready: HTTP " + response.status);
  }
  await new Promise(resolve => setTimeout(resolve, 3000));
}
const sample = (await readFile(new URL("../benchmark/assistant-association.csv", import.meta.url), "utf8"))
  .trimEnd().split("\n").slice(1).map(line => line.split(",").slice(0, 2));
const controls = [
  ["cat", "cat"], ["rain", "rain"], ["teacher", "teacher"], ["lion", "lion"],
  ["teacher", "instructor"], ["sofa", "couch"], ["car", "automobile"],
  ["cat", "lion"], ["dog", "cat"], ["rain", "umbrella"], ["umbrella", "rain"],
  ["carpenter", "saw"], ["artist", "brush"], ["elephant", "trunk"],
  ["violin", "volcano"], ["cheese", "galaxy"], ["lawyer", "contract"],
  ["day", "night"], ["book", "library"], ["horse", "mare"],
];
const key = (first, second) => first + "," + second;
const pairs = new Map([...controls, ...sample].map(pair => [key(...pair), pair]));
const existing = new Set();
try {
  for (const line of (await readFile(output, "utf8")).trim().split("\n").filter(Boolean)) {
    const row = JSON.parse(line);
    assert.ok(pairs.has(key(row.first, row.second)));
    assert.equal(row.system, "Reply with only a number from 0 to 100.");
    assert.ok(Number.isFinite(row.score) && row.score >= 0 && row.score <= 100);
    assert.ok(!existing.has(key(row.first, row.second)));
    existing.add(key(row.first, row.second));
  }
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const queue = [...pairs.entries()].filter(([id]) => !existing.has(id)).map(([, pair]) => pair).values();
let completed = existing.size;
let writeQueue = Promise.resolve();
async function predict(first, second) {
  const prompt = `on a scale of 0-100 how associated are the words ${first} and ${second}`;
  const started = performance.now();
  const response = await fetch(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(300000),
    body: JSON.stringify({
      messages: [{ role: "system", content: "Reply with only a number from 0 to 100." },
        { role: "user", content: prompt }],
      temperature: 0, seed: 0, max_tokens: 16,
      chat_template_kwargs: { enable_thinking: false },
      cache_prompt: true,
    }),
  });
  if (!response.ok) throw Error("Local model returned HTTP " + response.status);
  const result = await response.json();
  const content = result.choices[0].message.content;
  assert.match(content.trim(), /^(100|[1-9][0-9]?|0)(\.\d+)?$/);
  assert.ok(Number(content) >= 0 && Number(content) <= 100);
  return { first, second, prompt, system: "Reply with only a number from 0 to 100.", score: Number(content), content,
    latencyMs: Math.round(performance.now() - started),
    completionTokens: result.usage.completion_tokens };
}
const outcomes = await Promise.allSettled(Array.from({ length: 16 }, async () => {
  for (const [first, second] of queue) {
    let result;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        result = await predict(first, second);
        break;
      } catch (error) {
        if (attempt === 2) throw error;
        await new Promise(resolve => setTimeout(resolve, 3000 * (attempt + 1)));
      }
    }
    writeQueue = writeQueue.then(() => appendFile(output, JSON.stringify(result) + "\n"));
    await writeQueue;
    completed++;
    if (completed % 100 === 0) console.log(`${completed}/${pairs.size} local-model ratings saved`);
  }
}));
for (const outcome of outcomes) {
  if (outcome.status === "rejected") throw outcome.reason;
}
assert.equal(completed, pairs.size);
console.log("Completed", completed, "direct local-model ratings.");
