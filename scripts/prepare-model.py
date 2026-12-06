"""Package English vectors and WordNet meanings into browser-loadable shards."""

import argparse
import base64
import gzip
import json
import re
import string
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

TOKEN = re.compile(r"[a-z]+(?:[-'][a-z]+)*\Z")
DETACHMENTS = {
    "noun": [("s", ""), ("ses", "s"), ("xes", "x"), ("zes", "z"),
             ("ches", "ch"), ("shes", "sh"), ("men", "man"), ("ies", "y")],
    "verb": [("s", ""), ("ies", "y"), ("es", "e"), ("es", ""),
             ("ed", "e"), ("ed", ""), ("ing", "e"), ("ing", "")],
    "adj": [("er", ""), ("est", ""), ("er", "e"), ("est", "e")],
    "adv": [],
}
SHARDS_PER_LETTER = 4
# WordNet mainly indexes content words. Keep common English function words too.
FUNCTION_WORDS = """
a about above across after against all along am among an and any are as at
be because been before being below between both but by can cannot could dare
did do does doing done down during each either else enough even every except
for from had has have having he her here hers herself him himself his how i if
in into is it its itself less let many may me might mine more most much must
my myself near neither no nor not nothing now of off on once one only or other
ought our ours ourselves out over own past per rather same shall she should
since so some such than that the their theirs them themselves then there these
they this those though through throughout thus till to together toward towards
under until up upon us very via was we well were what whatever when where
whether which while who whoever whom whose why will with within without would
yet you your yours yourself yourselves
"""


def english_words(wordnet):
    words = set(FUNCTION_WORDS.split())
    with zipfile.ZipFile(wordnet) as archive:
        for part, rules in DETACHMENTS.items():
            with archive.open(f"wordnet/{part}.exc") as data:
                words.update(wordnet_tokens(data))
            with archive.open(f"wordnet/index.{part}") as data:
                for word in wordnet_tokens(data):
                    words.add(word)
                    # Reverse WordNet's Morphy rules. The model still needs to
                    # contain the inflected form as its own vector.
                    for suffix, ending in rules:
                        if word.endswith(ending):
                            words.add(word[:len(word) - len(ending)] + suffix)
    return words


def wordnet_tokens(data):
    for line in data:
        if line.strip() and not line.startswith(b" "):
            word = line.split(maxsplit=1)[0].decode("ascii")
            if TOKEN.fullmatch(word):
                yield word


def shared_senses(archive, words):
    """Use an unambiguous, most-attested sense across parts of speech."""
    positions = {"1": "n", "2": "v", "3": "a", "4": "r", "5": "a"}
    attested = defaultdict(list)
    with archive.open("wordnet/index.sense") as source:
        for line in source:
            key, offset, _, count = line.decode("ascii").split()
            word, kind = key.split("%", 1)
            if word in words and int(count) > 0:
                attested[word].append((int(count), positions[kind[0]] + offset))

    top_senses = {}
    for word, senses in attested.items():
        ranked = sorted(senses, reverse=True)
        if len(ranked) == 1 or ranked[0][0] > ranked[1][0]:
            top_senses[word] = ranked[0][1]

    usage = Counter(top_senses.values())
    glosses = {}
    for part, position in zip(("noun", "verb", "adj", "adv"), "nvar"):
        with archive.open(f"wordnet/data.{part}") as source:
            for line in source:
                if line.startswith(b" "):
                    continue
                entry = line.decode("ascii")
                key = position + entry[:8]
                if usage[key] > 1:
                    glosses[key] = entry.split("|", 1)[1].split(';"', 1)[0].split('; "', 1)[0].strip()
    return {word: [key, glosses[key]] for word, key in top_senses.items() if key in glosses}


def model_rows(source, allowed, dimensions):
    for line in source:
        word, _, values = line.partition(b" ")
        if word.decode("utf-8") in allowed:
            components = values.split()
            if len(components) == dimensions:
                yield word.decode("utf-8"), quantize(components)


def quantize(components):
    vector = [float(component) for component in components]
    max_magnitude = max(map(abs, vector))
    # Cosine is scale invariant, so each vector can use its full signed byte range.
    packed = bytes(round(component / max_magnitude * 127) + 128 for component in vector)
    return base64.b64encode(packed).decode("ascii")


def write_shards(out, entries):
    shards = {f"{letter}{bucket}": {} for letter in string.ascii_lowercase
              for bucket in range(SHARDS_PER_LETTER)}
    for word, entry in entries:
        bucket = sum(map(ord, word)) % SHARDS_PER_LETTER
        shards[f"{word[0]}{bucket}"][word] = entry
    out.mkdir(parents=True, exist_ok=True)
    for key, shard in shards.items():
        (out / f"{key}.json").write_text(json.dumps(shard, separators=(",", ":"), sort_keys=True) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("glove", type=Path, help="gzip-compressed 50-dimensional GloVe text")
    parser.add_argument("paragram", type=Path, help="counter-fitted Paragram vectors zip")
    parser.add_argument("wordnet", type=Path, help="WordNet 3.0 corpus zip")
    parser.add_argument("numberbatch", type=Path, help="English ConceptNet Numberbatch gzip")
    args = parser.parse_args()

    allowed = english_words(args.wordnet)
    with gzip.open(args.glove, mode="rb") as model:
        glove = dict(model_rows(model, allowed, 50))
    with zipfile.ZipFile(args.paragram) as vectors, vectors.open("counter-fitted-vectors.txt") as model:
        paragram = dict(model_rows(model, allowed, 300))
    if len(glove) < 50_000 or len(paragram) < 20_000:
        parser.error(f"Unexpected vocabulary sizes: {len(glove):,} GloVe, {len(paragram):,} Paragram")

    words = glove.keys() | paragram.keys()
    with zipfile.ZipFile(args.wordnet) as archive:
        synonyms = shared_senses(archive, words)
        license_text = archive.read("wordnet/LICENSE")
    dist = Path(__file__).resolve().parents[1] / "dist"
    out = dist / "data"
    entries = ((word, [paragram.get(word), glove.get(word), synonyms.get(word)]) for word in words)
    write_shards(out, entries)
    for letter in string.ascii_lowercase:
        (out / f"{letter}.json").unlink(missing_ok=True)
    with gzip.open(args.numberbatch, mode="rb") as model:
        context = dict(model_rows(model, words, 300))
    if len(context) < 30_000:
        parser.error(f"Unexpected Numberbatch vocabulary size: {len(context):,}")
    write_shards(out / "context", context.items())
    (out / "model.json").write_text(json.dumps({
        "vocabulary": len(words),
        "paragram": len(paragram),
        "glove": len(glove),
        "context": len(context),
        "sharedSenseWords": len(synonyms),
    }) + "\n")
    (dist / "wordnet-license.txt").write_bytes(license_text)
    print(f"Packaged {len(words):,} English words ({len(paragram):,} Paragram, {len(glove):,} GloVe)")


if __name__ == "__main__":
    main()
