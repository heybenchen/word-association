"""Download and verify the open model inputs, then build local model files."""

import argparse
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

INPUTS = {
    "glove.gz": (
        "https://github.com/piskvorky/gensim-data/releases/download/glove-wiki-gigaword-50/glove-wiki-gigaword-50.gz",
        "5c55f98957aa9fed8d2ac5fb1dcff57af3b23c5a3ee7af3f7945f8d49198eb24",
    ),
    "paragram.zip": (
        "https://raw.githubusercontent.com/nmrksic/counter-fitting/master/word_vectors/counter-fitted-vectors.txt.zip",
        "6f67f40c9b2e757695b3af2209bcd4393377962ca440dd4fad542937d01e7d56",
    ),
    "wordnet.zip": (
        "https://raw.githubusercontent.com/nltk/nltk_data/gh-pages/packages/corpora/wordnet.zip",
        "cbda5ea6eef7f36a97a43d4a75f85e07fccbb4f23657d27b4ccbc93e2646ab59",
    ),
    "numberbatch.gz": (
        "https://conceptnet.s3.amazonaws.com/downloads/2019/numberbatch/numberbatch-en-19.08.txt.gz",
        "90e57611eb71077ada9fd0b011fd0206de8ec13d035aced40b81b1a4d549c6a2",
    ),
    "simlex.zip": (
        "https://fh295.github.io/SimLex-999.zip",
        "30f40eb18f41b08b65dfbc328f473e8b69ba444b1c9d053c1adde2324fc76315",
    ),
}


def checksum(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def get_input(cache, name, url, digest):
    target = cache / name
    if target.is_file() and checksum(target) == digest:
        return target

    print(f"Downloading {name}", flush=True)
    fd, name_on_disk = tempfile.mkstemp(dir=cache)
    temporary = Path(name_on_disk)
    try:
        with os.fdopen(fd, "wb") as output:
            request = urllib.request.Request(url, headers={"User-Agent": "Word Distance model setup"})
            with urllib.request.urlopen(request, timeout=90) as response:
                shutil.copyfileobj(response, output)
        if checksum(temporary) != digest:
            raise RuntimeError(f"SHA-256 mismatch for {name}")
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=Path.home() / ".cache" / "word-distance")
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    files = {name: get_input(args.cache, name, *info) for name, info in INPUTS.items()}

    scripts = Path(__file__).resolve().parent
    dist = scripts.parent / "dist"
    subprocess.run([sys.executable, scripts / "prepare-model.py", files["glove.gz"], files["paragram.zip"],
                    files["wordnet.zip"], files["numberbatch.gz"]], check=True)
    subprocess.run([sys.executable, scripts / "prepare-benchmark.py", files["simlex.zip"]], check=True)
    subprocess.run([sys.executable, scripts / "relations.py", files["wordnet.zip"], files["simlex.zip"]], check=True)
    subprocess.run(["node", scripts / "test-model.mjs", "--write"], check=True)
    subprocess.run(["node", scripts / "compare-local-llm.mjs",
                    scripts.parent / "benchmark/local-llm-association-responses.jsonl", "--site"], check=True)
    if not all((dist / "data" / name).is_file()
               for name in ["sample-results.json", "association-results.json"]):
        raise RuntimeError("Benchmark results were not generated")


if __name__ == "__main__":
    main()
