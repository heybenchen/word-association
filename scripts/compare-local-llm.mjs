import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createModel } from "../dist/similarity.mjs";
import { connectionFeatures, connectionScore } from "../dist/game.mjs";

const [input] = process.argv.slice(2);
if (!input) throw Error("Usage: node scripts/compare-local-llm.mjs <predictions.jsonl> [--write]");
const read = path => readFile(new URL(path, import.meta.url), "utf8");
const predictions = new Map();
for (const line of (await readFile(input, "utf8")).trim().split("\n")) {
  const row = JSON.parse(line);
  const id = row.first + "," + row.second;
  assert.ok(!predictions.has(id), id);
  assert.equal(row.system, "Reply with only a number from 0 to 100.");
  assert.equal(row.prompt, `on a scale of 0-100 how associated are the words ${row.first} and ${row.second}`);
  assert.ok(Number.isFinite(row.score) && row.score >= 0 && row.score <= 100);
  predictions.set(id, row);
}
const splits = new Map((await read("../benchmark/assistant-association-results.csv"))
  .trim().split("\n").slice(1).map(line => {
    const [first, second, , split] = line.split(",");
    return [first + "," + second, split];
  }));
const load = async name => JSON.parse(await read("../dist/data/" + name + ".json"));
const model = createModel(load, name => load("context/" + name));
const rows = [];
for (const line of (await read("../benchmark/assistant-association.csv")).trim().split("\n").slice(1)) {
  const [first, second, reference] = line.split(",");
  const prediction = predictions.get(first + "," + second);
  assert.ok(prediction, first + "," + second);
  const result = await model.compare(first, second);
  assert.equal(result.status, "ok");
  const rawAssociation = connectionScore(connectionFeatures(result.score, result.context,
    result.signals.glove * 100, result.signals));
  const previous = Math.max(result.score, .75 * (result.context ?? 0) + .25 * result.score,
    rawAssociation, result.linked ? 75 : 0);
  rows.push({ first, second, reference: +reference, split: splits.get(first + "," + second),
    previous, corrected: result.combined, llm: prediction.score });
}
assert.equal(rows.length, 1000);
const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
function metrics(group, key) {
  const scores = group.map(row => row[key]).sort((a,b) => a - b);
  return {
    pairs: group.length,
    mean: average(scores),
    median: (scores[Math.floor((scores.length - 1) / 2)] + scores[Math.ceil((scores.length - 1) / 2)]) / 2,
    distinctPairsDisplaying100: scores.filter(score => score >= 99.95).length,
    pairsAtLeast95: scores.filter(score => score >= 95).length,
    maeAgainstEarlierAssistantReference: average(group.map(row => Math.abs(row[key] - row.reference))),
  };
}
const controls = [];
for (const prediction of predictions.values()) {
  if (splits.has(prediction.first + "," + prediction.second)) continue;
  const result = await model.compare(prediction.first, prediction.second);
  controls.push({ first: prediction.first, second: prediction.second,
    corrected: result.status === "ok" ? result.combined : null, llm: prediction.score });
}
const test = rows.filter(row => row.split === "test");
const reversedPairs = [];
for (const row of predictions.values()) {
  const reverse = predictions.get(row.second + "," + row.first);
  if (reverse && row.first < row.second) {
    reversedPairs.push({ first: row.first, second: row.second,
      forward: row.score, reverse: reverse.score, difference: Math.abs(row.score - reverse.score) });
  }
}
const latencies = [...predictions.values()].map(row => row.latencyMs).sort((a,b) => a - b);
const summary = {
  prompt: "on a scale of 0-100 how associated are the words X and Y",
  all: Object.fromEntries(["previous", "corrected", "llm"].map(key => [key, metrics(rows, key)])),
  reserved300: Object.fromEntries(["previous", "corrected", "llm"].map(key => [key, metrics(test, key)])),
  controls,
  reverseOrderConsistency: {
    observedPairs: reversedPairs.length,
    meanAbsoluteDifference: reversedPairs.length ? average(reversedPairs.map(row => row.difference)) : null,
    largestDifferences: reversedPairs.sort((a,b) => b.difference - a.difference).slice(0, 5),
  },
  medianBatchedRequestLatencyMs: latencies[Math.floor(latencies.length / 2)],
  limitations: [
    "The earlier assistant reference gives many everyday associations 95–99, conflicting with the requested identity endpoint.",
    "The game association signal was trained on 681 reference pairs. The local LLM receives no examples or ratings.",
    "The sample and reserved sets have been examined during development.",
    "The exact prompt does not tell the local LLM that 100 is reserved for essentially identical words.",
  ],
};
if (!process.argv.includes("--site")) console.log(JSON.stringify(summary, null, 2));
if (process.argv.includes("--write")) {
  await writeFile(new URL("../benchmark/local-llm-association-results.csv", import.meta.url),
    "first,second,reference,split,previous,corrected,llm\n" + rows.map(row =>
      [row.first, row.second, row.reference, row.split, row.previous.toFixed(3),
        row.corrected.toFixed(3), row.llm].join(",")).join("\n") + "\n");
  await writeFile(new URL("../benchmark/local-llm-association-report.json", import.meta.url),
    JSON.stringify(summary, null, 2) + "\n");
}

if (process.argv.includes("--site")) {
  const bands = ["0–20", "20–40", "40–60", "60–80", "80–100"];
  const groups = bands.map((band, index) => ({
    band,
    pairs: rows.filter(row => Math.min(4, Math.floor(row.llm / 20)) === index)
      .sort((a, b) => a.first.localeCompare(b.first) || a.second.localeCompare(b.second))
      .map(row => ({ words: [row.first, row.second], score: row.corrected,
        reference: row.llm, oldScore: row.previous })),
  }));
  const gap = key => average(rows.map(row => Math.abs(row[key] - row.llm))).toFixed(1);
  const set = {
    name: "Game vs Qwen · 1,000 pairs",
    description: "Current game scores and recorded Qwen3-8B ratings for 1,000 noun pairs. Earlier game shows the scores before the endpoint correction.",
    columnLabels: ["Game", "Qwen3-8B", "Earlier game"],
    rangeLabel: "Qwen rating range",
    note: "Qwen3-8B answered “on a scale of 0-100 how associated are the words X and Y”, with a number-only output instruction. These are model judgments. Only identical normalized nouns earn 100 in the game.",
    metricDisplays: [
      { label: "Mean gap from Qwen", value: gap("corrected") + " pts", previous: "Earlier game " + gap("previous") + " pts" },
      { label: "Median game score", value: summary.all.corrected.median.toFixed(1), previous: "Earlier game " + summary.all.previous.median.toFixed(1) },
    ],
    groups,
  };
  await writeFile(new URL("../dist/data/association-results.json", import.meta.url),
    JSON.stringify({ sets: [set] }) + "\n");
  console.log("Prepared 1,000 current game scores for the website comparison.");
}
