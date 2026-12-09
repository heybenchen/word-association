import { gameScore } from "../api/_jev.mjs";
import { GET as scoreRoute } from "../api/score.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createLexicon, formatScore, normalizeWord } from "../dist/nouns.mjs";

const loadShard = async (letter) => JSON.parse(await readFile(new URL(`../dist/lexicon/${letter}.json`, import.meta.url), "utf8"));
const lexicon = createLexicon(loadShard);
const log = (...args) => console.log(...args);

// The noun check: single English nouns, plurals included, with the shared meaning shown for synonyms.
assert.equal(normalizeWord("  Ocean "), "ocean");
for (const input of ["", "two words", "東京", "e-mail", "x".repeat(41)]) assert.equal(normalizeWord(input), null);
assert.deepEqual(await lexicon.check("cat", "two words"), { status: "invalid", fields: [false, true] });
assert.deepEqual((await lexicon.check("quickly", "cat")).fields, [true, false]);
assert.equal((await lexicon.check("zzzzfoobar", "cat")).status, "nonNoun");
assert.deepEqual((await lexicon.check(" Dogs ", "DOGS")).words, ["dogs", "dogs"]);
for (const [plural, base] of [["geese", "goose"], ["boxes", "box"], ["churches", "church"], ["cities", "city"], ["women", "woman"], ["cats", "cat"]]) {
  assert.equal(await lexicon.lemma(plural), base);
}
assert.equal((await lexicon.check("car", "automobile")).sharedMeaning, "a motor vehicle with four wheels");
assert.equal((await lexicon.check("sofas", "couch")).sharedMeaning, "an upholstered seat for more than one person");
assert.equal((await lexicon.check("cat", "cat")).sharedMeaning, null);
assert.equal((await lexicon.check("river", "bridge")).sharedMeaning, null);
assert.equal(formatScore(76.5), "76.5");

let attempts = 0;
const flaky = createLexicon(async (letter) => {
  if (++attempts === 1) throw new Error("temporary");
  return loadShard(letter);
});
await assert.rejects(flaky.check("ocean", "oak"), /temporary/);
assert.equal((await flaky.check("ocean", "oak")).status, "ok");
log("Noun list checks passed");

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
  const { status } = await lexicon.check(word, "cat");
  assert.equal(status, "ok", word);
}
assert.ok(pairs.every(([first, second]) => first !== second));
assert.equal(new Set(nouns).size, nouns.length);
assert.equal(pickNoun([nouns[0]], () => 0), nouns[1]);
assert.equal(new Set(pickSome(pairs, 5)).size, 5);
for (let i = 0; i < 50; i++) assert.equal(new Set(suggestPairs(40).flat()).size, 80);
log(`All ${nouns.length} nouns in the ${pairs.length} suggested pairs pass the noun check`);
