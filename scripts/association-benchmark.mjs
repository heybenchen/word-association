// The reference ratings were authored before scoring this curated sample.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createModel } from "../dist/similarity.mjs";
import { connectionFeatures, connectionScore } from "../dist/game.mjs";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const reference = await read("../benchmark/assistant-association.csv");
const metadata = JSON.parse(await read("../benchmark/assistant-association.json"));
assert.equal(createHash("sha256").update(reference).digest("hex"), metadata.sha256);
const sample = reference.trimEnd().split("\n").slice(1).map(line => {
  const [first, second, rating] = line.split(",");
  return { words: [first, second], reference: Number(rating) };
});
assert.equal(sample.length, 1000);
const canonical = words => words.toSorted().join("\0");
const hash = word => createHash("sha256").update("association-v1/" + word).digest("hex");
const cues = [...new Set(sample.map(row => row.words[0]))].sort((a,b) => hash(a).localeCompare(hash(b)));
const testCues = new Set(["cat", "dog", "rain", "teacher"]);
for (const cue of cues) {
  if (testCues.size === 30) break;
  testCues.add(cue);
}
const testKeys = new Set(sample.filter(row => testCues.has(row.words[0])).map(row => canonical(row.words)));
const load = async name => JSON.parse(await read("../dist/data/" + name + ".json"));
const model = createModel(load, name => load("context/" + name));
const rows = [];
for (const row of sample) {
  const result = await model.compare(...row.words);
  assert.equal(result.status, "ok", row.words.join("/"));
  assert.ok(result.combined < 99.95, "Distinct nouns must not display 100: " + row.words.join("/"));
  // The other game candidates (meaning, context blend, clue minimum) bound the fitted association from below.
  const { breakdown } = result;
  const floor = Math.max(breakdown.meaning, breakdown.contextBlend, breakdown.clueMinimum ?? 0);
  const split = testCues.has(row.words[0]) ? "test"
    : testKeys.has(canonical(row.words)) ? "excluded" : "train";
  rows.push({ ...row, split, floor, current: result.combined,
    features: connectionFeatures(result.score, result.context, result.signals.glove * 100, result.signals) });
}
const train = rows.filter(row => row.split === "train");
const test = rows.filter(row => row.split === "test");
assert.equal(test.length, 300);
assert.equal(new Set(train.map(row => canonical(row.words))).intersection(testKeys).size, 0);

if (process.argv.includes("--fit")) {
  const weights = [-4, 0, 8, 0, 0, 0];
  const initial = [...weights];
  function loss() {
    const error = train.reduce((sum, row) => {
      const estimate = Math.max(row.floor, connectionScore(row.features, weights));
      return sum + (estimate - row.reference) ** 2;
    }, 0) / train.length;
    return error + weights.reduce((sum, value, i) => sum + .1 * (value - initial[i]) ** 2, 0);
  }
  let best = loss();
  for (const step of [1, .25, .05, .01, .002]) {
    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < weights.length; i++) {
        const start = weights[i];
        let chosen = start;
        for (const direction of [-1, 1]) {
          weights[i] = start + direction * step;
          const candidate = loss();
          if (candidate < best - 1e-7) {
            best = candidate;
            chosen = weights[i];
            improved = true;
          }
        }
        weights[i] = chosen;
      }
    }
  }
  await writeFile(new URL("../dist/connection-weights.mjs", import.meta.url),
    "export default " + JSON.stringify(weights.map(value => +value.toFixed(3))) + ";\n");
  console.log("Fitted connection weights using", train.length, "pairs.");
} else {
  function metrics(group, key) {
    return {
      pairs: group.length,
      mae: group.reduce((sum, row) => sum + Math.abs(row[key] - row.reference), 0) / group.length,
      within20: group.filter(row => Math.abs(row[key] - row.reference) <= 20).length / group.length,
    };
  }
  const summary = {
    prompt: metadata.prompt, source: metadata.source,
    training: train.length, test: test.length, excludedFromTraining: rows.filter(row => row.split === "excluded").length,
    all: metrics(rows, "current"),
    heldOut: metrics(test, "current"),
  };
  console.log(JSON.stringify(summary, null, 2));
  if (process.argv.includes("--write")) {
    await writeFile(new URL("../benchmark/assistant-association-results.csv", import.meta.url),
      "first,second,reference,split,game\n" + rows.map(row =>
        [...row.words, row.reference, row.split, row.current.toFixed(3)].join(",")).join("\n") + "\n");
    await writeFile(new URL("../benchmark/assistant-association-report.json", import.meta.url),
      JSON.stringify(summary, null, 2) + "\n");
  }
}

// Website comparison: current game scores beside Jev's saved answers to the reference question.
if (process.argv.includes("--site")) {
  const [header, ...lines] = (await read("../benchmark/jev-association-results.csv")).trimEnd().split("\n");
  const column = name => header.split(",").indexOf(name);
  const jev = new Map(lines.map(line => line.split(",")).map(cells =>
    [cells[column("first")] + "," + cells[column("second")], Number(cells[column("jev")])]));
  const paired = rows.map(row => ({ words: row.words, score: row.current, reference: jev.get(row.words.join(",")) }));
  assert.ok(paired.every(row => Number.isFinite(row.reference)));
  const bands = ["0–20", "20–40", "40–60", "60–80", "80–100"];
  const groups = bands.map((band, index) => ({
    band,
    pairs: paired.filter(row => Math.min(4, Math.floor(row.reference / 20)) === index)
      .sort((a, b) => a.words[0].localeCompare(b.words[0]) || a.words[1].localeCompare(b.words[1])),
  }));
  const gap = paired.reduce((sum, row) => sum + Math.abs(row.score - row.reference), 0) / paired.length;
  const sorted = paired.map(row => row.score).sort((a, b) => a - b);
  const median = (sorted[499] + sorted[500]) / 2;
  const set = {
    name: "Game vs Jev · 1,000 pairs",
    description: "Current game scores and recorded Jev ratings for 1,000 noun pairs.",
    columnLabels: ["Game", "Jev"],
    rangeLabel: "Jev rating range",
    note: "Jev answered “On a scale of 0-100 how associated are the words X and Y?” with no examples or calibration. These are model judgments. Only identical normalized nouns earn 100 in the game.",
    metricDisplays: [
      { label: "Mean gap from Jev", value: gap.toFixed(1) + " pts" },
      { label: "Median game score", value: median.toFixed(1) },
    ],
    groups,
  };
  await writeFile(new URL("../dist/data/association-results.json", import.meta.url), JSON.stringify({ sets: [set] }) + "\n");
  console.log("Prepared 1,000 current game scores for the website comparison.");
}
