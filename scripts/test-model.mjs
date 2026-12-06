import { gameScore } from "../dist/game.mjs";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createModel, cosineSimilarity, formatScore } from "../dist/similarity.mjs";

const data = new URL("../dist/data/", import.meta.url);
const readJSON = async (url) => JSON.parse(await readFile(url, "utf8"));
const loadShard = (id) => readJSON(new URL(`${id}.json`, data));
const model = createModel(loadShard, (id) => readJSON(new URL(`context/${id}.json`, data)));
const report = new URL("sample-results.json", data);
const sets = await readJSON(new URL("./benchmark-pairs.json", import.meta.url));
const jsonOutput = process.argv.includes("--json");
const log = (...args) => { if (!jsonOutput) console.log(...args); };

function mean(values) {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function ranks(values) {
  const sorted = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const output = [];
  for (let start = 0; start < sorted.length;) {
    let end = start + 1;
    while (end < sorted.length && sorted[start].value === sorted[end].value) end++;
    for (const item of sorted.slice(start, end)) output[item.index] = (start + end - 1) / 2;
    start = end;
  }
  return output;
}

function spearman(actual, predicted) {
  const x = ranks(actual);
  const y = ranks(predicted);
  const centerX = mean(x);
  const centerY = mean(y);
  const dx = x.map((value) => value - centerX);
  const dy = y.map((value) => value - centerY);
  return cosineSimilarity(dx, dy);
}

function metrics(pairs, scoreKey) {
  return {
    error: mean(pairs.map((pair) => Math.abs(pair.human - pair[scoreKey]))),
    correlation: spearman(pairs.map((pair) => pair.human), pairs.map((pair) => pair[scoreKey])),
  };
}

const expectedPositions = [{ Noun: 40, Verb: 30, Adjective: 30 }, { Noun: 100 }];
const evaluatedSets = [];
const distinct = new Set();
const vocabulary = new Set();
for (const [index, set] of sets.entries()) {
  assert.equal(set.groups.length, 5);
  const positions = {};
  const groups = [];
  for (const { band, pairs } of set.groups) {
    assert.equal(pairs.length, 20);
    const evaluated = [];
    for (const pair of pairs) {
      const { words, pos } = pair;
      const key = words.toSorted().join("\0");
      assert.ok(!distinct.has(key), `Duplicate pair: ${words.join(" / ")}`);
      distinct.add(key);
      words.forEach((word) => vocabulary.add(word));
      positions[pos] = (positions[pos] ?? 0) + 1;

      const result = await model.compareMeaning(...words);
      const reverse = await model.compareMeaning(...words.toReversed());
      const baseline = await model.compareMeaning(...words, { baseline: true });
      assert.equal(result.status, "ok", words.join(" / "));
      assert.equal(baseline.status, "ok");
      assert.ok(Number.isFinite(result.score) && result.score >= 0 && result.score <= 100);
      assert.equal(result.score, reverse.score);
      assert.equal(result.sharedMeaning, reverse.sharedMeaning);
      evaluated.push({
        ...pair, score: result.score, rawScore: result.baseScore, oldScore: baseline.score,
        source: result.source, sharedMeaning: result.sharedMeaning,
      });
    }
    groups.push({ band, pairs: evaluated });
  }
  assert.deepEqual(positions, expectedPositions[index]);
  const pairs = groups.flatMap((group) => group.pairs);
  const comparison = {
    old: metrics(pairs, "oldScore"), updated: metrics(pairs, "score"), embedding: metrics(pairs, "rawScore"),
  };
  assert.ok(comparison.updated.error < comparison.old.error, `${set.name} improves average error`);
  assert.ok(comparison.updated.correlation > comparison.old.correlation, `${set.name} improves rank agreement`);
  evaluatedSets.push({ name: set.name, description: set.description, groups, comparison });
  log(`${set.name}: ${pairs.length} pairs, ${pairs.filter(({ source }) => source === "paragram").length} scored by Paragram, ${pairs.filter(({ sharedMeaning }) => sharedMeaning).length} shared primary senses`);
  for (const [method, { error, correlation }] of Object.entries(comparison)) {
    log(`  ${method}: mean absolute error ${error.toFixed(2)}, Spearman ${correlation.toFixed(3)}`);
  }
  const errorFor = (pair) => Math.abs(pair.human - pair.score);
  for (const pair of pairs.toSorted((a, b) => errorFor(b) - errorFor(a)).slice(0, 3)) {
    log(`  Largest misses: ${pair.words.join(" / ")} ${formatScore(pair.score)}, human ${formatScore(pair.human)}`);
  }
}
assert.equal(distinct.size, 200);

for (const word of vocabulary) assert.equal((await model.compareMeaning(word, word.toUpperCase())).score, 100);

const synonyms = await model.compareMeaning("  difficult ", "HARD");
assert.equal(synonyms.source, "paragram");
assert.ok(synonyms.score >= 90 && synonyms.score <= 95);
assert.ok(synonyms.baseScore < synonyms.score);
assert.match(synonyms.sharedMeaning, /effort/);
assert.ok((await model.compareMeaning("hot", "cold")).score < 20);
assert.equal((await model.compareMeaning("dogs", "cats")).status, "ok");
assert.equal((await model.compareMeaning("東京", "sea")).status, "invalid");
assert.equal((await model.compareMeaning("two words", "sea")).status, "invalid");
assert.equal((await model.compareMeaning("", "sea")).status, "invalid");
assert.equal((await model.compareMeaning("bonjour", "sea")).status, "missing");
assert.equal((await model.compareMeaning("zzzzfoobar", "zzzzfoobar")).status, "missing");
assert.equal(cosineSimilarity([1, 0], [-1, 0]), -1);
assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
assert.equal(cosineSimilarity([5, 0], [1, 0]), 1);

const contextualPairs = [
  ["rain", "umbrella"], ["bee", "honey"], ["book", "library"], ["doctor", "hospital"],
  ["fire", "smoke"], ["bread", "butter"], ["paint", "brush"], ["keyboard", "computer"],
  ["moon", "telescope"], ["coffee", "mug"],
];
const unrelatedPairs = [
  ["violin", "volcano"], ["socks", "galaxy"], ["cabbage", "justice"], ["pencil", "dolphin"],
  ["hammock", "gravity"], ["toothbrush", "pyramid"], ["carpet", "thunder"], ["fork", "comet"],
  ["mustard", "planet"], ["grammar", "waterfall"],
];
async function checkRelatedness(pairs) {
  const scores = [];
  for (const words of pairs) {
    const score = await model.relatedness(...words);
    assert.ok(Number.isFinite(score) && score >= 0 && score <= 100, words.join(" / "));
    assert.equal(score, await model.relatedness(...words.toReversed()));
    scores.push({ words, score });
  }
  return scores;
}
const contextual = await checkRelatedness(contextualPairs);
const unrelated = await checkRelatedness(unrelatedPairs);
assert.equal(await model.relatedness("two words", "sea"), null);
assert.equal(await model.relatedness("zzzzfoobar", "sea"), null);
assert.equal(await model.relatedness("rain", "RAIN"), 100);
const contextualMean = mean(contextual.map(({ score }) => score));
const unrelatedMean = mean(unrelated.map(({ score }) => score));
const rain = await model.compareMeaning("rain", "umbrella");
assert.ok(contextual[0].score >= 35 && contextual[0].score > rain.baseScore + 20);
assert.ok(rain.score < contextual[0].score);
assert.ok(contextualMean > unrelatedMean + 20);
log(`Contextual relatedness probes: ${formatScore(contextualMean)} average for connected pairs, ${formatScore(unrelatedMean)} for unrelated pairs`);
log(`rain / umbrella: meaning ${formatScore(rain.score)}, contextual ${formatScore(contextual[0].score)}`);

const game = await model.compare("rain", "umbrella");
assert.ok(game.combined >= 75 && game.combined <= 100);
assert.equal((await model.compare("umbrella", "rain")).combined, game.combined);
assert.equal(game.linked, true);
const teacher = await model.compare("teacher", "instructor");
assert.ok(teacher.combined >= 90 && teacher.combined < 99.95);
assert.ok(teacher.combined >= teacher.score);
assert.equal((await model.compare("instructor", "teacher")).combined, teacher.combined);
assert.ok((await model.compare("violin", "volcano")).combined < 25);
const feline = await model.compare("cat", "lion");
assert.ok(feline.combined >= 70 && feline.combined <= 85);
assert.ok(game.combined >= 75 && game.combined <= 85);
assert.equal(feline.combined, (await model.compare("lion", "cat")).combined);
assert.equal(feline.signals.ancestor, 1);

// Older shards retain their embedding path while taxonomy metadata is rebuilt.
const legacyShards = createModel(async name => {
  const entries = await loadShard(name);
  return Object.fromEntries(Object.entries(entries).map(([word, entry]) => [word, entry.slice(0, 5)]));
});
assert.equal((await legacyShards.compare("cat", "lion")).status, "ok");
const { nounFeatures } = await import("../dist/combine.mjs");
const distant = nounFeatures([["left", 5, 10, [["root", 4, 1]]]],
  [["right", 6, 10, [["root", 5, 1]]]]);
assert.ok(distant.taxonomy < .2);
assert.equal(distant.ancestor, 0);
assert.equal((await model.compare(" Dogs ", "DOGS")).combined, 100);
assert.deepEqual((await model.compare("cat", "quickly")).fields, [false, true]);
assert.equal((await model.compare("quickly", "cat")).status, "nonNoun");
assert.equal((await model.compare("quickly", "cat")).combined, undefined);

const encode = (byte) => btoa(String.fromCharCode(byte));
const fallbackModel = createModel(() => ({
  first: [encode(129), encode(129), null],
  second: [null, encode(127), null],
  third: [encode(129), null, null],
}));
assert.equal((await fallbackModel.compareMeaning("first", "second")).source, "glove");
assert.equal((await fallbackModel.compareMeaning("first", "second")).score, 0);
assert.equal((await fallbackModel.compareMeaning("second", "third")).status, "incompatible");

let attempts = 0;
const flakyModel = createModel(async (shard) => {
  attempts++;
  if (attempts === 1) throw new Error("temporary");
  return loadShard(shard);
});
await assert.rejects(flakyModel.compareMeaning("ocean", "ocean"), /temporary/);
assert.equal((await flakyModel.compareMeaning("ocean", "ocean")).score, 100);

for (const words of [
  ["hard", "difficult"], ["hard", "easy"], ["hot", "cold"], ["dog", "cat"], ["sea", "ocean"],
  ["teacher", "instructor"], ["motor", "engine"], ["car", "horn"], ["cat", "lion"],
]) {
  const result = await model.compareMeaning(...words);
  const baseline = await model.compareMeaning(...words, { baseline: true });
  const pair = evaluatedSets.flatMap((set) => set.groups.flatMap((group) => group.pairs))
    .find((pair) => pair.words.join() === words.join());
  const human = pair ? `, human ${formatScore(pair.human)}` : "";
  log(`${words.join(" / ")}: ${formatScore(baseline.score)} → ${formatScore(result.score)}${human}`);
}

if (process.argv.includes("--write")) {
  await writeFile(report, JSON.stringify({ sets: evaluatedSets }) + "\n");
}
if (process.argv.includes("--check-report")) {
  assert.deepEqual(await readJSON(report), { sets: evaluatedSets });
}
if (jsonOutput) {
  console.log(JSON.stringify({
    sets: evaluatedSets,
    relatedness: { contextual, unrelated, contextualMean, unrelatedMean },
  }));
}

// The exposed score calculation covers every candidate and the identity limit.
assert.equal(game.breakdown.final, game.combined);
assert.equal(game.breakdown.meaningContribution + game.breakdown.associationContribution,
  game.breakdown.weightedBlend);
assert.equal(game.breakdown.winningRule, "weighted");
assert.equal(gameScore(["first", "second"], 90, 0, 0,
  { bestTaxonomy: 1, ancestor: 1 }).breakdown.winningRule, "meaning");
assert.equal(gameScore(["first", "second"], 0, 100, 0).breakdown.winningRule, "context");
assert.equal(gameScore(["rain", "umbrella"], 0, 0, 0,
  { bestTaxonomy: 1, ancestor: 1 }).breakdown.winningRule, "clue");
assert.equal(gameScore(["first", "second"], 100, 100).breakdown.limitApplied, true);
assert.equal(gameScore(["same", "same"], 100, 100).breakdown.identical, true);
assert.equal(gameScore(["constructor", "builder"], 50, 50).linked, false);
