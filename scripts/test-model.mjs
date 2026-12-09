import { gameScore } from "../api/_jev.mjs";
import { GET as scoreRoute } from "../api/score.mjs";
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

// The browser model only validates the nouns and supplies shared meanings; Jev provides the game score.
const feline = await model.compare("cat", "lion");
assert.equal(feline.status, "ok");
assert.equal(feline.combined, undefined);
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
assert.deepEqual((await model.compare(" Dogs ", "DOGS")).words, ["dogs", "dogs"]);
assert.deepEqual((await model.compare("cat", "quickly")).fields, [false, true]);
assert.equal((await model.compare("quickly", "cat")).status, "nonNoun");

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

// The game score: identical nouns earn 100, distinct nouns the mean of both orders rounded to 0.5 and capped at 99.
assert.equal(gameScore("cat", "cat", 98, 99), 100);
assert.equal(gameScore("cat", "lion", 76, 78), 77);
assert.equal(gameScore("sofa", "couch", 100, 100), 99);
assert.equal(gameScore("cat", "dog", 82.22, 78.11), 80);
assert.equal(gameScore("cat", "kitten", 94.67, 93.67), 94);
assert.equal(gameScore("cat", "lion", 75.89, 77), 76.5);

// The API route validates words, skips Jev for identical words and passes Jev's answer through.
const route = async (query, ask) => {
  const response = await scoreRoute(new Request("https://example.test/api/score?" + query), { ask });
  return { status: response.status, body: await response.json(), cache: response.headers.get("cache-control") };
};
const noCall = async () => { throw new Error("Jev must not be called"); };
assert.equal((await route("first=cat&second=two%20words", noCall)).status, 400);
assert.equal((await route("first=cat", noCall)).status, 400);
const same = await route("first=%20Dogs&second=dogs", noCall);
assert.deepEqual([same.status, same.body.score, same.body.identical], [200, 100, true]);
const asked = await route("first=Cat&second=lion", async (pairs) => {
  assert.deepEqual(pairs, [["cat", "lion"]]);
  return [{ first: "cat", second: "lion", forward: 76, reverse: 78, confidence: 0.7, score: 77, model: "jev-test" }];
});
assert.deepEqual([asked.status, asked.body.score, asked.body.identical], [200, 77, false]);
assert.match(asked.cache, /s-maxage/);
const unconfigured = await route("first=cat&second=lion", async () => { throw Object.assign(new Error("no key"), { status: 503 }); });
assert.deepEqual([unconfigured.status, unconfigured.cache], [503, "no-store"]);
log("Jev game score rule and API route checks passed");

const { pairs, nouns, pickNoun, pickSome, suggestPairs } = await import("../dist/word-pairs.mjs");
for (const word of nouns) {
  const { status } = await model.compare(word, "cat");
  assert.ok(!["invalid", "nonNoun", "missing", "incompatible"].includes(status), `${word}: ${status}`);
}
assert.ok(pairs.every(([first, second]) => first !== second));
assert.equal(new Set(nouns).size, nouns.length);
assert.equal(pickNoun([nouns[0]], () => 0), nouns[1]);
assert.equal(new Set(pickSome(pairs, 5)).size, 5);
for (let i = 0; i < 50; i++) assert.equal(new Set(suggestPairs(40).flat()).size, 80);
log(`All ${nouns.length} nouns in the ${pairs.length} suggested pairs pass the noun check`);
