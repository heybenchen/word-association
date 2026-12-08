#!/usr/bin/env python3
"""Compare Jev 0-100 association scores with the other scorers.

Joins benchmark/jev-association-responses.jsonl (the baseline prompt) and the
prompt variants (-examples, -definition, -levels .jsonl) with the per-pair
results of the previous game rule, the corrected game rule and local Qwen3-8B,
then writes benchmark/jev-association-results.csv, -controls.csv and
-report.json. Each Jev variant also gets an isotonic calibration fitted on the
training split, excluding the 20 example pairs, and is evaluated on the 300
reserved pairs. "jevCal" (examples prompt + calibration) is the recommended
scorer; its scores on training pairs are in-sample.
All scorers are compared on exactly the pairs Jev scored, against the
assistant reference ratings. Pass --check to verify the saved files instead.
"""
import csv, json, pathlib, random, statistics, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
B = ROOT / "benchmark"
SCORERS = {"previous": "Previous game rule", "corrected": "Corrected game rule",
           "llm": "Local Qwen3-8B", "jev": "Jev", "jevCal": "Jev, examples + calibration"}
VARIANTS = {"baseline": "jev-association-responses.jsonl", "examples": "jev-association-examples.jsonl",
            "definition": "jev-association-definition.jsonl", "levels": "jev-association-levels.jsonl"}
BANDS = [(0, 20), (20, 40), (40, 60), (60, 80), (80, 101)]


def ranks(xs):
    order = sorted(range(len(xs)), key=lambda i: xs[i])
    r = [0.0] * len(xs)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and xs[order[j + 1]] == xs[order[i]]:
            j += 1
        for k in range(i, j + 1):
            r[order[k]] = (i + j) / 2 + 1
        i = j + 1
    return r


def pearson(a, b):
    ma, mb = statistics.fmean(a), statistics.fmean(b)
    num = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    den = (sum((x - ma) ** 2 for x in a) * sum((y - mb) ** 2 for y in b)) ** 0.5
    return num / den if den else 0.0


def spearman(a, b):
    return pearson(ranks(a), ranks(b))


def mae(a, b):
    return statistics.fmean(abs(x - y) for x, y in zip(a, b))


def bootstrap(rows, key, fn, n=1000):
    rng = random.Random(7)
    vals = sorted(fn([rows[rng.randrange(len(rows))] for _ in rows], key) for _ in range(n))
    return [vals[int(0.025 * n)], vals[int(0.975 * n) - 1]]


def isotonic(xs, ys):
    """Pool-adjacent-violators fit; returns (knots_x, knots_y) for linear interpolation, clamped at the ends."""
    blocks = []
    for x, y in sorted(zip(xs, ys), key=lambda t: t[0]):
        blocks.append([y, 1, x, x])
        while len(blocks) > 1 and blocks[-2][0] > blocks[-1][0]:
            v2, n2, _, hi = blocks.pop()
            v1, n1, lo, _ = blocks.pop()
            blocks.append([(v1 * n1 + v2 * n2) / (n1 + n2), n1 + n2, lo, hi])
    return [(b[2] + b[3]) / 2 for b in blocks], [b[0] for b in blocks]


def interp(x, knots):
    kx, ky = knots
    if x <= kx[0]:
        return ky[0]
    if x >= kx[-1]:
        return ky[-1]
    lo, hi = 0, len(kx) - 1
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if kx[mid] <= x:
            lo = mid
        else:
            hi = mid
    if kx[hi] == kx[lo]:
        return ky[hi]
    t = (x - kx[lo]) / (kx[hi] - kx[lo])
    return ky[lo] + t * (ky[hi] - ky[lo])


def load_jsonl(name):
    return {(j["first"], j["second"]): j for j in map(json.loads, (B / name).read_text().splitlines())}


def reverse_order(jev):
    pairs = sorted((a, b) for (a, b) in jev if (b, a) in jev and a < b)
    diffs = sorted(((abs(jev[(a, b)]["score"] - jev[(b, a)]["score"]), a, b) for a, b in pairs), reverse=True)
    return {"observedPairs": len(pairs), "meanAbsoluteDifference": statistics.fmean(d for d, _, _ in diffs),
            "largestDifferences": [{"first": a, "second": b, "forward": jev[(a, b)]["score"], "reverse": jev[(b, a)]["score"]}
                                   for _, a, b in diffs[:5]]}


