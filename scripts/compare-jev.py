#!/usr/bin/env python3
"""Compare Jev 0-100 association scores with the other scorers.

Joins benchmark/jev-association-responses.jsonl with the per-pair results of
the previous game rule, the corrected game rule and local Qwen3-8B, then writes
benchmark/jev-association-results.csv, -controls.csv and -report.json.
All scorers are compared on exactly the pairs Jev scored, against the
assistant reference ratings. Pass --check to verify the saved files instead.
"""
import csv, json, pathlib, random, statistics, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
B = ROOT / "benchmark"
SCORERS = {"previous": "Previous game rule", "corrected": "Corrected game rule",
           "llm": "Local Qwen3-8B", "jev": "Jev"}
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


def bootstrap(rows, key, fn, n=2000):
    rng = random.Random(7)
    vals = sorted(fn([rows[rng.randrange(len(rows))] for _ in rows], key) for _ in range(n))
    return [vals[int(0.025 * n)], vals[int(0.975 * n) - 1]]


def build():
    jev = {(j["first"], j["second"]): j for j in map(json.loads, (B / "jev-association-responses.jsonl").read_text().splitlines())}
    rows = []
    for r in csv.DictReader(open(B / "local-llm-association-results.csv")):
        j = jev.get((r["first"], r["second"]))
        if j:
            rows.append({"first": r["first"], "second": r["second"], "reference": float(r["reference"]),
                         "split": r["split"], "previous": float(r["previous"]), "corrected": float(r["corrected"]),
                         "llm": float(r["llm"]), "jev": j["score"], "jevConfidence": j["confidence"]})
    assert len(rows) == len(jev), "every Jev pair must have comparison scores"
    ref = [r["reference"] for r in rows]

    def m_mae(rs, k):
        return mae([r[k] for r in rs], [r["reference"] for r in rs])

    def m_rho(rs, k):
        return spearman([r[k] for r in rs], [r["reference"] for r in rs])

    scorers = {}
    for k, label in SCORERS.items():
        xs = [r[k] for r in rows]
        bands = []
        for lo, hi in BANDS:
            sub = [r for r in rows if lo <= r["reference"] < hi]
            bands.append({"band": f"{lo}-{min(hi, 100)}", "pairs": len(sub),
                          "mae": m_mae(sub, k) if sub else None,
                          "meanBias": statistics.fmean(r[k] - r["reference"] for r in sub) if sub else None})
        scorers[k] = {"label": label, "mae": m_mae(rows, k), "maeCI95": bootstrap(rows, k, m_mae),
                      "spearman": m_rho(rows, k), "spearmanCI95": bootstrap(rows, k, m_rho),
                      "pearson": pearson(xs, ref), "within20": sum(abs(x - y) <= 20 for x, y in zip(xs, ref)) / len(rows),
                      "mean": statistics.fmean(xs), "median": statistics.median(xs),
                      "atLeast95": sum(x >= 95 for x in xs), "bands": bands}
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
        "sample": "Reserved (test) split of the assistant reference, stratified by reference band, plus cat/lion, rain/umbrella and violin/volcano.",
        "pairs": len(rows),
        "scorers": scorers,
        "spearmanMatrix": matrix,
        "jevConfidenceVsError": spearman([r["jevConfidence"] for r in rows], errs),
        "controls": controls,
    }
    return rows, report


def write_csv(rows):
    import io
    out = io.StringIO()
    w = csv.DictWriter(out, ["first", "second", "reference", "split", "previous", "corrected", "llm", "jev", "jevConfidence"],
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
    print(f"{'Scorer':<22}{'MAE':>7}{'95% CI':>16}{'Spearman':>10}{'<=20':>7}{'median':>8}{'>=95':>6}")
    for s in report["scorers"].values():
        print(f"{s['label']:<22}{s['mae']:7.2f}{'[%.1f, %.1f]' % tuple(s['maeCI95']):>16}{s['spearman']:10.3f}"
              f"{s['within20']:7.1%}{s['median']:8.1f}{s['atLeast95']:6d}")
    print(f"{report['pairs']} pairs; Jev confidence vs |error| Spearman {report['jevConfidenceVsError']:.3f}")


if __name__ == "__main__":
    main()
