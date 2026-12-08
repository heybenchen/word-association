#!/usr/bin/env python3
"""Fit Jev to a second reference: 1,000 noun pairs rated by Claude.

benchmark/claude-association.csv holds pairs Claude wrote and rated 0-100
itself (see README). Cues are split by a SHA-256 hash: 702 pairs from 74 cues
train, 298 pairs from 31 cues are held out.

  python3 scripts/claude-jev.py run       # ask Jev (needs TYPESAFE_API_KEY); resumes
  python3 scripts/claude-jev.py compare   # write results CSV and report JSON
  python3 scripts/claude-jev.py compare --check

`run` asks six question sets per pair and stores every answer in
benchmark/claude-jev-responses.jsonl:
  base    the reference question ("On a scale of 0-100 how associated ...")
  def     the question plus a definition of association
  ownex   the question, with 24 of Claude's training ratings in the state
  refex   the question, with the 20 assistant-reference examples in the state
  sim     the question plus "weigh closeness in meaning most"
  facets  four yes/no questions: same category, synonym, part/property, same situations

`compare` fits on the training split only (isotonic calibration, and a
least-absolute-deviation blend of the mean score with the facet answers),
picking nothing on the held-out pairs.
"""
import argparse, concurrent.futures, csv, hashlib, importlib.util, json, os, pathlib, random, sys, threading, urllib.request, urllib.error

ROOT = pathlib.Path(__file__).resolve().parent.parent
B = ROOT / "benchmark"
PAIRS, RESP = B / "claude-association.csv", B / "claude-jev-responses.jsonl"
EXAMPLES = B / "claude-jev-examples.json"
OUT_CSV, OUT_JSON = B / "claude-jev-results.csv", B / "claude-jev-report.json"
ENDPOINT = os.environ.get("JEV_ENDPOINT", "https://api.typesafe.ai/v1/systemone")
MODEL = os.environ.get("JEV_MODEL", "jev-latest")

spec = importlib.util.spec_from_file_location("cj", ROOT / "scripts" / "compare-jev.py")
cj = importlib.util.module_from_spec(spec); spec.loader.exec_module(cj)
isotonic, interp, spearman = cj.isotonic, cj.interp, cj.spearman

LEVELS = [str(round(i * 100 / 9)) for i in range(10)]
Q = "On a scale of 0-100 how associated are the words {a} and {b}?"
STATE = "Rate how associated each pair of English nouns is."
DEF = ("Association is broad: count synonyms, members of the same category, function or use, parts and wholes, "
       "and things that commonly appear together. 0 means no connection at all; 100 means the same thing.")
SIM = ("Weigh closeness in meaning most: synonyms, near-synonyms and close members of the same category score highest; "
       "a defining part or property scores high; things that only appear in the same situations score lower.")
FACETS = {
    "cat": "Are {a} and {b} the same kind of thing, or members of the same category?",
    "syn": "Could {b} be used to mean roughly the same thing as {a}?",
    "part": "Is one of {a} and {b} a part, feature or typical property of the other?",
    "with": "Do {a} and {b} merely tend to appear in the same situations, without being the same kind of thing?",
}
SCORE_SETS = ["base", "def", "ownex", "refex", "sim"]
MEAN4 = ["base", "def", "ownex", "refex"]


def load_pairs():
    return list(csv.DictReader(open(PAIRS)))


def examples_state(examples):
    return ("Rate how associated each pair of English nouns is, on the same scale as these rated examples:\n"
            + "\n".join(f"{x['first']} / {x['second']}: {x['reference']}" for x in examples))


def question_sets():
    ref_ex = json.load(open(B / "jev-association-anchors.json"))["examples"]
    own_ex = json.load(open(EXAMPLES))["examples"]
    score = lambda extra="": (lambda a, b: {"s": {"type": "score", "instructions": (Q.format(a=a, b=b) + extra), "criteria": LEVELS}})
    return {
        "base": (score(), STATE), "def": (score(" " + DEF), STATE), "sim": (score(" " + SIM), STATE),
        "ownex": (score(), examples_state(own_ex)), "refex": (score(), examples_state(ref_ex)),
        "facets": (lambda a, b: {k: {"type": "noul", "instructions": t.format(a=a, b=b)} for k, t in FACETS.items()}, STATE),
    }


def choose_examples(rows, n=24):
    """One training pair per quantile of Claude's training ratings."""
    tr = sorted((r for r in rows if r["split"] == "train"),
                key=lambda r: (int(r["reference"]), hashlib.sha256(f"{r['first']}|{r['second']}".encode()).hexdigest()))
    return [{"first": r["first"], "second": r["second"], "reference": int(r["reference"])}
            for r in (tr[round(i * (len(tr) - 1) / (n - 1))] for i in range(n))]


