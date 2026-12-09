# Word Distance

Word Distance is a noun association game. Enter two nouns to see how closely they are connected, scored 0–100 by [Jev](https://typesafe.ai). The browser checks that both words are English nouns; a small server route asks Jev for the score so the API key never reaches the browser.

## Run locally

Use Node.js 22 or later. No npm dependencies or downloads are needed. Run `npm run build` once to run the tests and write the benchmark table for the How it works page, then run `TYPESAFE_API_KEY=... npm run dev` and open <http://localhost:3000>. The dev server serves `dist` and the `/api/score` route, as Vercel does. Without a key, the page loads and checks words but reports that scoring is not configured.

## Tests

`npm test` checks the noun list (plurals, shared meanings, retry after a failed load), the game score rule, the API route with Jev mocked, that every suggested pair passes the noun check, and that both benchmarks reproduce from the saved Jev answers.

## Game scoring

`api/score.mjs` answers `GET /api/score?first=X&second=Y`. It asks Jev one score question per word order, “On a scale of 0-100 how associated are the words X and Y?”, with ten levels (0, 11 … 100), the most the API accepts. Each answer is Jev’s expected level rescaled to 0–100. The game score is the mean of both orders rounded to the nearest 0.5, so it is symmetric. Different words are capped at 99, and the same normalized noun scores 100 without calling Jev. Responses are cached by Vercel’s CDN for a day. The route reads the key from the `TYPESAFE_API_KEY` environment variable.

`dist/nouns.mjs` checks the words in the browser before any call. The game accepts single English words with a WordNet noun sense, including plurals: irregular ones from WordNet's exception list, regular ones with WordNet's Morphy suffix rules. Words such as *paint* qualify through their noun sense. When both nouns have the same most common WordNet sense, the page shows its definition.

The word list lives in `dist/lexicon`, one file per first letter (about 2 MB in all, 30–80 KB compressed per file), so a comparison loads at most two small files, once each. `npm run lexicon` rebuilds it from the checksum-verified WordNet 3.0 download; the output is committed, so builds need no download.

## Sources

- [Princeton WordNet 3.0](https://wordnet.princeton.edu/), [Morphy](https://wordnet.princeton.edu/documentation/morphy7wn), and the bundled [WordNet license](dist/wordnet-license.txt).
- [Jev](https://typesafe.ai) for the scores.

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

[docs/experiments.md](docs/experiments.md) records every scorer and experiment tried, including retired ones: the embedding blend that was the game score before Jev and the word-vector model behind it, the rule before it, an experimental response-frequency model, local DeepSeek 1.5B and Qwen3-8B baselines, Jev prompt variants, a blind check of Claude against the reference, and the full Claude-ratings study. Saved outputs of retired approaches are in [benchmark/archive](benchmark/archive/).

## Deployment

Vercel builds with Node.js 24 and deploys the `main` branch of the connected GitHub repository to production at <https://worddistance.vercel.app> and creates previews for other branches. The root-level `vercel.json` runs `npm run build`, which runs the tests and writes the benchmark table, and publishes `dist`. The build downloads nothing. Vercel deploys `api/score.mjs` as a serverless function. Set `TYPESAFE_API_KEY` in the Vercel project’s environment variables for Production and Preview; it is never stored in the repository.
