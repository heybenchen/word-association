# Word Distance

Word Distance is a noun association game. Enter two nouns to see their game connection score, meaning similarity and contextual relatedness. All three scores are calculated in the browser.

## Run locally

Use Node.js 22 or later and Python 3.11 or later. Run `npm run setup` on first use. This generates model shards with noun metadata. Setup downloads and verifies about 450 MB of upstream inputs once, then packages the English vocabulary and regenerates the displayed benchmark. No npm dependencies are required.

Serve `dist` with `python3 -m http.server 3000 --directory dist` and open <http://localhost:3000> to use the UI.

## Run tests without a browser

| Command | Output |
| --- | --- |
| `npm test` | Checks scoring, input validation, fallback paths, and reproducible benchmark results. Reports each test set’s average error, rank correlation, and largest misses. |
| `npm run --silent benchmark > benchmark.json` | Writes machine-readable scores, human ratings, diagnostics, and metrics for all test pairs. Capture output before and after a scoring change to compare. |
| `npm run benchmark:refresh` | Regenerates the results shown in the app. |
| `npm run benchmark:check` | Verifies the checked-in app results match the current scoring code. |

The suite imports `dist/similarity.mjs`, the same module as the app, and reads the shipped model files from disk. It scores 100 mixed SimLex-999 pairs (40 nouns, 30 verbs, and 30 adjectives), 100 additional noun pairs, and 20 illustrative contextual-relatedness probes. Both offline meaning test sets contain 20 pairs from each of five human-rating bands. They include a few explicit examples and use a stable hash to sample the rest without looking at model scores. `scripts/prepare-benchmark.py` records the sampling procedure. The two sets are disjoint. Paragram was previously evaluated on SimLex-999, so these comparisons are benchmark results. Human ratings were multiplied by 10 and treated as a reference on the app’s 0–100 scale.

## Scoring

Meaning similarity and contextual relatedness start with cosine similarity between two embeddings. They use `100 × max(0, cosine)` and display one decimal place. Word vectors are quantized to 8-bit with a per-vector scale. Scaling cancels in the cosine formula, although rounding can slightly change the result.

- **Meaning similarity.** Use counter-fitted Paragram (300 dimensions) for words with vectors in that model. If either word lacks a Paragram vector, use GloVe (50 dimensions) when both words have GloVe vectors. WordNet assigns a minimum of 92 when the two words share the same uniquely most-attested sense. This is an explicit scoring rule rather than a probability. Identical supported words score 100.
- **Contextual relatedness.** Use English ConceptNet Numberbatch 19.08 (300 dimensions) to capture everyday associations. Relatedness is unavailable when either word lacks a Numberbatch vector. This score uses its own embeddings and does not alter the meaning score.

The game accepts single English words with a WordNet noun sense, including supported plural forms with their own vectors. Words such as *paint* qualify through their noun sense. The offline meaning benchmark also includes verbs and adjectives.

## Sources

