// Score benchmark pairs with the game's Jev scorer (both word orders) and save one JSON line per pair.
// Usage: TYPESAFE_API_KEY=... node scripts/jev-game-score.mjs INPUT.csv OUT.jsonl [--split test]
// INPUT columns: first,second or cue,target. Pairs already in OUT are skipped, so runs resume.
import { appendFile, readFile } from "node:fs/promises";
import { askJev, normalizeWord } from "../api/_jev.mjs";

const [input, out] = process.argv.slice(2);
const splitFlag = process.argv.indexOf("--split");
const onlySplit = splitFlag === -1 ? null : process.argv[splitFlag + 1];
const [header, ...lines] = (await readFile(input, "utf8")).trimEnd().split("\n");
const columns = header.split(",");
const col = name => columns.indexOf(name);
const [a, b] = col("first") !== -1 ? [col("first"), col("second")] : [col("cue"), col("target")];
const done = new Set((await readFile(out, "utf8").catch(() => "")).split("\n").filter(Boolean)
  .map(line => { const j = JSON.parse(line); return j.first + "," + j.second; }));
const pairs = lines.map(line => line.split(","))
  .filter(cells => !onlySplit || cells[col("split")] === onlySplit)
  .map(cells => [normalizeWord(cells[a]), normalizeWord(cells[b])])
  .filter(([x, y]) => !done.has(x + "," + y));
console.error(`${done.size} already scored, ${pairs.length} to score`);
const chunks = [];
for (let i = 0; i < pairs.length; i += 16) chunks.push(pairs.slice(i, i + 16));
let next = 0, scored = 0;
async function worker() {
  while (next < chunks.length) {
    const chunk = chunks[next++];
    const results = await askJev(chunk);
    await appendFile(out, results.map(r => JSON.stringify({ ...r,
      forward: +r.forward.toFixed(2), reverse: +r.reverse.toFixed(2), score: +r.score.toFixed(2) })).join("\n") + "\n");
    scored += chunk.length;
    if (scored % 160 < 16) console.error(`${scored}/${pairs.length}`);
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
