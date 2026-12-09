// Game scores (Jev, both word orders) against the assistant association reference.
// The reference ratings were authored before the game was scored on this curated sample.
import assert from "node:assert/strict";
import { gameScore } from "../api/_jev.mjs";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const reference = await read("../benchmark/assistant-association.csv");
const metadata = JSON.parse(await read("../benchmark/assistant-association.json"));
assert.equal(createHash("sha256").update(reference).digest("hex"), metadata.sha256);
const scores = new Map((await read("../benchmark/jev-game-assistant.jsonl")).trimEnd().split("\n")
  .map(line => JSON.parse(line))
  .map(row => [row.first + "," + row.second, gameScore(row.first, row.second, row.forward, row.reverse)]));
const sample = reference.trimEnd().split("\n").slice(1).map(line => {
  const [first, second, rating] = line.split(",");
  return { words: [first, second], reference: Number(rating), game: scores.get(first + "," + second) };
});
assert.equal(sample.length, 1000);
assert.ok(sample.every(row => Number.isFinite(row.game) && row.game < 99.95), "every distinct pair needs a game score below 100");

// The split predates Jev: 30 whole cue groups are reserved, and reversed copies of reserved pairs are excluded.
const canonical = words => words.toSorted().join("\0");
const hash = word => createHash("sha256").update("association-v1/" + word).digest("hex");
const cues = [...new Set(sample.map(row => row.words[0]))].sort((a, b) => hash(a).localeCompare(hash(b)));
const testCues = new Set(["cat", "dog", "rain", "teacher"]);
for (const cue of cues) {
  if (testCues.size === 30) break;
  testCues.add(cue);
}
const testKeys = new Set(sample.filter(row => testCues.has(row.words[0])).map(row => canonical(row.words)));
for (const row of sample) {
  row.split = testCues.has(row.words[0]) ? "test" : testKeys.has(canonical(row.words)) ? "excluded" : "train";
}
const test = sample.filter(row => row.split === "test");
assert.equal(test.length, 300);

const metrics = group => ({
  pairs: group.length,
  mae: group.reduce((sum, row) => sum + Math.abs(row.game - row.reference), 0) / group.length,
  within20: group.filter(row => Math.abs(row.game - row.reference) <= 20).length / group.length,
});
const summary = { prompt: metadata.prompt, source: metadata.source, scorer: "Jev, mean of both word orders, rounded to 0.5, capped at 99",
  all: metrics(sample), heldOut: metrics(test) };
if (!process.argv.includes("--site")) console.log(JSON.stringify(summary, null, 2));

if (process.argv.includes("--write")) {
  await writeFile(new URL("../benchmark/assistant-association-results.csv", import.meta.url),
    "first,second,reference,split,game\n" + sample.map(row =>
      [...row.words, row.reference, row.split, row.game.toFixed(3)].join(",")).join("\n") + "\n");
  await writeFile(new URL("../benchmark/assistant-association-report.json", import.meta.url), JSON.stringify(summary, null, 2) + "\n");
}

// Website comparison: game scores beside the reference ratings.
if (process.argv.includes("--site")) {
  const bands = ["0–20", "20–40", "40–60", "60–80", "80–100"];
  const groups = bands.map((band, index) => ({
    band,
    pairs: sample.filter(row => Math.min(4, Math.floor(row.reference / 20)) === index)
      .sort((a, b) => a.words[0].localeCompare(b.words[0]) || a.words[1].localeCompare(b.words[1]))
      .map(row => ({ words: row.words, score: row.game, reference: row.reference })),
  }));
  const sorted = sample.map(row => row.game).sort((a, b) => a - b);
  const set = {
    name: "Game vs reference · 1,000 pairs",
    description: "Recorded game scores and reference ratings for 1,000 noun pairs.",
    columnLabels: ["Game", "Reference"],
    rangeLabel: "Reference rating range",
    note: "The reference ratings are one assistant’s answers to “on a scale of 0-100 how associated are the words X and Y”. They often give everyday associations 95–99, while the game keeps 100 for identical nouns. Recorded scores can differ slightly from a live comparison.",
    metricDisplays: [
      { label: "Mean gap from reference", value: summary.all.mae.toFixed(1) + " pts" },
      { label: "Median game score", value: ((sorted[499] + sorted[500]) / 2).toFixed(1) },
    ],
    groups,
  };
  await mkdir(new URL("../dist/data/", import.meta.url), { recursive: true });
  await writeFile(new URL("../dist/data/association-results.json", import.meta.url), JSON.stringify({ sets: [set] }) + "\n");
  console.log("Prepared 1,000 recorded game scores for the website comparison.");
}
