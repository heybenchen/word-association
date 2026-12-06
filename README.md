# Word Distance

A static app that compares two English words. It shows meaning similarity and contextual relatedness out of 100. Both scores are calculated in the browser with open models.

## Run locally

Use Node.js 22 or later and Python 3.11 or later. Run `npm run setup` if the model files in `dist/data` are missing. Setup downloads and verifies about 450 MB of upstream inputs once, then packages the English vocabulary and regenerates the displayed benchmark. No npm dependencies are required.

Serve `dist` with `python3 -m http.server 8000 --directory dist` and open <http://localhost:8000> to use the UI.

## Run tests without a browser

| Command | Output |
| --- | --- |
| `npm test` | Checks scoring, input validation, fallback paths, and reproducible benchmark results. Reports each test set’s average error, rank correlation, and largest misses. |
| `npm run --silent benchmark > benchmark.json` | Writes machine-readable scores, human ratings, diagnostics, and metrics for all test pairs. Capture output before and after a scoring change to compare. |
| `npm run benchmark:refresh` | Regenerates the results shown in the app. |
| `npm run benchmark:check` | Verifies the checked-in app results match the current scoring code. |

The suite imports `dist/similarity.mjs`, the same module as the app, and reads the shipped model files from disk. It scores 100 mixed SimLex-999 pairs (40 nouns, 30 verbs, and 30 adjectives), 100 additional noun pairs, and 20 illustrative contextual-relatedness probes. Both meaning test sets contain 20 pairs from each of five human-rating bands. They include a few explicit examples and use a stable hash to sample the rest without looking at model scores. `scripts/prepare-benchmark.py` records the sampling procedure. The two sets are disjoint. Paragram was previously evaluated on SimLex-999, so these comparisons are benchmark results. Human ratings were multiplied by 10 and treated as a reference on the app’s 0–100 scale.

## Scoring

Both scores start with cosine similarity between two embeddings. They use `100 × max(0, cosine)` and display one decimal place. Word vectors are quantized to 8-bit with a per-vector scale. Scaling cancels in the cosine formula, although rounding can slightly change the result.

- **Meaning similarity.** Use counter-fitted Paragram (300 dimensions) for words with vectors in that model. If either word lacks a Paragram vector, use GloVe (50 dimensions) when both words have GloVe vectors. WordNet assigns a minimum of 92 when the two words share the same uniquely most-attested sense. This is an explicit scoring rule rather than a probability. Identical supported words score 100.
- **Contextual relatedness.** Use English ConceptNet Numberbatch 19.08 (300 dimensions) to capture everyday associations. Relatedness is unavailable when either word lacks a Numberbatch vector. This score uses its own embeddings and does not alter the meaning score.

The supported vocabulary draws from WordNet and common English function words. WordNet’s Morphy rules and exception lists admit inflections with their own model vectors. The app accepts one case-insensitive word per field. Some spellings appear in multiple languages.

## Sources

- [Mrkšić et al., Counter-fitting Word Vectors to Linguistic Constraints](https://aclanthology.org/N16-1018/) and their [released Paragram vectors](https://github.com/nmrksic/counter-fitting), distributed with the [Apache 2.0 license](dist/paragram-license.txt).
- [Pennington, Socher and Manning, GloVe](https://nlp.stanford.edu/projects/glove/), provided under the [Public Domain Dedication and License](https://opendatacommons.org/licenses/pddl/).
- [Princeton WordNet 3.0](https://wordnet.princeton.edu/), [Morphy](https://wordnet.princeton.edu/documentation/morphy7wn), and the bundled [WordNet license](dist/wordnet-license.txt).
- [ConceptNet Numberbatch 19.08](https://github.com/commonsense/conceptnet-numberbatch) by Luminoso Technologies, Inc. The [derived relatedness vectors](dist/numberbatch-license.txt) are provided under CC BY-SA 4.0.
- [Hill, Reichart and Korhonen, SimLex-999](https://aclanthology.org/J15-4004/), the source of the human ratings.

## Calibration and game scoring

Run `npm run tune` to refit the meaning weights, then `npm run benchmark:refresh` and `npm test`. The deterministic coordinate search minimizes mean absolute error on 648 SimLex pairs. It reserves 150 pairs for evaluation and excludes both displayed sets. Reversed duplicates are collapsed. These splits test the calibration layer only. The original embeddings were developed using SimLex.

The fitted model combines three vector scores with WordNet relations and definition token overlap for up to three senses. The primary synonym minimum still applies. GloVe-only pairs retain their fallback. The independent game heuristic in dist/combine.mjs combines meaning and association with editable English clue links. Its weights and thresholds are local design choices inspired by the [Hidden Word description](https://www.puzzlthink.com/en/hidden-word).
