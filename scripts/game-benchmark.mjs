import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createModel } from "../dist/similarity.mjs";
import { gameScore } from "./legacy-game.mjs";

const local = path => new URL(path, import.meta.url);
const load = async name => JSON.parse(await readFile(local("../dist/data/" + name + ".json")));
const model = createModel(load, name => load("context/" + name));
const csv = await readFile(local("../benchmark/usf-nouns.csv"), "utf8");
const sets = { train: [], test: [] };
const words = { train: new Set(), test: new Set() };
const unsupported = { train: 0, test: 0 };
const testPairs = new Set();
for (const line of csv.trimEnd().split("\n").slice(1)) {
  const [set, cue, target, responses, participants] = line.split(",");
  words[set].add(cue).add(target);
  if (set === "test") testPairs.add(cue + "," + target);
  const result = await model.compare(cue, target);
  if (result.status !== "ok") {
    unsupported[set]++;
    continue;
  }
  const previous = gameScore([cue, target], result.score, result.context);
  assert.equal(previous.linked, false);
  assert.ok(result.combined >= result.score && result.combined <= 100);
  assert.equal(result.combined, previous.combined);
  sets[set].push({ cue, target, responses: +responses, participants: +participants,
    human: 100 * responses / participants, previous: previous.combined, current: result.combined, responseFrequency: result.responseFrequency,
    features: result.gameFeatures });
}
assert.equal(words.train.intersection(words.test).size, 0);
assert.equal(sets.train.length + unsupported.train, 8000);
assert.equal(sets.test.length + unsupported.test, 2000);

function fit(training) {
  // Minimize binomial negative log likelihood on training observations only.
  const weights = [-3, 0, 0, 0, 0];
  function loss() {
    let total = 0;
    for (const row of training) {
      const z = row.features.reduce((sum, value, i) => sum + value * weights[i], 0);
      total += row.participants * Math.log1p(Math.exp(z)) - row.responses * z;
    }
    return total;
  }
  let best = loss();
  for (const step of [1, 0.25, 0.05, 0.01, 0.002]) {
    let improved;
    do {
      improved = false;
      for (let i = 0; i < weights.length; i++) {
        const initial = weights[i];
        let chosen = initial;
        for (const direction of [-1, 1]) {
          weights[i] = initial + direction * step;
          const candidate = loss();
          if (candidate < best - 1e-6) {
            chosen = weights[i];
            best = candidate;
            improved = true;
          }
        }
        weights[i] = chosen;
      }
    } while (improved);
  }
  return weights.map(value => +value.toFixed(3));
}

if (process.argv.includes("--fit")) {
  const weights = fit(sets.train);
  await writeFile(local("../dist/game-weights.mjs"), "export default " + JSON.stringify(weights) + ";\n");
  console.log("Saved coefficients fitted on", sets.train.length, "training pairs.");
} else {
  const rows = sets.test;
  const deepseekFlag = process.argv.indexOf("--deepseek");
  if (deepseekFlag !== -1) {
    const predictions = new Map();
    const jsonl = await readFile(process.argv[deepseekFlag + 1], "utf8");
    for (const line of jsonl.trimEnd().split("\n")) {
      const { cue, target, estimate } = JSON.parse(line);
      const key = cue + "," + target;
      assert.ok(testPairs.has(key) && !predictions.has(key), key);
      assert.ok(Number.isFinite(estimate) && estimate >= 0 && estimate <= 100, key);
      predictions.set(key, estimate);
    }
    assert.equal(predictions.size, testPairs.size);
    for (const row of rows) row.deepseek = predictions.get(row.cue + "," + row.target);
  }
  const byCue = Map.groupBy(rows, row => row.cue);
  function metrics(key) {
    let correct = 0, comparisons = 0;
    for (const group of byCue.values()) {
      for (let i = 0; i < group.length; i++) {
        for (const b of group.slice(i + 1)) {
          const a = group[i];
          if (a.human === b.human) continue;
          const order = Math.sign((a.human - b.human) * (a[key] - b[key]));
          correct += (order + 1) / 2;
          comparisons++;
        }
      }
    }
    return { mae: rows.reduce((sum,r) => sum + Math.abs(r[key] - r.human), 0) / rows.length,
      withinCueAccuracy: correct / comparisons, comparisons };
  }
  const previous = metrics("previous"), game = metrics("current"), frequencyModel = metrics("responseFrequency");
  const summary = { uniqueNouns: words.train.size + words.test.size, trainingPairs: sets.train.length,
    testPairs: rows.length, unsupported, previous, game, frequencyModel,
    ...(deepseekFlag !== -1 && { deepseek: metrics("deepseek") }) };
  console.log(JSON.stringify(summary, null, 2));
  assert.ok(frequencyModel.mae < previous.mae && frequencyModel.withinCueAccuracy > previous.withinCueAccuracy);
}
