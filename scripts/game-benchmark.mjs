// Within-cue ranking of the game score (Jev, both word orders) on the held-out USF free-association pairs.
import assert from "node:assert/strict";
import { gameScore } from "../api/_jev.mjs";
import { readFile } from "node:fs/promises";

const local = path => new URL(path, import.meta.url);
const scores = new Map((await readFile(local("../benchmark/jev-game-usf.jsonl"), "utf8")).trimEnd().split("\n")
  .map(line => JSON.parse(line))
  .map(row => [row.first + "," + row.second, gameScore(row.first, row.second, row.forward, row.reverse)]));
const csv = await readFile(local("../benchmark/usf-nouns.csv"), "utf8");
const words = { train: new Set(), test: new Set() };
const rows = [];
for (const line of csv.trimEnd().split("\n").slice(1)) {
  const [set, cue, target, responses, participants] = line.split(",");
  words[set].add(cue).add(target);
  if (set !== "test") continue;
  const game = scores.get(cue + "," + target);
  assert.ok(Number.isFinite(game) && game <= 99, cue + "," + target);
  rows.push({ cue, human: 100 * responses / participants, game });
}
assert.equal(words.train.intersection(words.test).size, 0);
assert.equal(rows.length, 2000);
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
console.log(JSON.stringify({ testPairs: rows.length, comparisons, withinCueAccuracy: correct / comparisons }, null, 2));
