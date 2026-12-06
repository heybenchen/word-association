import { readFile, writeFile } from "node:fs/promises";
import { createModel } from "../dist/similarity.mjs";
import { predict } from "../dist/combine.mjs";
import original from "../dist/weights.mjs";

const read = async path => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
const model = createModel(name => read("../dist/data/" + name + ".json"),
  name => read("../dist/data/context/" + name + ".json"));
const rows = [];
for (const [first, second, human, split] of await read("./noun-calibration.json")) {
  const result = await model.compareMeaning(first, second);
  if (result.status !== "ok") throw Error(first + "/" + second);
  rows.push({ ...result, human, split });
}
const train = rows.filter(row => row.split === "train" && row.source === "paragram");
const keys = Object.keys(train[0].signals);
const start = keys.map(key => original[key] ?? 0);
const weights = [...start];
function loss() {
  let total = 0;
  for (const row of train) {
    const raw = keys.reduce((sum, key, i) => sum + row.signals[key] * weights[i], 0);
    const score = Math.max(row.sharedMeaning ? 92 : 0, Math.min(100, Math.max(0, raw)));
    total += (score - row.human) ** 2;
  }
  return total / train.length + .01 * weights.reduce((sum, value, i) => sum + (value - start[i]) ** 2, 0);
}
let best = loss();
for (const step of [8, 2, .5, .1, .02, .005]) {
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < keys.length; i++) {
      const initial = weights[i];
      let chosen = initial;
      for (const direction of [-1, 1]) {
        weights[i] = initial + direction * step;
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
const coefficients = Object.fromEntries(keys.map((key, i) => [key, +weights[i].toFixed(3)]));
const test = rows.filter(row => row.split === "test");
function error(coefficients) {
  return test.reduce((total, row) => {
    const signals = Object.fromEntries(Object.keys(coefficients).map(key => [key, row.signals[key]]));
    const score = row.source === "glove" ? row.baseScore : predict(signals, coefficients);
    return total + Math.abs(Math.max(row.sharedMeaning ? 92 : 0, score) - row.human);
  }, 0) / test.length;
}
console.log(JSON.stringify({ training: train.length, heldOut: test.length,
  previousError: error(original), updatedError: error(coefficients), coefficients }, null, 2));
await writeFile(new URL("../dist/noun-weights.mjs", import.meta.url),
  "export default " + JSON.stringify(coefficients, null, 2) + ";\n");
