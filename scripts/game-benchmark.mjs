// Within-cue ranking of the game score on the held-out USF free-association pairs.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createModel } from "../dist/similarity.mjs";

const local = path => new URL(path, import.meta.url);
const load = async name => JSON.parse(await readFile(local("../dist/data/" + name + ".json")));
const model = createModel(load, name => load("context/" + name));
const csv = await readFile(local("../benchmark/usf-nouns.csv"), "utf8");
const words = { train: new Set(), test: new Set() };
const rows = [];
let unsupported = 0;
for (const line of csv.trimEnd().split("\n").slice(1)) {
  const [set, cue, target, responses, participants] = line.split(",");
  words[set].add(cue).add(target);
  if (set !== "test") continue;
  const result = await model.compare(cue, target);
  if (result.status !== "ok") {
    unsupported++;
    continue;
  }
  assert.equal(result.linked, false);
  assert.ok(result.combined >= Math.min(99, result.score) && result.combined <= 99);
  rows.push({ cue, human: 100 * responses / participants, game: result.combined });
}
assert.equal(words.train.intersection(words.test).size, 0);
assert.equal(rows.length + unsupported, 2000);

// For each pair of targets under the same cue, does the game order them like the observed response rates?
let correct = 0, comparisons = 0;
for (const group of Map.groupBy(rows, row => row.cue).values()) {
  for (let i = 0; i < group.length; i++) {
    for (const b of group.slice(i + 1)) {
      const a = group[i];
      if (a.human === b.human) continue;
      correct += (Math.sign((a.human - b.human) * (a.game - b.game)) + 1) / 2;
      comparisons++;
    }
  }
}
console.log(JSON.stringify({ testPairs: rows.length, unsupported, comparisons, withinCueAccuracy: correct / comparisons }, null, 2));