def post(body, key):
    req = urllib.request.Request(ENDPOINT, data=json.dumps(body).encode(), headers={
        "Authorization": f"Bearer {key}", "Content-Type": "application/json", "User-Agent": "word-distance-benchmark/1.0"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code < 500 and e.code != 429:
                raise SystemExit(f"HTTP {e.code}: {e.read()[:300]!r}")
    raise SystemExit("Jev request failed four times")


def load_responses():
    out = {}
    if RESP.exists():
        for line in open(RESP):
            j = json.loads(line); out.setdefault((j["first"], j["second"]), {})[j["set"]] = j
    return out


def cmd_run(args):
    key = os.environ.get("TYPESAFE_API_KEY") or os.environ.get("JEV_API_KEY")
    if not key:
        raise SystemExit("Set TYPESAFE_API_KEY")
    rows = load_pairs()
    if not EXAMPLES.exists():
        json.dump({"purpose": "Claude-rated training pairs shown to Jev in the state for the ownex set; excluded from fitting and evaluation.",
                   "examples": choose_examples(rows)}, open(EXAMPLES, "w"), indent=1)
    done = load_responses(); lock = threading.Lock()
    for name, (build, state) in question_sets().items():
        todo = [(r["first"], r["second"]) for r in rows if name not in done.get((r["first"], r["second"]), {})]
        per = max(1, args.batch // len(build("x", "y")))
        def go(chunk):
            qs = {f"p{i}_{q}": v for i, (a, b) in enumerate(chunk) for q, v in build(a, b).items()}
            r = post({"model": MODEL, "state": state, "questions": qs}, key)
            lines = [json.dumps({"first": a, "second": b, "set": name, "model": r["model"],
                                 "answers": {q: r["answers"][f"p{i}_{q}"] for q in build(a, b)}}) for i, (a, b) in enumerate(chunk)]
            with lock, open(RESP, "a") as f:
                f.write("\n".join(lines) + "\n")
        with concurrent.futures.ThreadPoolExecutor(args.workers) as ex:
            for f in [ex.submit(go, todo[i:i + per]) for i in range(0, len(todo), per)]:
                f.result()
        print(f"{name}: {len(todo)} pairs asked", file=sys.stderr)


def score_of(ans):
    return ans["score"] * 100 / (len(ans["probabilities"]) - 1)


def solve(A, y):
    """Least squares by normal equations with Gaussian elimination (few features)."""
    n = len(A[0]); M = [[sum(r[i] * r[j] for r in A) for j in range(n)] + [sum(r[i] * v for r, v in zip(A, y))] for i in range(n)]
    for c in range(n):
        p = max(range(c, n), key=lambda i: abs(M[i][c])); M[c], M[p] = M[p], M[c]
        for i in range(n):
            if i != c and M[c][c]:
                f = M[i][c] / M[c][c]; M[i] = [a - f * b for a, b in zip(M[i], M[c])]
    return [M[i][n] / M[i][i] for i in range(n)]


def lad(X, y, iters=60):
    """Least absolute deviation by iteratively reweighted least squares."""
    beta = solve(X, y)
    for _ in range(iters):
        w = [1 / max(abs(v - sum(b * x for b, x in zip(beta, r))), 1.0) ** 0.5 for r, v in zip(X, y)]
        beta = solve([[x * wi for x in r] for r, wi in zip(X, w)], [v * wi for v, wi in zip(y, w)])
    return beta


def fit(train, feat):
    """LAD blend of features, then isotonic calibration of the blend; both on training pairs only."""
    X = [feat(r) for r in train]; y = [r["ref"] for r in train]
    beta = lad(X, y) if len(X[0]) > 2 else [0.0, 1.0]
    blend = lambda r: sum(b * x for b, x in zip(beta, feat(r)))
    knots = isotonic([blend(r) for r in train], y)
    return (lambda r: min(100.0, max(0.0, interp(blend(r), knots)))), beta, knots


def stats(rows, key):
    err = [abs(r[key] - r["ref"]) for r in rows]; mid = [e for e, r in zip(err, rows) if 10 <= r["ref"] < 90]
    lo, hi = cj.bootstrap(rows, key, lambda rs, k: sum(abs(r[k] - r["ref"]) for r in rs) / len(rs))
    return {"n": len(rows), "mae": round(sum(err) / len(err), 2), "maeCI95": [round(lo, 2), round(hi, 2)],
            "spearman": round(spearman([r[key] for r in rows], [r["ref"] for r in rows]), 3),
            "within10": round(100 * sum(e <= 10 for e in err) / len(err), 1), "within20": round(100 * sum(e <= 20 for e in err) / len(err), 1),
            "middleBandMae": round(sum(mid) / len(mid), 2) if mid else None, "middleBandN": len(mid)}


SCORERS = {
    "jevBase": "Jev, reference question (raw)",
    "jevBaseCal": "Jev, reference question + calibration",
    "jevMean4Cal": "Jev, mean of four prompts + calibration",
    "jevBlend": "Jev, four prompts + yes/no facets, fitted",
    "jevRefCal": "Jev, assistant-reference calibration (transfer)",
}


def build_rows():
    rows, resp = load_pairs(), load_responses()
    ex = {(x["first"], x["second"]) for x in json.load(open(EXAMPLES))["examples"]}
    out = []
    for r in rows:
        k = (r["first"], r["second"]); a = resp[k]
        d = {"first": k[0], "second": k[1], "ref": int(r["reference"]), "split": "example" if k in ex else r["split"]}
        for s in SCORE_SETS:
            d[s] = score_of(a[s]["answers"]["s"])
        for f in FACETS:
            d[f] = a["facets"]["answers"][f]["noul"]
        out.append(d)
    return out


def score_all(rows):
    train = [r for r in rows if r["split"] == "train"]
    mean4 = lambda r: sum(r[s] for s in MEAN4) / 4
    fits = {
        "jevBaseCal": fit(train, lambda r: [1.0, r["base"]]),
        "jevMean4Cal": fit(train, lambda r: [1.0, mean4(r)]),
        "jevBlend": fit(train, lambda r: [1.0, mean4(r)] + [r[f] for f in FACETS]),
    }
    cal = json.load(open(B / "jev-association-report.json"))["calibration"]
    for r in rows:
        r["jevBase"] = min(100.0, r["base"])
        for k, (f, _, _) in fits.items():
            r[k] = f(r)
        r["jevRefCal"] = interp(r["refex"], (cal["knotsX"], cal["knotsY"]))
    return fits


def cmd_compare(args):
    random.seed(7)
    rows = build_rows(); fits = score_all(rows)
    test = [r for r in rows if r["split"] == "test"]; train = [r for r in rows if r["split"] == "train"]
    pairs_both = [(r, s) for r in rows for s in rows if (r["second"], r["first"]) == (s["first"], s["second"]) and r["first"] < s["first"]]
    bands = [(0, 10), (10, 40), (40, 70), (70, 90), (90, 101)]
    report = {
        "reference": "benchmark/claude-association.csv (1,000 pairs written and rated by Claude)",
        "splits": {"train": len(train), "test": len(test), "example": sum(r["split"] == "example" for r in rows),
                   "trainCues": len({r["first"] for r in train}), "testCues": len({r["first"] for r in test})},
        "scorers": {k: {"label": v, "test": stats(test, k)} for k, v in SCORERS.items()},
        "testBands": {k: {f"{lo}-{min(hi, 100)}": stats([r for r in test if lo <= r["ref"] < hi], k)["mae"] for lo, hi in bands} for k in SCORERS},
        "testBandCounts": {f"{lo}-{min(hi, 100)}": sum(lo <= r["ref"] < hi for r in test) for lo, hi in bands},
        "rawPromptSpearmanTest": {s: round(spearman([r[s] for r in test], [r["ref"] for r in test]), 3) for s in SCORE_SETS},
        "blendCoefficients": dict(zip(["intercept", "mean4"] + list(FACETS), [round(b, 2) for b in fits["jevBlend"][1]])),
        "orderConsistency": {"pairs": len(pairs_both), "claudeMeanGap": round(sum(abs(a["ref"] - b["ref"]) for a, b in pairs_both) / len(pairs_both), 2),
                             "jevBlendMeanGap": round(sum(abs(a["jevBlend"] - b["jevBlend"]) for a, b in pairs_both) / len(pairs_both), 2)},
    }
    cols = ["first", "second", "ref", "split"] + SCORE_SETS + list(FACETS) + list(SCORERS)
    lines = [",".join(["first", "second", "reference", "split"] + cols[4:])]
    for r in rows:
        lines.append(",".join(str(r[c]) if isinstance(r[c], (str, int)) else f"{r[c]:.2f}" for c in cols))
    csv_text = "\n".join(lines) + "\n"; json_text = json.dumps(report, indent=2) + "\n"
    if args.check:
        ok = OUT_CSV.read_text() == csv_text and OUT_JSON.read_text() == json_text
        print("up to date" if ok else "out of date"); sys.exit(0 if ok else 1)
    OUT_CSV.write_text(csv_text); OUT_JSON.write_text(json_text)
    for k, v in report["scorers"].items():
        t = v["test"]; print(f"{v['label']:50s} MAE {t['mae']:5.2f} {t['maeCI95']}  rho {t['spearman']:.3f}  middle {t['middleBandMae']}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run"); r.add_argument("--batch", type=int, default=32); r.add_argument("--workers", type=int, default=4)
    c = sub.add_parser("compare"); c.add_argument("--check", action="store_true")
    a = ap.parse_args(); {"run": cmd_run, "compare": cmd_compare}[a.cmd](a)
