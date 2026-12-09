# Word Distance

Word Distance is a noun association game. Enter two nouns to see how closely they are connected, scored 0–100 by [Jev](https://typesafe.ai). The browser checks that both words are English nouns; a small server route asks Jev for the score so the API key never reaches the browser.

## Run locally

Use Node.js 22 or later and Python 3.11 or later. Run `npm run setup` on first use. This generates model shards with noun metadata. Setup downloads and verifies about 450 MB of upstream inputs once, then packages the English vocabulary and regenerates the displayed benchmark. No npm dependencies are required.

Run `TYPESAFE_API_KEY=... npm run dev` and open <http://localhost:3000>. The dev server serves `dist` and the `/api/score` route, as Vercel does. Without a key, the page loads and validates words but reports that scoring is not configured.

## Run tests without a browser

| Command | Output |
| --- | --- |
| `npm test` | Checks the game score rule, the API route (with Jev mocked), noun validation, fallback paths, and reproducible benchmark results. Reports each test set’s average error, rank correlation, and largest misses. |
| `npm run --silent benchmark > benchmark.json` | Writes machine-readable scores, human ratings, diagnostics, and metrics for all test pairs. Capture output before and after a scoring change to compare. |
| `npm run benchmark:refresh` | Regenerates the results shown in the app. |
| `npm run benchmark:check` | Verifies the checked-in app results match the current scoring code. |

The suite imports `dist/similarity.mjs`, the same module as the app, and reads the shipped model files from disk. It scores 100 mixed SimLex-999 pairs (40 nouns, 30 verbs, and 30 adjectives), 100 additional noun pairs, and 20 illustrative contextual-relatedness probes. Both offline meaning test sets contain 20 pairs from each of five human-rating bands. They include a few explicit examples and use a stable hash to sample the rest without looking at model scores. `scripts/prepare-benchmark.py` records the sampling procedure. The two sets are disjoint. Paragram was previously evaluated on SimLex-999, so these comparisons are benchmark results. Human ratings were multiplied by 10 and treated as a reference on the app’s 0–100 scale.

## Game scoring

`api/score.mjs` answers `GET /api/score?first=X&second=Y`. It asks Jev one score question per word order, “On a scale of 0-100 how associated are the words X and Y?”, with ten levels (0, 11 … 100), the most the API accepts. Each answer is Jev’s expected level rescaled to 0–100. The game score is the mean of both orders rounded to the nearest 0.5, so it is symmetric. Different words are capped at 99, and the same normalized noun scores 100 without calling Jev. Responses are cached by Vercel’s CDN for a day. The route reads the key from the `TYPESAFE_API_KEY` environment variable.

The browser model in `dist/similarity.mjs` checks the words before any call. The game accepts single English words with a WordNet noun sense, including supported plural forms with their own vectors. Words such as *paint* qualify through their noun sense. WordNet also supplies the shared-meaning note when both nouns share the same uniquely most-attested sense.

The same model still computes meaning similarity (counter-fitted Paragram with a GloVe fallback and WordNet features) and contextual relatedness (ConceptNet Numberbatch). They are no longer part of the game score. `npm test` benchmarks them on SimLex-999, and `npm run tune` and `npm run tune:nouns` refit them.

## Sources

- [Mrkšić et al., Counter-fitting Word Vectors to Linguistic Constraints](https://aclanthology.org/N16-1018/) and their [released Paragram vectors](https://github.com/nmrksic/counter-fitting), distributed with the [Apache 2.0 license](dist/paragram-license.txt).
- [Pennington, Socher and Manning, GloVe](https://nlp.stanford.edu/projects/glove/), provided under the [Public Domain Dedication and License](https://opendatacommons.org/licenses/pddl/).
- [Princeton WordNet 3.0](https://wordnet.princeton.edu/), [Morphy](https://wordnet.princeton.edu/documentation/morphy7wn), and the bundled [WordNet license](dist/wordnet-license.txt).
- [ConceptNet Numberbatch 19.08](https://github.com/commonsense/conceptnet-numberbatch) by Luminoso Technologies, Inc. The [derived relatedness vectors](dist/numberbatch-license.txt) are provided under CC BY-SA 4.0.
- [Hill, Reichart and Korhonen, SimLex-999](https://aclanthology.org/J15-4004/), the source of the human ratings.

## Benchmarks

| Benchmark | Command | Current result |
| --- | --- | --- |
| Assistant association reference: 1,000 pairs rated 0–100 for “how associated are the words X and Y”; 300 pairs from 30 cues held out | `npm run association:benchmark` | Game error 8.91 on the held-out pairs, 97.3% within 20 points (the retired embedding blend: 15.63, 78.3%) |
| USF free association norms: within-cue ranking of 1,987 held-out noun pairs by observed response rate | `npm run game:benchmark` | Game orders 66.6% of 1,715 target pairs correctly (the retired embedding blend: 64.3%) |
| Jev on the assistant reference: one typed score question per pair | `npm run association:compare-jev` | Raw error 8.32, Spearman 0.873; with 20 examples and a calibration curve, error 2.96, Spearman 0.902 |
| Jev on 1,000 Claude-rated pairs: fitting Jev to another rater’s scale | `npm run association:claude-jev -- compare` | Held-out error 5.18, Spearman 0.907 |

The [assistant reference](benchmark/assistant-association.csv) was written and checksum-recorded before the game was scored on it ([prompt and provenance](benchmark/assistant-association.json)). Its ratings are subjective and often give everyday associations 95–99, which the game deliberately does not, so agreement with it measures prompt-following rather than game feel. The website’s comparison table shows recorded game scores beside these ratings. [Per-pair results](benchmark/assistant-association-results.csv) · [Report](benchmark/assistant-association-report.json).

The [USF sample](benchmark/usf-nouns.csv) comes from Nelson, McEvoy and Schreiber’s University of South Florida free association norms ([mirror and citation](https://github.com/teonbrooks/free_association/tree/ae69057740258e9514f7fac9681976151b601e41)). Cue and target words are split by SHA-256 so that held-out words are unseen. `npm run game:sample` regenerates it from the checksum-verified source.

[Jev](https://typesafe.ai) answers typed questions with probabilities instead of generating text. Each pair is one score question, “On a scale of 0-100 how associated are the words X and Y?”, with ten levels (0, 11 … 100), the most the API accepts. The score is the expected level rescaled to 0–100. The game uses this prompt in both word orders. To match the reference itself, use the examples prompt plus the calibration curve in the [report](benchmark/jev-association-report.json). [Per-pair results](benchmark/jev-association-results.csv) · [Raw answers](benchmark/jev-association-responses.jsonl). The Jev scripts read the key from `TYPESAFE_API_KEY` and skip pairs already saved.

```sh
TYPESAFE_API_KEY=... npm run game:score -- benchmark/assistant-association.csv benchmark/jev-game-assistant.jsonl
TYPESAFE_API_KEY=... npm run game:score -- benchmark/usf-nouns.csv benchmark/jev-game-usf.jsonl --split test
TYPESAFE_API_KEY=... npm run association:jev -- benchmark/jev-association-responses.jsonl
TYPESAFE_API_KEY=... npm run association:jev -- benchmark/jev-association-examples.jsonl --variant examples
TYPESAFE_API_KEY=... npm run association:jev -- benchmark/jev-association-controls.jsonl --controls
npm run association:compare-jev -- --check
TYPESAFE_API_KEY=... npm run association:claude-jev -- run
npm run association:claude-jev -- compare --check
```

## Experiment log

[docs/experiments.md](docs/experiments.md) records every scorer and experiment tried, including retired ones: the embedding blend that was the game score before Jev, the rule before it, an experimental response-frequency model, local DeepSeek 1.5B and Qwen3-8B baselines, Jev prompt variants, a blind check of Claude against the reference, and the full Claude-ratings study. Saved outputs of retired approaches are in [benchmark/archive](benchmark/archive/).

## Deployment

Vercel builds with Node.js 24 and deploys the `main` branch of the connected GitHub repository to production at <https://worddistance.vercel.app> and creates previews for other branches. The root-level `vercel.json` sets the build command and publishes `dist`. The build downloads checksum-verified model inputs, generates the browser shards and benchmark data, and runs the test suite. The initial build downloads about 450 MB. Vercel deploys `api/score.mjs` as a serverless function. Set `TYPESAFE_API_KEY` in the Vercel project’s environment variables for Production and Preview; it is never stored in the repository.
