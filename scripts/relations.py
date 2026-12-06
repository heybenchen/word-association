import csv, hashlib, io, json, re, sys, zipfile
from pathlib import Path
from collections import defaultdict, deque
from functools import cache

root = Path(__file__).resolve().parents[1]
data = root / "dist/data"
graph = {}
opposites = defaultdict(set)
with zipfile.ZipFile(sys.argv[1]) as archive:
    for part, prefix in zip(["noun","verb","adj","adv"], "nvar"):
        for raw in archive.open("wordnet/data." + part):
            if raw.startswith(b" "):
                continue
            entry, gloss = raw.decode().split("|", 1)
            fields = entry.split()
            key = prefix + fields[0]
            end = 4 + 2 * int(fields[3],16)
            names = [w.split("(")[0].lower() for w in fields[4:end:2]]
            parents = []
            for i in range(end+1,end+1+4*int(fields[end]),4):
                relation, offset, pos, indexes = fields[i:i+4]
                if relation in ("@", "@i"):
                    parents.append(pos+offset)
                if relation == "!":
                    opposites[key].add(pos+offset)
            terms = sorted(set(re.findall("[a-z]{4,}",gloss.split('; "')[0].lower())) - set("that with from this have into which used something someone especially usually often other".split()))
            graph[key] = (names,parents,terms)
    senses = defaultdict(list)
    noun_counts = defaultdict(int)
    noun_senses = defaultdict(list)
    plural_bases = defaultdict(set)
    for raw in archive.open("wordnet/noun.exc"):
        plural, *bases = raw.decode().split()
        plural_bases[plural].update(bases)
    for raw in archive.open("wordnet/index.sense"):
        token, offset, rank, count = raw.decode().split()
        word, kind = token.split("%",1)
        if kind.startswith("1:"):
            noun_counts[word] += int(count)
            noun_senses[word].append((int(rank), -int(count), "n" + offset))
        if int(rank) <= 2:
            senses[word].append((-int(count),int(rank),"nvar a".replace(" ","")[int(kind[0])-1]+offset))
# Regular plural spellings and WordNet's exceptional forms. Only accept forms
# with their own embedding. Prefer the count for an explicitly indexed noun.
for lemma in noun_counts:
    if lemma.endswith(("s", "x", "z", "ch", "sh")):
        plural = lemma + "es"
    elif len(lemma) > 1 and lemma.endswith("y") and lemma[-2] not in "aeiou":
        plural = lemma[:-1] + "ies"
    else:
        plural = lemma + "s"
    plural_bases[plural].add(lemma)

@cache
def noun_depth(key):
    parents = graph[key][1]
    return 1 + max((noun_depth(parent) for parent in parents), default=0)


@cache
def noun_ancestors(key):
    distances = {key: 0}
    pending = deque([key])
    while pending:
        current = pending.popleft()
        for parent in graph[current][1]:
            if parent not in distances:
                distances[parent] = distances[current] + 1
                pending.append(parent)
    return [[ancestor, distance, noun_depth(ancestor)]
            for ancestor, distance in sorted(distances.items())]


def taxonomy(word):
    candidates = noun_senses.get(word, [])
    if not candidates:
        bases = plural_bases.get(word, set())
        base = min(bases, key=lambda base: (-noun_counts.get(base, 0), base), default="")
        candidates = noun_senses.get(base, [])
    # Retain noun senses independently of the mixed part-of-speech shortlist.
    # Usage counts let the scorer distinguish common and secondary meanings.
    selected = sorted(candidates)
    return [[key, noun_depth(key), -negative_count, noun_ancestors(key)]
            for rank, negative_count, key in selected]


for path in data.glob("?[0-3].json"):
    shard = json.loads(path.read_text())
    for word, entry in shard.items():
        features = []
        for _,rank,key in sorted(senses[word])[:3]:
            names,parents,terms = graph[key]
            features.append([key,parents,sorted(opposites[key]),terms])
        count = noun_counts.get(word)
        if count is None:
            count = max((noun_counts[base] for base in plural_bases.get(word, ())
                         if base in noun_counts), default=None)
        entry[3:] = [features, count, taxonomy(word)]
    path.write_text(json.dumps(shard,separators=(",",":"))+"\n")

def pair(words):
    return tuple(sorted(words))
tests = json.loads((root/"scripts/benchmark-pairs.json").read_text())
excluded = {pair(row["words"]) for group in tests for band in group["groups"] for row in band["pairs"]}
with zipfile.ZipFile(sys.argv[2]) as archive:
    rows = csv.DictReader(io.TextIOWrapper(archive.open("SimLex-999/SimLex-999.txt")),delimiter="\t")
    source_rows = list(rows)
    remaining = {pair([r["word1"],r["word2"]]):float(r["SimLex999"])*10 for r in source_rows if pair([r["word1"],r["word2"]]) not in excluded}
    noun_pairs = {pair([r["word1"], r["word2"]]) for r in source_rows if r["POS"] == "N"}
ordered = sorted(remaining,key=lambda words:hashlib.sha256(" ".join(words).encode()).digest())
(root/"scripts/calibration.json").write_text(json.dumps([[*words,remaining[words]] for words in ordered])+"\n")
(root/"scripts/noun-calibration.json").write_text(json.dumps([
    [*words, remaining[words], "test" if index < 150 else "train"]
    for index, words in enumerate(ordered) if words in noun_pairs
]) + "\n")