def build():
    jev = load_jsonl(VARIANTS["baseline"])
    variants = {v: load_jsonl(f) for v, f in VARIANTS.items()}
    anchors = {(e["first"], e["second"]) for e in json.load(open(B / "jev-association-anchors.json"))["examples"]}
    ref_of = {(r["first"], r["second"]): float(r["reference"]) for r in csv.DictReader(open(B / "local-llm-association-results.csv"))}
    split_of = {(r["first"], r["second"]): r["split"] for r in csv.DictReader(open(B / "local-llm-association-results.csv"))}
    fit_keys = [k for k in ref_of if split_of[k] == "train" and k not in anchors]
    calibration = {v: isotonic([variants[v][k]["score"] for k in fit_keys], [ref_of[k] for k in fit_keys]) for v in VARIANTS}
    rows = []
    for r in csv.DictReader(open(B / "local-llm-association-results.csv")):
        j = jev.get((r["first"], r["second"]))
        if j:
            rows.append({"first": r["first"], "second": r["second"], "reference": float(r["reference"]),
                         "split": r["split"], "previous": float(r["previous"]), "corrected": float(r["corrected"]),
                         "llm": float(r["llm"]), "jev": j["score"], "jevConfidence": j["confidence"],
                         "jevExamples": variants["examples"][(r["first"], r["second"])]["score"],
                         "jevCal": interp(variants["examples"][(r["first"], r["second"])]["score"], calibration["examples"])})
    assert len(rows) == len(jev), "every Jev pair must have comparison scores"
    ref = [r["reference"] for r in rows]

    def m_mae(rs, k):
        return mae([r[k] for r in rs], [r["reference"] for r in rs])

    def m_rho(rs, k):
        return spearman([r[k] for r in rs], [r["reference"] for r in rs])

    def summarize(rs):
        rref = [r["reference"] for r in rs]
        out = {}
        for k, label in SCORERS.items():
            xs = [r[k] for r in rs]
            bands = []
            for lo, hi in BANDS:
                sub = [r for r in rs if lo <= r["reference"] < hi]
                bands.append({"band": f"{lo}-{min(hi, 100)}", "pairs": len(sub),
                              "mae": m_mae(sub, k) if sub else None,
                              "meanBias": statistics.fmean(r[k] - r["reference"] for r in sub) if sub else None})
            out[k] = {"label": label, "pairs": len(rs), "mae": m_mae(rs, k), "maeCI95": bootstrap(rs, k, m_mae),
                      "spearman": m_rho(rs, k), "spearmanCI95": bootstrap(rs, k, m_rho),
                      "pearson": pearson(xs, rref), "within20": sum(abs(x - y) <= 20 for x, y in zip(xs, rref)) / len(rs),
                      "mean": statistics.fmean(xs), "median": statistics.median(xs),
                      "atLeast95": sum(x >= 95 for x in xs), "bands": bands}
        return out

    scorers = {"all": summarize(rows), "reserved300": summarize([r for r in rows if r["split"] == "test"])}
    test = [(r["first"], r["second"]) for r in rows if r["split"] == "test"]
    tref = [ref_of[k] for k in test]
    variant_table = {}
    for v in VARIANTS:
        raw = [variants[v][k]["score"] for k in test]
        cal = [interp(x, calibration[v]) for x in raw]
        variant_table[v] = {"rawMae": mae(raw, tref), "rawSpearman": spearman(raw, tref),
                            "calibratedMae": mae(cal, tref), "calibratedSpearman": spearman(cal, tref),
                            "calibratedWithin20": sum(abs(x - y) <= 20 for x, y in zip(cal, tref)) / len(test)}
    blind = json.load(open(B / "claude-blind-ratings.json"))
    bkeys = [(b["first"], b["second"]) for b in blind["ratings"]]
    bref = [ref_of[k] for k in bkeys]
    by_key = {(r["first"], r["second"]): r for r in rows}
    blind_cmp = {"pairs": len(bkeys), "note": blind["method"]}
    for name, xs in [("claude", [b["claude"] for b in blind["ratings"]]), ("jev", [by_key[k]["jev"] for k in bkeys]),
                     ("jevCal", [by_key[k]["jevCal"] for k in bkeys]), ("corrected", [by_key[k]["corrected"] for k in bkeys]),
                     ("llm", [by_key[k]["llm"] for k in bkeys])]:
        blind_cmp[name] = {"mae": mae(xs, bref), "spearman": spearman(xs, bref)}
    keys = ["reference", *SCORERS]
    matrix = {a: {b: spearman([r[a] for r in rows], [r[b] for r in rows]) for b in keys} for a in keys}
    errs = [abs(r["jev"] - r["reference"]) for r in rows]
    controls = []
    llm_controls = {(c["first"], c["second"]): c for c in json.load(open(B / "local-llm-association-report.json"))["controls"]}
    cpath = B / "jev-association-controls.jsonl"
    if cpath.exists():
        for j in map(json.loads, cpath.read_text().splitlines()):
            c = llm_controls.get((j["first"], j["second"]), {})
            controls.append({"first": j["first"], "second": j["second"], "corrected": c.get("corrected"),
                             "llm": c.get("llm"), "jev": j["score"], "jevConfidence": j["confidence"]})
    meta = json.loads((B / "jev-association-responses.jsonl").read_text().splitlines()[0])
    report = {
        "prompt": "On a scale of 0-100 how associated are the words X and Y?",
        "model": meta["model"],
        "method": "One Jev score question per pair with ten levels (0, 11, ..., 100). Score = expected level x 100/9.",
        "endpoint": "https://api.typesafe.ai/v1/systemone",
        "sample": "All 1,000 assistant-reference pairs; reserved300 is the 300-pair split held out from connection fitting.",
        "pairs": len(rows),
        "scorers": scorers,
        "spearmanMatrix": matrix,
        "jevConfidenceVsError": spearman([r["jevConfidence"] for r in rows], errs),
        "reverseOrderConsistency": reverse_order(jev),
        "controls": controls,
        "promptVariants": {"evaluatedOn": "reserved300", "calibrationFit": f"{len(fit_keys)} training pairs (example pairs excluded)",
                           "results": variant_table},
        "calibration": {"variant": "examples", "knotsX": calibration["examples"][0], "knotsY": calibration["examples"][1]},
        "claudeBlind": blind_cmp,
    }
    return rows, report


