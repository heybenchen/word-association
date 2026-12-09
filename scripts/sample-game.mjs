// Build the checked-in sample from the pinned USF Appendix A mirror.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const source = "https://raw.githubusercontent.com/teonbrooks/free_association/ae69057740258e9514f7fac9681976151b601e41/free/free_association.txt";
// Pairs from the original game's curated clue list were left out of the sample.
const clues = { umbrella: ["rain", "storm", "drizzle"], honey: ["bee", "hive"], library: ["book", "shelf"],
  hospital: ["doctor", "nurse"], telescope: ["moon", "star"], smoke: ["fire"], brush: ["paint"],
  keyboard: ["computer"], mug: ["coffee", "tea"], butter: ["bread"] };
const linked = (a, b) => Boolean(clues[a]?.includes(b) || clues[b]?.includes(a));
const hash = value => createHash("sha256").update(value).digest("hex");
async function fetchSource() {
  const response = await fetch(source, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw Error("Could not download USF Appendix A: HTTP " + response.status);
  return Buffer.from(await response.arrayBuffer());
}

const raw = process.argv[2] ? await readFile(process.argv[2]) : await fetchSource();
if (hash(raw) !== "bb4f1823167c4e586766543a1bc316712d806875d94ced3a526674857157611f") throw Error("USF source checksum mismatch");
const [header, ...rows] = raw.toString("latin1").trim().split(/\r?\n/);
const columns = header.split(/,\s*/);
const pools = { train: [], test: [] };
const seen = new Set();
const index = Object.fromEntries(columns.map((name, i) => [name, i]));
const split = word => parseInt(hash(word).slice(0, 2), 16) < 80 ? "test" : "train";
for (const line of rows) {
  const values = line.split(/,\s*/);
  const get = name => values[index[name]];
  if (get("QPS") !== "N" || get("TPS") !== "N") continue;
  const cue = get("CUE").toLowerCase(), target = get("TARGET").toLowerCase();
  if (![cue, target].every(word => /^[a-z]+$/.test(word)) || cue === target) continue;
  const partition = split(cue);
  if (partition !== split(target) || linked(cue, target)) continue;
  const key = cue + "," + target;
  if (seen.has(key)) continue;
  const responses = Number(get("#P")), participants = Number(get("#G"));
  if (!(responses > 0 && responses <= participants)) throw Error(key);
  seen.add(key);
  pools[partition].push({ order: hash(key), row: [partition, cue, target, responses, participants] });
}
const output = ["split,cue,target,responses,participants"];
for (const [partition, size] of [["train", 8000], ["test", 2000]]) {
  const pool = pools[partition].sort((a,b) => a.order.localeCompare(b.order));
  if (pool.length < size) throw Error("Insufficient " + partition + " pairs");
  output.push(...pool.slice(0, size).map(item => item.row.join(",")));
}
await writeFile(new URL("../benchmark/usf-nouns.csv", import.meta.url), output.join("\n") + "\n");