- [Mrkšić et al., Counter-fitting Word Vectors to Linguistic Constraints](https://aclanthology.org/N16-1018/) and their [released Paragram vectors](https://github.com/nmrksic/counter-fitting), distributed with the [Apache 2.0 license](dist/paragram-license.txt).
- [Pennington, Socher and Manning, GloVe](https://nlp.stanford.edu/projects/glove/), provided under the [Public Domain Dedication and License](https://opendatacommons.org/licenses/pddl/).
- [Princeton WordNet 3.0](https://wordnet.princeton.edu/), [Morphy](https://wordnet.princeton.edu/documentation/morphy7wn), and the bundled [WordNet license](dist/wordnet-license.txt).
- [ConceptNet Numberbatch 19.08](https://github.com/commonsense/conceptnet-numberbatch) by Luminoso Technologies, Inc. The [derived relatedness vectors](dist/numberbatch-license.txt) are provided under CC BY-SA 4.0.
- [Hill, Reichart and Korhonen, SimLex-999](https://aclanthology.org/J15-4004/), the source of the human ratings.

## Game scoring

The game connection score blends 35% meaning similarity with 65% association strength. The association signal is a logistic fit of meaning, Numberbatch relatedness, GloVe similarity and WordNet noun hierarchy features. The meaning score, a context blend of 25% meaning plus 75% relatedness, and a curated clue minimum of 75 act as lower bounds. Only the same normalized noun earns 100; distinct nouns are capped at 99. Scores are symmetric. The 35/65 balance is a design choice that keeps the top of the scale for near-identical words.

- **Meaning weights.** `npm run tune` refits the general meaning blend on 648 SimLex-999 pairs, holding out 150. `npm run tune:nouns` refits the noun model, which adds every WordNet noun sense, hypernym paths, Wu–Palmer similarity and ancestor relations. On the displayed 100-noun set it scores mean absolute error 11.46 and Spearman 0.832. Run `npm run benchmark:refresh` and `npm test` after either.
- **Connection weights.** `npm run association:fit` refits the association signal on 681 pairs of the assistant reference below.

## Benchmarks

| Benchmark | Command | Current result |
| --- | --- | --- |
| Assistant association reference: 1,000 pairs rated 0–100 for “how associated are the words X and Y”; 300 pairs from 30 cues held out | `npm run association:benchmark` | Game error 15.63 on the held-out pairs, 78.3% within 20 points |
| USF free association norms: within-cue ranking of 1,987 held-out noun pairs by observed response rate | `npm run game:benchmark` | Game orders 64.3% of 1,707 target pairs correctly |
| Jev on the assistant reference: one typed score question per pair | `npm run association:compare-jev` | Raw error 8.32, Spearman 0.873; with 20 examples and a calibration curve, error 2.96, Spearman 0.902 |
| Jev on 1,000 Claude-rated pairs: fitting Jev to another rater’s scale | `npm run association:claude-jev -- compare` | Held-out error 5.18, Spearman 0.907 |

The [assistant reference](benchmark/assistant-association.csv) was written and checksum-recorded before the game was scored on it ([prompt and provenance](benchmark/assistant-association.json)). Its ratings are subjective and often give everyday associations 95–99, which the game deliberately does not, so agreement with it measures prompt-following rather than game feel. [Per-pair results](benchmark/assistant-association-results.csv) · [Report](benchmark/assistant-association-report.json).

The [USF sample](benchmark/usf-nouns.csv) comes from Nelson, McEvoy and Schreiber’s University of South Florida free association norms ([mirror and citation](https://github.com/teonbrooks/free_association/tree/ae69057740258e9514f7fac9681976151b601e41)). Cue and target words are split by SHA-256 so that held-out words are unseen. `npm run game:sample` regenerates it from the checksum-verified source.

[Jev](https://typesafe.ai) answers typed questions with probabilities instead of generating text. Each pair is one score question, “On a scale of 0-100 how associated are the words X and Y?”, with ten levels (0, 11 … 100), the most the API accepts. The score is the expected level rescaled to 0–100. The website’s comparison table shows these raw Jev ratings beside the game score. To match the reference itself, use the examples prompt plus the calibration curve in the [report](benchmark/jev-association-report.json). [Per-pair results](benchmark/jev-association-results.csv) · [Raw answers](benchmark/jev-association-responses.jsonl). The Jev scripts read the key from `TYPESAFE_API_KEY` and skip pairs already saved.

```sh
TYPESAFE_API_KEY=... npm run association:jev -- benchmark/jev-association-responses.jsonl
TYPESAFE_API_KEY=... npm run association:jev -- benchmark/jev-association-examples.jsonl --variant examples
TYPESAFE_API_KEY=... npm run association:jev -- benchmark/jev-association-controls.jsonl --controls
npm run association:compare-jev -- --check
TYPESAFE_API_KEY=... npm run association:claude-jev -- run
npm run association:claude-jev -- compare --check
```

## Experiment log

[docs/experiments.md](docs/experiments.md) records every scorer and experiment tried, including retired ones: the previous game rule, an experimental response-frequency model, local DeepSeek 1.5B and Qwen3-8B baselines, Jev prompt variants, a blind check of Claude against the reference, and the full Claude-ratings study. Saved outputs of retired approaches are in [benchmark/archive](benchmark/archive/).

## Deployment

Vercel builds with Node.js 24 and deploys the `main` branch of the connected GitHub repository to production at <https://worddistance.vercel.app> and creates previews for other branches. The root-level `vercel.json` sets the build command and publishes `dist`. The build downloads checksum-verified model inputs, generates the browser shards and benchmark data, and runs the test suite. The initial build downloads about 450 MB.