def write_csv(rows):
    import io
    out = io.StringIO()
    w = csv.DictWriter(out, ["first", "second", "reference", "split", "previous", "corrected", "llm", "jev", "jevConfidence",
                             "jevExamples", "jevCal"],
                       lineterminator="\n")
    w.writeheader()
    for r in rows:
        w.writerow({k: (round(v, 3) if isinstance(v, float) else v) for k, v in r.items()})
    return out.getvalue()


def main():
    rows, report = build()
    ctl = "first,second,corrected,llm,jev,jevConfidence\n" + "".join(
        f"{c['first']},{c['second']},{round(c['corrected'], 3)},{c['llm']},{c['jev']},{c['jevConfidence']}\n"
        for c in report["controls"])
    files = {B / "jev-association-results.csv": write_csv(rows),
             B / "jev-association-controls.csv": ctl,
             B / "jev-association-report.json": json.dumps(report, indent=2) + "\n"}
    if "--check" in sys.argv:
        stale = [p.name for p, text in files.items() if not p.exists() or p.read_text() != text]
        if stale:
            sys.exit(f"stale: {', '.join(stale)}; run python3 scripts/compare-jev.py")
        print("Jev comparison files are current")
        return
    for p, text in files.items():
        p.write_text(text)
    for name, group in report["scorers"].items():
        print(f"\n{name}")
        print(f"{'Scorer':<30}{'MAE':>7}{'95% CI':>16}{'Spearman':>10}{'<=20':>7}{'median':>8}{'>=95':>6}")
        for sc in group.values():
            print(f"{sc['label']:<30}{sc['mae']:7.2f}{'[%.1f, %.1f]' % tuple(sc['maeCI95']):>16}{sc['spearman']:10.3f}"
                  f"{sc['within20']:7.1%}{sc['median']:8.1f}{sc['atLeast95']:6d}")
    print("\nPrompt variants on reserved300 (raw MAE / rho -> calibrated MAE / rho)")
    for v, t in report["promptVariants"]["results"].items():
        print(f"{v:<12}{t['rawMae']:6.2f} {t['rawSpearman']:.3f} -> {t['calibratedMae']:5.2f} {t['calibratedSpearman']:.3f}")
    cb = report["claudeBlind"]
    print(f"\nBlind Claude ratings, {cb['pairs']} reserved pairs: " + ", ".join(f"{k} MAE {cb[k]['mae']:.2f} rho {cb[k]['spearman']:.3f}" for k in ["claude", "jev", "jevCal", "corrected", "llm"]))
    ro = report["reverseOrderConsistency"]
    print(f"{ro['observedPairs']} pairs in both orders, mean |forward - reverse| {ro['meanAbsoluteDifference']:.2f}")
    print(f"{report['pairs']} pairs; Jev confidence vs |error| Spearman {report['jevConfidenceVsError']:.3f}")


if __name__ == "__main__":
    main()
