"""Build the site's noun list from WordNet 3.0.

The page uses this list to check that both words are English nouns and to say when two
words share their most common meaning. Scores come from Jev, so no word vectors are needed.
The output in dist/lexicon is committed: run this only to rebuild it.

    python3 scripts/build-lexicon.py [--cache DIR]
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import tempfile
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

WORDNET_URL = "https://raw.githubusercontent.com/nltk/nltk_data/gh-pages/packages/corpora/wordnet.zip"
WORDNET_SHA256 = "cbda5ea6eef7f36a97a43d4a75f85e07fccbb4f23657d27b4ccbc93e2646ab59"
WORD = re.compile(r"[a-z]+")
ROOT = Path(__file__).resolve().parent.parent


def checksum(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def wordnet_zip(cache):
    cache.mkdir(parents=True, exist_ok=True)
    target = cache / "wordnet.zip"
    if target.is_file() and checksum(target) == WORDNET_SHA256:
        return target
    print("Downloading WordNet 3.0", flush=True)
    fd, name = tempfile.mkstemp(dir=cache)
    temporary = Path(name)
    try:
        with os.fdopen(fd, "wb") as output:
            request = urllib.request.Request(WORDNET_URL, headers={"User-Agent": "Word Distance lexicon build"})
            with urllib.request.urlopen(request, timeout=90) as response:
                shutil.copyfileobj(response, output)
        if checksum(temporary) != WORDNET_SHA256:
            raise RuntimeError("SHA-256 mismatch for wordnet.zip")
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
    return target


def lines(archive, name):
    with archive.open(f"wordnet/{name}") as source:
        for raw in source:
            line = raw.decode("utf-8")
            if not line.startswith(" "):
                yield line


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--cache", type=Path, default=Path.home() / ".cache" / "word-distance")
    args = parser.parse_args()

    with zipfile.ZipFile(wordnet_zip(args.cache)) as archive:
        # WordNet lists each noun's senses most frequent first, so the first is its usual meaning.
        first_sense = {}
        for line in lines(archive, "index.noun"):
            fields = line.split()
            word = fields[0]
            if WORD.fullmatch(word):
                pointer_count = int(fields[3])
                first_sense[word] = fields[6 + pointer_count]

        sharers = defaultdict(list)
        for word, offset in first_sense.items():
            sharers[offset].append(word)
        shared = {word: offset for word, offset in first_sense.items() if len(sharers[offset]) > 1}

        wanted = set(shared.values())
        glosses = {}
        for line in lines(archive, "data.noun"):
            offset = line[:8]
            if offset in wanted:
                gloss = line.split("|", 1)[1].strip().split(";")[0].strip()
                glosses[offset] = gloss

        # Irregular plurals such as geese -> goose; regular ones are undone in the browser.
        plurals = {}
        for line in lines(archive, "noun.exc"):
            inflected, *bases = line.split()
            base = next((b for b in bases if b in first_sense), None)
            if WORD.fullmatch(inflected) and base and inflected not in first_sense:
                plurals[inflected] = base

        license_text = archive.read("wordnet/LICENSE")

    shards = defaultdict(lambda: {"nouns": [], "senses": {}, "glosses": {}, "plurals": {}})
    for word in sorted(first_sense):
        shard = shards[word[0]]
        shard["nouns"].append(word)
        if word in shared:
            offset = shared[word]
            shard["senses"][word] = offset
            shard["glosses"][offset] = glosses[offset]
    for inflected, base in sorted(plurals.items()):
        shards[inflected[0]]["plurals"][inflected] = base

    output = ROOT / "dist" / "lexicon"
    if output.exists():
        shutil.rmtree(output)
    output.mkdir(parents=True)
    for letter, shard in sorted(shards.items()):
        shard["nouns"] = " ".join(shard["nouns"])
        (output / f"{letter}.json").write_text(json.dumps(shard, separators=(",", ":"), sort_keys=True) + "\n")
    (ROOT / "dist" / "wordnet-license.txt").write_bytes(license_text)

    size = sum(path.stat().st_size for path in output.iterdir())
    print(f"{len(first_sense)} nouns, {len(shared)} with a shared meaning, "
          f"{len(plurals)} irregular plurals, {len(shards)} files, {size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
