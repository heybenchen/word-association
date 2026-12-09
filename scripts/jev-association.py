#!/usr/bin/env python3
"""Score noun pairs 0-100 with Jev and save the raw answers.

Jev answers typed questions without generating text. Each pair becomes one
score question with ten evenly spaced levels (0, 11, ..., 100); the API allows
at most ten levels per score question. The reported score is Jev's expected
level rescaled to 0-100, so it is continuous rather than snapped to a level.

Usage:
  TYPESAFE_API_KEY=... python3 scripts/jev-association.py OUT.jsonl [--variant examples] [--batch 32] [--workers 4]
  TYPESAFE_API_KEY=... python3 scripts/jev-association.py OUT.jsonl --controls

By default the script calls the official API (https://api.typesafe.ai/v1/systemone,
model jev-latest). Set JEV_ENDPOINT to use another compatible decide endpoint.

--variant picks the prompt: baseline (the reference question) or examples (the
same question with 20 rated training pairs from benchmark/jev-association-anchors.json
in the state). Other prompts that were tried are recorded in docs/experiments.md.

The script scores every pair in the assistant association reference, or the
control pairs with --controls. Pairs already present in OUT are skipped, so an
interrupted run resumes without paying for pairs twice.
"""
import argparse, concurrent.futures, csv, json, os, pathlib, sys, threading, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
REFERENCE = ROOT / "benchmark" / "assistant-association.csv"
CONTROLS = [("cat", "cat"), ("sofa", "couch"), ("lion", "lion"), ("teacher", "teacher"), ("rain", "rain"),
            ("dog", "cat"), ("umbrella", "rain"), ("violin", "volcano"), ("cheese", "galaxy"), ("day", "night")]
ENDPOINT = os.environ.get("JEV_ENDPOINT", "https://api.typesafe.ai/v1/systemone")
MODEL = os.environ.get("JEV_MODEL", "jev-latest")
ANCHORS_FILE = ROOT / "benchmark" / "jev-association-anchors.json"
PROMPT = "On a scale of 0-100 how associated are the words {a} and {b}?"
STATE = "Rate how associated each pair of English nouns is."
LEVELS = [str(round(i * 100 / 9)) for i in range(10)]

def examples_state():
    ex = json.load(open(ANCHORS_FILE))["examples"]
    return ("Rate how associated each pair of English nouns is, on the same scale as these rated examples:\n"
            + "\n".join(f"{e['first']} / {e['second']}: {e['reference']}" for e in ex))


# Each variant: (instructions for one pair, state for the whole call).
VARIANTS = {
    "baseline": (lambda a, b: PROMPT.format(a=a, b=b), lambda: STATE),
    "examples": (lambda a, b: PROMPT.format(a=a, b=b), examples_state),
}


def call(pairs, api_key, variant="baseline"):
    instructions, state = VARIANTS[variant]
    questions = {f"p{i}": {"type": "score", "instructions": instructions(a, b), "criteria": LEVELS}
                 for i, (a, b) in enumerate(pairs)}
    body = {"model": MODEL, "state": state(), "questions": questions}
    req = urllib.request.Request(ENDPOINT, data=json.dumps(body).encode(),
                                 headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json",
                                          "User-Agent": "word-distance-benchmark/1.0"})
    last = None
    for _ in range(3):
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as e:
            if e.code < 500 and e.code != 429:
                raise SystemExit(f"HTTP {e.code}: {e.read()[:300].decode(errors='replace')}")
            last = e
        except (urllib.error.URLError, TimeoutError) as e:
            last = e
    raise SystemExit(f"request failed after 3 attempts: {last}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--controls", action="store_true", help="score the control pairs")
    ap.add_argument("--variant", choices=sorted(VARIANTS), default="baseline", help="prompt variant (default baseline)")
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    out = pathlib.Path(args.out)
    done = set()
    if out.exists():
        done = {(j["first"], j["second"]) for j in map(json.loads, out.read_text().splitlines())}
    if args.controls:
        pairs = CONTROLS
    else:
        pairs = [(r["first"], r["second"]) for r in csv.DictReader(open(REFERENCE))]
    todo = [p for p in pairs if p not in done]
    print(f"{len(done)} already scored, {len(todo)} to score", file=sys.stderr)
    if args.dry_run or not todo:
        return
    api_key = os.environ.get("TYPESAFE_API_KEY") or os.environ["JEV_API_KEY"]
    chunks = [todo[i:i + args.batch] for i in range(0, len(todo), args.batch)]
    lock = threading.Lock()
    totals = {"pairs": 0, "input_tokens": 0}

    def run(chunk):
        resp = call(chunk, api_key, args.variant)
        lines = []
        for i, (a, b) in enumerate(chunk):
            ans = resp["answers"][f"p{i}"]
            lines.append(json.dumps({"first": a, "second": b, "model": resp["model"],
                                     "score": round(ans["score"] * 100 / 9, 2), "levelScore": ans["score"],
                                     "confidence": ans["confidence"], "probabilities": ans["probabilities"]}))
        with lock:
            with out.open("a") as f:
                f.write("\n".join(lines) + "\n")
            totals["pairs"] += len(chunk)
            totals["input_tokens"] += resp.get("usage", {}).get("input_tokens", 0)
            print(f"{totals['pairs']}/{len(todo)} pairs, {totals['input_tokens']} input tokens", file=sys.stderr)

    with concurrent.futures.ThreadPoolExecutor(args.workers) as pool:
        for f in [pool.submit(run, c) for c in chunks]:
            f.result()


if __name__ == "__main__":
    main()
