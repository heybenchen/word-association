"""Select two reproducible, disjoint 100-pair samples from SimLex-999."""

import argparse
import csv
import hashlib
import io
import json
import zipfile
from pathlib import Path

GENERAL_EXAMPLES = {("hard", "difficult"), ("hard", "easy"), ("smart", "intelligent")}
NOUN_EXAMPLES = {
    ("dog", "cat"), ("sea", "ocean"), ("teacher", "instructor"),
    ("motor", "engine"), ("car", "horn"), ("cat", "lion"), ("car", "factory"),
}
BANDS = ["0–20", "20–40", "40–60", "60–80", "80–100"]
POSITIONS = {"N": "Noun", "V": "Verb", "A": "Adjective"}


def order(pair):
    # Fixed order independent of what either model predicts.
    return hashlib.sha256(("\0".join(pair) + "\0word-distance-v2").encode("utf-8")).digest()


def select(rows, name, description, quotas, anchors, used):
    groups = []
    for index, band in enumerate(BANDS):
        selected = []
        for pos, quota in quotas.items():
            pool = [pair for pair, (part, rating) in rows.items()
                    if part == pos and min(int(rating // 20), 4) == index and pair not in used]
            fixed = [pair for pair in pool if pair in anchors]
            remaining = sorted((pair for pair in pool if pair not in anchors), key=order)
            sampled = fixed + remaining[:quota - len(fixed)]
            if len(sampled) != quota:
                raise ValueError(f"Insufficient {pos} examples in {band}")
            selected.extend(sampled)
        used.update(selected)
        pairs = [{"words": pair, "pos": POSITIONS[rows[pair][0]], "human": rows[pair][1]}
                 for pair in sorted(selected, key=lambda pair: (pair not in anchors, -rows[pair][1], pair))]
        groups.append({"band": band, "pairs": pairs})
    return {"name": name, "description": description, "groups": groups}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("simlex", type=Path)
    args = parser.parse_args()
    with zipfile.ZipFile(args.simlex) as archive, archive.open("SimLex-999/SimLex-999.txt") as source:
        reader = csv.DictReader(io.TextIOWrapper(source, encoding="utf-8"), delimiter="\t")
        rows = {(row["word1"], row["word2"]): (row["POS"], round(float(row["SimLex999"]) * 10, 1))
                for row in reader}
    if len(rows) != 999 or not (GENERAL_EXAMPLES | NOUN_EXAMPLES) <= rows.keys():
        raise ValueError("Unexpected SimLex-999 dataset")

    used = set(NOUN_EXAMPLES)
    general = select(rows, "Mixed words", "40 noun pairs, 30 verb pairs, and 30 adjective pairs.",
                     {"N": 8, "V": 6, "A": 6}, GENERAL_EXAMPLES, used)
    used.difference_update(NOUN_EXAMPLES)
    nouns = select(rows, "Nouns only", "100 additional noun pairs, from unrelated nouns to close synonyms.",
                   {"N": 20}, NOUN_EXAMPLES, used)
    Path(__file__).with_name("benchmark-pairs.json").write_text(
        json.dumps([general, nouns], ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
