#!/usr/bin/env python3
"""Score noun pairs 0-100 with the Jev decide API and save the raw answers.

Jev answers typed questions without generating text. Each pair becomes one
score question with ten evenly spaced levels (0, 11, ..., 100; the endpoint
allows at most ten, and
at most 16 questions per call). The reported score is Jev's expected level, rescaled to
0-100, so it is continuous rather than snapped to a level.

Usage:
  JEV_API_KEY=... python3 scripts/jev-association.py OUT.jsonl [--per-band 15] [--batch 16]

The sample is drawn from the reserved (test) split of the assistant
association reference, stratified into five reference bands, with a stable
SHA-256 order so reruns pick the same pairs. Pairs already present in OUT are
skipped, so an interrupted run can resume without spending tokens twice.
"""
import argparse, csv, hashlib, json, os, pathlib, sys, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
RESULTS = ROOT / "benchmark" / "local-llm-association-results.csv"
ENDPOINT = os.environ.get("JEV_ENDPOINT", "https://jevtypesafe.org/api/v1/decide")
PROMPT = "On a scale of 0-100 how associated are the words {a} and {b}?"
STATE = "Rate how associated each pair of English nouns is."
LEVELS = [str(round(i * 100 / 9)) for i in range(10)]
ANCHORS = [("cat", "lion"), ("rain", "umbrella"), ("violin", "volcano")]


def sample(per_band):
    rows = [r for r in csv.DictReader(open(RESULTS)) if r["split"] == "test"]
    key = lambda r: hashlib.sha256(f"jev:{r['first']}|{r['second']}".encode()).hexdigest()
    picked = []
    for lo in range(0, 100, 20):
        hi = 101 if lo == 80 else lo + 20
        band = sorted((r for r in rows if lo <= float(r["reference"]) < hi
                       and (r["first"], r["second"]) not in ANCHORS), key=key)
        picked += band[:per_band]
    anchors = [r for r in rows if (r["first"], r["second"]) in ANCHORS]
    return anchors + picked


def call(pairs, api_key):
    questions = {f"p{i}": {"type": "score", "instructions": PROMPT.format(a=a, b=b), "criteria": LEVELS}
                 for i, (a, b) in enumerate(pairs)}
    req = urllib.request.Request(ENDPOINT, data=json.dumps({"state": STATE, "questions": questions}).encode(),
                                 headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json",
                                          "User-Agent": "word-distance-benchmark/1.0"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return json.load(resp)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--per-band", type=int, default=15)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    out = pathlib.Path(args.out)
    done = set()
    if out.exists():
        done = {(j["first"], j["second"]) for j in map(json.loads, out.read_text().splitlines())}
    todo = [(r["first"], r["second"]) for r in sample(args.per_band) if (r["first"], r["second"]) not in done]
    print(f"{len(done)} already scored, {len(todo)} to score", file=sys.stderr)
    if args.dry_run or not todo:
        return
    api_key = os.environ["JEV_API_KEY"]
    for start in range(0, len(todo), args.batch):
        chunk = todo[start:start + args.batch]
        resp = call(chunk, api_key)
        with out.open("a") as f:
            for i, (a, b) in enumerate(chunk):
                ans = resp["answers"][f"p{i}"]
                f.write(json.dumps({"first": a, "second": b, "model": resp["model"],
                                    "score": round(ans["score"] * 100 / 9, 2), "levelScore": ans["score"],
                                    "confidence": ans["confidence"], "probabilities": ans["probabilities"]}) + "\n")
        u = resp["usage"]
        print(f"batch {start // args.batch + 1}: {len(chunk)} pairs, {u['billed_tokens']} tokens, "
              f"{u['remaining_tokens']} remaining, {resp['meta']['latency_ms']} ms", file=sys.stderr)


if __name__ == "__main__":
    main()
