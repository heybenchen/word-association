# Experiment log

Every scorer, benchmark and experiment run on this project, with its result and whether it is still in use. Retired code is gone from the working tree but stays in git history: commit `3a279d4` is the last commit that contains all of it, the cleanup commit `08728e0` is the last with the embedding blend as the game score, and `10dd345` is the last with the word-vector model in the browser. Saved outputs of retired approaches are kept in [`benchmark/archive/`](../benchmark/archive/). The sections below keep the original write-ups. Commands that name a retired script only work from that commit.

| Experiment | Status | Headline result |
| --- | --- | --- |
| Meaning calibration on SimLex-999 (`npm run tune`, `npm run tune:nouns`) | Retired with the word vectors; the page now uses a WordNet noun list | Displayed 100-noun set: error 12.45 → 11.46, Spearman 0.807 → 0.832 |
| Jev game score: the reference question in both word orders, averaged, rounded to 0.5, capped at 99 | In use (the game score) | Reserved 300 pairs: error 8.91; USF within-cue ranking 66.6% |
| Embedding blend: 35% meaning + 65% fitted association, with lower bounds | Retired, replaced by the Jev game score | Reserved 300 pairs: error 15.63 (previous rule 34.05); USF ranking 64.3% |
| Previous game rule (max of meaning, context blend, clue minimum) | Retired, replaced by the fitted connection score | USF within-cue ranking 62.7%, current game 64.3% |
| Experimental response-frequency model (logistic fit to USF counts) | Retired, never shown in the game | USF within-cue ranking 66.4%, error 5.06 points on response rates |
| Local DeepSeek-R1-Distill-Qwen-1.5B, response-frequency bands | Retired | USF within-cue ranking 47.3%, below chance |
| Local Qwen3-8B, direct 0–100 rating | Retired, replaced by Jev on the website | Assistant reference: error 14.84 on all pairs, Spearman 0.834; strongly order-sensitive |
| Jev, reference question, one word order | Superseded by the both-orders game score | Reserved 300 pairs: error 8.32, Spearman 0.873 |
| Jev, definition prompt and described-levels prompt | Retired | Calibrated error 3.21 and 3.09, against 2.96 for the examples prompt |
| Jev, examples prompt + isotonic calibration | In use (recommended reference match) | Reserved 300 pairs: error 2.96, Spearman 0.902 |
| Jev, middle-band or stratified example sets; yes/no facets; prompt ensembles | Not adopted | At most 0.1 points better, or worse |
| Blind Claude ratings of 80 reserved pairs | Recorded check | Error 3.86, Spearman 0.919 |
| Jev fitted to 1,000 Claude-rated pairs | In use (`npm run association:claude-jev`) | Held-out error 5.18, Spearman 0.907; assistant calibration does not transfer |

USF ranking figures were rerun on the code at `3a279d4` and differ slightly from the older table below, which predates the noun hierarchy update. The previous-rule columns of the assistant-reference results are in [`benchmark/archive/assistant-association-results-with-previous-rule.csv`](../benchmark/archive/assistant-association-results-with-previous-rule.csv). The Jev comparison files that include Qwen and the previous rule are in `benchmark/archive/` with a `-with-qwen` suffix.

## Calibration and game scoring

Run `npm run tune` to refit the meaning weights, then `npm run benchmark:refresh` and `npm test`. The deterministic coordinate search minimizes mean absolute error on 648 SimLex pairs. It reserves 150 pairs for evaluation and excludes both legacy meaning sets. Reversed duplicates are collapsed. These splits test the calibration layer only. The original embeddings were developed using SimLex.

The fitted model combines three vector scores with WordNet relations and definition token overlap for up to three senses. The primary synonym minimum still applies. GloVe-only pairs retain their fallback.

The game connection score blends 35% meaning similarity with 65% calibrated association. The earlier meaning/context blend and curated clue minimum of 75 also provide lower bounds. The 35/65 balance is a game design choice that leaves room below 100 for strong everyday connections. Only the same normalized noun earns 100. Distinct nouns are limited to 99, including when formatting to one decimal place. The fitted association signal uses meaning, Numberbatch relatedness, GloVe similarity and noun hierarchy features. Scores are symmetric.

Before this correction, the raw association sigmoid rounded 235 of the 1,000 distinct reference pairs to 100. The corrected blend gives cat/lion 76.6, rain/umbrella 75.9 and teacher/instructor 97.2. It preserves 100 for cat/cat.

Noun meanings also use a dedicated fit that includes every WordNet noun sense, complete hypernym paths, Wu–Palmer common-ancestor similarity, and ancestor/descendant relationships. Usage counts weight secondary senses. The earlier embedding fit handles shards without the new metadata. Run setup again when upgrading.

The noun fit uses 424 training pairs and 102 held-out pairs from the existing SimLex calibration split. The 200 displayed pairs are excluded from fitting. Held-out noun mean absolute error changed from 11.58 to 11.52 points. On the separate displayed 100-noun set, error changed from 12.45 to 11.46 and Spearman correlation from 0.807 to 0.832. These sets have appeared during development and the pretrained embeddings were evaluated on SimLex.

Run `npm run tune:nouns` after setup to reproduce the noun fit. Refit the experimental response-frequency model if you need to calibrate its outputs after changing the meaning model.

## Noun association benchmark

The experimental response-frequency model estimates how often a person gives the target as their first response to the clue. It uses a logistic fit of meaning similarity, contextual relatedness, GloVe similarity and the target’s WordNet noun tag count. Its output is available as `responseFrequency` for offline evaluation. The displayed game score uses the connection rule above. Low error on response frequency measures a different objective from intuitive connection strength.

The benchmark contains 10,000 directed noun pairs across 3,252 distinct words. Each row records how many people saw the cue and how many gave the target as their first response. The source is Nelson, McEvoy and Schreiber’s University of South Florida free association norms. [Benchmark CSV](../benchmark/usf-nouns.csv) · [Dataset mirror and citation](https://github.com/teonbrooks/free_association/tree/ae69057740258e9514f7fac9681976151b601e41)

The sampler uses USF’s noun tags for both words and drops exact matches, duplicates and pairs from the old curated clue list. It assigns words to partitions by SHA-256 and drops pairs that cross partitions. It then picks 8,000 training pairs and 2,000 test pairs by pair hash. Both words in each test pair are unseen during response-frequency fitting. Pretrained models can have prior exposure to the words or their associations.

The game models cover 7,876 training pairs and 1,987 test pairs. Ranking measures whether the model orders two targets for the same held-out cue by their observed response rate. Tied predictions earn half credit. Mean absolute error measures the distance from the observed response rate in percentage points. The previous rule used a different score scale, so ranking is the more comparable measure. The sample includes observed responses only. It does not test zero-response pairs or actual gameplay success.

After setup, run `npm run game:benchmark` to reproduce the comparison. Run `npm run game:sample` to regenerate the CSV from the checksum-verified source. You can pass a downloaded copy of the source file after `--`. Run `npm run game:fit` to refit the experimental response-frequency coefficients using the training rows.

### Local DeepSeek comparison

The DeepSeek baseline uses DeepSeek-R1-Distill-Qwen-1.5B in Q4_K_M GGUF format with llama.cpp b13023 on CPU. The script shows the model each cue and target without human counts or examples. It asks for one of six response-frequency bands and averages their midpoints using the probabilities of the six answer letters. This measures a zero-shot estimate from the model with that fixed prompt.

The model file has SHA-256 `1741e5b2d062b07acf048bf0d2c514dadf2a48f94e2b4aa0cfe069af3838ee2f`. [Pinned GGUF model](https://huggingface.co/bartowski/DeepSeek-R1-Distill-Qwen-1.5B-GGUF/tree/9cc28b17e86fa2415fcb070f8ee5ec27c965aa61) · [llama.cpp b13023](https://github.com/ggml-org/llama.cpp/releases/tag/b13023)

```sh
llama-server -m /path/to/DeepSeek-R1-Distill-Qwen-1.5B-Q4_K_M.gguf \
  --host 127.0.0.1 --port 4181 -c 4096 -np 8 -t 2 -tb 2 --no-warmup
npm run game:deepseek -- /tmp/deepseek-predictions.jsonl
npm run game:benchmark -- --deepseek /tmp/deepseek-predictions.jsonl
```

The local model scores all 2,000 held-out pairs. The comparison uses the same 1,987 pairs for the game rule, response-frequency model and DeepSeek. The game connection scale and human response percentages have different meanings, so their absolute errors cannot establish which game score feels better.

The following table records the response-frequency experiment before the noun hierarchy and assistant-reference update.

| Scorer | Within-clue ranking accuracy | Mean absolute error |
| --- | ---: | ---: |
| Previous game rule | 63.6% | 32.82 percentage points |
| Experimental response-frequency model | 66.1% | 5.04 percentage points |
| Local DeepSeek 1.5B | 47.3% | 16.69 percentage points |

The comparison covers 1,707 within-cue ranking decisions. To evaluate the current code with the saved DeepSeek predictions, run `npm run game:benchmark -- --deepseek benchmark/deepseek-test.jsonl` at commit `3a279d4`. [DeepSeek predictions](../benchmark/archive/deepseek-test.jsonl)


## Assistant association reference

The reference prompt is “on a scale of 0-100 how associated are the words X and Y”. It interprets association broadly, including synonyms, category relatives, functions and everyday connections. The assistant authored 1,000 individual ratings for 100 cue nouns with 10 targets each. The reference CSV was frozen and checksum-recorded before the game was scored on it. [Reference ratings](../benchmark/assistant-association.csv) · [Prompt and provenance](../benchmark/assistant-association.json)

The sample is curated and includes many strong links and unrelated controls. Its ratings are subjective assistant judgments. Familiar examples from the conversation are included. These results describe agreement with that reference.

Connection weights are fitted on 681 pairs. Thirty entire cue groups, including cat, dog, rain and teacher, provide 300 reserved pairs. Nineteen reversed copies of reserved pairs are excluded from fitting. Words can appear as targets across groups, so the split tests new cues and pairs rather than entirely unseen vocabulary.

| Assistant-reference evaluation | Previous game | Updated game |
| --- | ---: | ---: |
| All 1,000 pairs, mean absolute error | 35.61 | 16.01 |
| Reserved 300 pairs, mean absolute error | 34.05 | 15.63 |
| Reserved pairs within 20 points | 33.7% | 78.3% |

The reference contains many functional associations rated 95–99. The endpoint correction lowers those game scores, increasing disagreement with this earlier reference. The 1,000-pair result includes training observations. The 300-pair result gives the comparison outside connection fitting. The candidate design and the familiar examples were examined during development.

Run `npm run association:fit` to reproduce the connection fit and `npm run association:benchmark` to evaluate it. Run `npm run association:refresh` to regenerate the comparison files. [Per-pair comparison](../benchmark/archive/assistant-association-results-with-previous-rule.csv) · [Evaluation report](../benchmark/archive/assistant-association-report-with-previous-rule.json)

## Direct local LLM association comparison

Qwen3-8B Q4_K_M was run locally on the same 1,000 pairs plus 10 extra controls. This model fits the current 8 GiB CPU machine. The user message is exactly “on a scale of 0-100 how associated are the words X and Y”, with the two words substituted. The sole system instruction is “Reply with only a number from 0 to 100.” The run uses greedy decoding with thinking disabled and no grammar constraint, few-shot examples or reference scores.

A diagnostic with a forced numeric grammar produced spurious 100s. Those results were discarded. The unconstrained plain-text diagnostic rated violin/volcano 1, and the number-only instruction rated it 0. Cat/lion changed from 30 in the plain-text diagnostic to 10 with the output instruction. Prompt formatting affects the answers.

| On the 1,000 distinct-noun pair prompts | Before endpoint correction | Corrected game | Local Qwen3-8B |
| --- | ---: | ---: | ---: |
| Median score | 98.9 | 76.9 | 75.0 |
| Pairs displaying 100 | 235 | 0 | 0 |
| Pairs scoring at least 95 | 640 | 18 | 216 |
| Error against the earlier assistant reference | 10.50 | 16.01 | 14.84 |

The earlier reference frequently assigns 95–99 to functional associations. That conflicts with reserving the top of the game scale for essentially identical words, so reference error measures agreement with those old judgments. All four identical-word controls scored 100 in the corrected game and in Qwen.

| Pair | Corrected game | Local Qwen3-8B |
| --- | ---: | ---: |
| cat / lion | 76.6 | 10 |
| rain / umbrella | 75.9 | 85 |
| teacher / instructor | 97.2 | 95 |
| violin / volcano | 15.4 | 0 |
| cat / cat | 100 | 100 |

Qwen also exhibits word-order sensitivity. Carrot/rabbit scored 0, while rabbit/carrot scored 75. The corrected game remains symmetric. The median request latency was 31.8 seconds with 16 requests in flight on two CPU cores. Latency includes batching and queue time.

[Per-pair comparison](../benchmark/archive/local-llm-association-results.csv) · [Full report](../benchmark/archive/local-llm-association-report.json) · [Raw responses](../benchmark/archive/local-llm-association-responses.jsonl) · [Model and run metadata](../benchmark/archive/local-llm-association.json)

To reproduce the local baseline, use llama.cpp b13023 and the pinned Qwen GGUF identified in the metadata. Start the model server, then run the benchmark and comparison.

```sh
llama-server -m /path/to/Qwen3-8B-Q4_K_M.gguf \
  --host 127.0.0.1 --port 4182 -c 3072 -np 16 -t 2 -tb 2 \
  -b 256 -ub 128 --no-repack --cache-ram 0 --jinja \
  --reasoning off --reasoning-budget 0 --no-warmup
npm run association:local-llm -- /tmp/qwen-ratings.jsonl
npm run association:compare-local -- /tmp/qwen-ratings.jsonl --write
```

The saved responses can be compared offline with `npm run association:compare-local -- benchmark/local-llm-association-responses.jsonl` at commit `3a279d4`.

## Jev association comparison

[Jev](https://typesafe.ai) answers typed questions with calibrated probabilities instead of generating text. Each pair becomes one score question whose instruction is “On a scale of 0-100 how associated are the words X and Y?”. It has ten levels labelled 0, 11, 22 … 100, the most the API accepts for one score question. A 101-level question is rejected. The score is Jev’s probability-weighted expected level rescaled to 0–100, so it is continuous. The run used `jev-latest`, which resolved to `jev-1.14.0`, on the official API at `api.typesafe.ai`.

All 1,000 reference pairs and the 10 controls were scored, 16 questions per call. The run took 2.7 seconds with four calls in flight and used about 120,000 input tokens. Intervals are 1,000-resample bootstrap 95% intervals.

| Reserved 300 pairs | Mean absolute error | 95% interval | Spearman | Within 20 points | Median score | Pairs at least 95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Game before endpoint correction | 11.25 | 9.9–12.8 | 0.701 | 85.7% | 99.4 | 205 |
| Corrected game | 15.63 | 14.7–16.6 | 0.659 | 78.3% | 78.2 | 8 |
| Local Qwen3-8B | 15.19 | 13.2–17.4 | 0.839 | 80.0% | 75.0 | 67 |
| Jev | 8.32 | 7.8–8.8 | 0.873 | 99.0% | 83.3 | 4 |

| All 1,000 pairs | Mean absolute error | 95% interval | Spearman | Within 20 points |
| --- | ---: | ---: | ---: | ---: |
| Game before endpoint correction | 10.50 | 9.8–11.2 | 0.689 | 86.3% |
| Corrected game | 16.01 | 15.4–16.6 | 0.654 | 74.8% |
| Local Qwen3-8B | 14.84 | 13.7–16.0 | 0.834 | 80.4% |
| Jev | 8.52 | 8.3–8.8 | 0.860 | 97.9% |

Jev was not fitted on any of these pairs, so both tables are outside its training. The connection weights behind the game scores were fitted on the 700 non-reserved pairs. Jev’s mean signed error stays within 9 points of zero in every reference band. It rates weak links (0–19) about 7 points high and strong ones (80–100) about 9 points low. Qwen under-rates the 60–79 band by 45 points on average. The corrected game under-rates the 80–100 band by 16 points, which is where the endpoint correction deliberately moved functional associations down. Jev’s confidence correlates weakly with smaller error (Spearman −0.32 between confidence and absolute error).

Jev is close to symmetric. The 36 pairs present in both orders differ by 3.9 points on average, compared with 11.8 for Qwen. The largest gap is fire/ice at 19.1 points. Carrot/rabbit scores 88.6 and rabbit/carrot 90.2, where Qwen gave 0 and 75.

| Control pair | Corrected game | Local Qwen3-8B | Jev |
| --- | ---: | ---: | ---: |
| cat / cat | 100 | 100 | 98.9 |
| sofa / couch | 99 | 95 | 96.4 |
| dog / cat | 83.8 | 85 | 78.2 |
| umbrella / rain | 75.9 | 85 | 92.0 |
| day / night | 77.8 | 50 | 92.6 |
| violin / volcano | 15.4 | 0 | 8.6 |

Identical words score 98.8–99.0, so Jev’s expected value does not reach exactly 100. The game’s rule reserving 100 for the same noun would have to be applied on top. Jev was asked the question the reference was written for. The game score instead keeps the top of the scale for near-identical words. Agreement with this reference therefore favours prompt-following scorers and does not measure game feel.

An earlier 58-pair run through a third-party endpoint reported the same model version. Its scores differed from the official run by 0.84 points on average and 3.0 at most. Batch context shifts individual scores by about that much.

### Getting Jev closer to the reference

The goal was to bring Jev closer to the reference ratings using prompt changes, more than one question per pair, and other scorers. Prompts were chosen on a 257-pair subset of the training split: 157 pairs rated 10–89 and 100 extremes. Combinations were compared by five-fold cross-validation grouped by cue. Calibrations were fitted on the 661 training pairs that are not examples. The reserved 300 pairs were used only for the final comparison below.

The reference ratings are bimodal. Most sit at 2–3 or 94–99, and a constant guess is off by 24 points. Raw Jev compresses both ends: it over-rates weak links and under-rates strong ones. An isotonic calibration fitted on training pairs removes most of that error. A calibration cannot reorder pairs, so prompt changes were judged mainly by rank correlation and by error on pairs rated 10–89.

| Prompt variant, reserved 300 pairs | Raw MAE | Calibrated MAE | Spearman |
| --- | ---: | ---: | ---: |
| Baseline: the reference question | 8.32 | 3.26 | 0.873 |
| Reference definition of association added to the question | 11.69 | 3.21 | 0.883 |
| Described levels (“0: no connection at all” … “100: the same thing or perfect synonyms”) | 14.47 | 3.09 | 0.874 |
| **Examples: 20 rated training pairs in the state** | 11.38 | **2.96** | **0.902** |

The examples variant keeps the reference question and lists 20 training pairs with their ratings in Jev’s state. They were taken at evenly spaced ranks of the sorted ratings, so they follow the reference’s distribution: six are rated 2–8, fourteen are rated 91–100 and none fall in between. [Example pairs](../benchmark/jev-association-anchors.json). It is the recommended scorer: one question per pair plus a fixed calibration curve. Adding middle-band examples did not help. Two more sets of 20 were tried: a second draw at evenly spaced ranks, and a stratified set with 3, 2, 4, 5 and 6 pairs from the five 20-point bands. With all 60 example pairs left out of calibration, the sets scored 3.06 (current), 3.14 (second draw) and 3.30 (stratified) on the reserved pairs. Averaging all three scored 3.11. On the development subset, the choice of examples moved rank correlation by about ±0.02. A stratified 20- or 30-pair set drawn evenly through each band did worse than the plain prompt. Its middle examples included uneven ratings, such as frog/microscope at 18 and seed/egg at 54. These runs used one-off scripts, and their answers are not saved. The curve’s knots are in the [report](../benchmark/jev-association-report.json) under `calibration`.

Extra questions gave little. Five yes/no questions per pair covered synonymy, same category, a functional link, commonly appearing together, and first word to come to mind. Fitted alongside the score, they lowered cross-validated error on the development subset by about 0.1 points. Combining all four prompts with the corrected game score reached 2.92 on the reserved pairs, against 2.96 for the examples prompt alone, at four times the questions. Putting the word pair in the state instead of the question was worse (Spearman 0.841 on the subset), and so was the reversed word order (0.856). These subset experiments used one-off scripts, and their answers are not saved in the repository. The four prompt variants in the table were rerun on all 1,000 pairs, and their answers are saved.

The calibrated scores follow the reference’s scale, so 128 of the 300 reserved pairs score at least 95. That matches the reference, but it conflicts with the game’s choice to keep the top of the scale for near-identical words. Use the calibrated scorer to match the reference, and the raw or game score to preserve that headroom.

### Blind check against Claude

The reference ratings came from a strong general model answering the same question. To check whether another strong model reproduces them, Claude Opus 5.5 rated 80 reserved pairs without seeing their reference values. [Blind ratings](../benchmark/claude-blind-ratings.json). The pairs were chosen by SHA-256. Four of their reference values (cat/lion, whale/ship, cheese/mouse and soup/salad) had appeared earlier in the session.

| On the same 80 reserved pairs | Mean absolute error | Spearman |
| --- | ---: | ---: |
| Claude, blind | 3.86 | 0.919 |
| Jev, examples + calibration | 2.59 | 0.873 |
| Jev, baseline prompt | 8.30 | 0.867 |
| Local Qwen3-8B | 14.39 | 0.790 |
| Corrected game | 15.55 | 0.618 |

Claude agreed closely with the reference and ordered the pairs best. Its misses were mostly a few points low on strong links, such as desert/dune at 92 against 99. Calibrated Jev had the lower absolute error because the calibration learned the reference’s scale from training pairs. The two signals are complementary: their average reached 2.67 and Spearman 0.91 on these pairs.

The scoring script reads the key from `TYPESAFE_API_KEY` and skips pairs already in the output file.

```sh
TYPESAFE_API_KEY=... npm run association:jev -- benchmark/jev-association-responses.jsonl
TYPESAFE_API_KEY=... npm run association:jev -- benchmark/jev-association-controls.jsonl --controls
TYPESAFE_API_KEY=... npm run association:jev -- benchmark/jev-association-examples.jsonl --variant examples
npm run association:compare-jev
npm run association:compare-jev -- --check
```

[Per-pair comparison](../benchmark/archive/jev-association-results-with-qwen.csv) · [Controls](../benchmark/archive/jev-association-controls-with-qwen.csv) · [Report](../benchmark/archive/jev-association-report-with-qwen.json) · [Raw Jev answers](../benchmark/jev-association-responses.jsonl)

## Jev against Claude’s own ratings

A second reference tests whether Jev can learn a different rater’s scale. Claude wrote and rated 1,000 noun pairs from 105 cue words, 0–100, with the same question. [Pairs and ratings](../benchmark/claude-association.csv). Pairs in the assistant reference were left out. Most targets are nouns, but some are adjectives or verbs used as associations, such as fox/sly and ladder/climb. This scale uses the middle more than the assistant reference does. On the 298 held-out pairs, 69 are rated 90 or more, 112 are rated 70–89 and 53 are rated 40–69. The 10–39 band is thin, with 3 held-out pairs.

Cues were split by SHA-256, so no held-out pair shares a cue with training. Training has 74 cues and 678 pairs. Another 24 training pairs were shown to Jev as examples and kept out of fitting. Held-out has 31 cues and 298 pairs. Every pair was asked six ways: the reference question, the question with a definition, the question with 24 of Claude’s ratings as examples, the question with the 20 assistant-reference examples, a prompt that weights closeness in meaning, and four yes/no questions. The yes/no questions ask about same category, synonym, part or property, and appearing in the same situations. Everything was fitted on training pairs only.

| Held-out pairs (298) | Mean absolute error | 95% CI | Spearman | Error on ratings 10–89 |
| --- | ---: | --- | ---: | ---: |
| Jev, reference question (raw) | 7.91 | 7.20–8.74 | 0.879 | 8.78 |
| Jev, reference question + calibration | 5.91 | 5.22–6.64 | 0.879 | 7.72 |
| Jev, mean of four prompts + calibration | 5.37 | 4.71–6.06 | 0.898 | 7.43 |
| Jev, four prompts + yes/no answers, fitted | **5.18** | 4.59–5.79 | **0.907** | **7.28** |
| Jev, assistant-reference calibration reused | 11.04 | 9.83–12.29 | 0.887 | 17.46 |

The best fit averages the four score prompts, then adds the yes/no answers with a least-absolute-deviation fit and an isotonic curve. Being the same kind of thing (+4.7) and being a synonym (+6.7) raise the score. Merely appearing in the same situations lowers it (−3.2). That matches the main disagreement in the largest training errors. Claude rates close category neighbours higher than Jev does, such as crow/raven at 95 against 81 from calibrated Jev (four-prompt mean) and wolf/coyote at 85 against 66. Claude rates situational links lower, such as mirror/vampire at 35 against 61 and hospital/bed at 55 against 80. Telling Jev directly to weigh meaning most made its ordering worse (Spearman 0.869). Showing it Claude’s own examples gave the best single prompt (0.895). In grouped five-fold cross-validation on training cues, the blend scored 5.15 and the four-prompt mean scored 5.49.

The calibration learned on the assistant reference does not transfer: it doubles the error here, mostly in the middle. Jev’s ordering carries over between raters, but each rater’s scale has to be learned from its own ratings. A few hundred rated pairs were enough here. Middle ratings stay the hardest part, with about 10 points of error on 40–69. Claude’s own ratings of the 18 pairs that appear in both orders differ by 1.2 points on average, so most of the remaining error is disagreement, not noise in the ratings.

```sh
TYPESAFE_API_KEY=... npm run association:claude-jev -- run
npm run association:claude-jev -- compare
npm run association:claude-jev -- compare --check
```

[Per-pair results](../benchmark/claude-jev-results.csv) · [Report](../benchmark/claude-jev-report.json) · [Raw Jev answers](../benchmark/claude-jev-responses.jsonl) · [Example pairs](../benchmark/claude-jev-examples.json)

## Replacing the embedding blend with Jev

The game score moved from the embedding blend to Jev. Every pair is asked “On a scale of 0-100 how associated are the words X and Y?” in both word orders, and the score is the mean, capped at 99 for different words. The blend’s connection weights and fit script were removed. Its last per-pair results are in [`assistant-association-results-embedding-blend.csv`](../benchmark/archive/assistant-association-results-embedding-blend.csv) and its [report](../benchmark/archive/assistant-association-report-embedding-blend.json).

Both benchmarks were rescored the way the game scores, with 16 pairs per call. A live comparison asks one pair per call, so its scores can differ by a point or two.

| Benchmark | Embedding blend | Jev game score |
| --- | ---: | ---: |
| Assistant reference, reserved 300 pairs, mean absolute error | 15.63 | 8.92 |
| Assistant reference, reserved 300 pairs, within 20 points | 78.3% | 97.3% |
| Assistant reference, all 1,000 pairs, mean absolute error | 16.01 | 8.99 |
| USF held-out pairs, within-cue ranking | 64.3% (1,707 comparisons; 13 pairs outside the model vocabulary) | 66.7% (1,715 comparisons, all 2,000 pairs) |

Averaging both orders also makes the score symmetric. Jev’s single-order answers for the 36 reference pairs present in both orders differ by 3.9 points on average.

## Rounding, and the higher of the two orders

The game score is now rounded to the nearest 0.5. On the reserved 300 reference pairs the error moves from 8.92 to 8.91, and the USF within-cue ranking from 66.7% to 66.6% (18 more tied comparisons, counted as half right).

Taking the higher of the two word orders instead of the mean was also checked, with the same saved answers.

| Rule | Reserved 300 pairs: error | Spearman | Error after a train-fitted shift | USF within-cue ranking |
| --- | ---: | ---: | ---: | ---: |
| Mean (in use) | 8.92 | 0.871 | 6.29 | 66.7% |
| Higher order | 7.88 | 0.867 | 5.96 | 66.6% |
| Lower order | 10.12 | 0.863 | — | 66.0% |

Jev scores pairs about 6 points below the reference on average, so the higher order looks closer mostly because it is higher. With a constant shift fitted on the training pairs, the higher order still has about 0.3 points less error, but it ranks pairs slightly worse on both sets. The two orders differ by 3.3 points on average (median 2.2), so the choice changes few scores. The game keeps the mean.

## Retiring the word vectors

After the game score moved to Jev, the browser still loaded the word-vector model (counter-fitted Paragram, GloVe, ConceptNet Numberbatch and WordNet features) only to check that both words were nouns and to find a shared meaning. That cost about 2 MB of shards per comparison, and every build downloaded about 450 MB of inputs unless Vercel's cache had them.

The model is replaced by a WordNet noun list (`scripts/build-lexicon.py`, output committed in `dist/lexicon`): 55,191 single-word nouns, 1,313 irregular plurals, and the most common sense of the 21,770 nouns that share it with another noun. Regular plurals are undone with Morphy's suffix rules in the browser. All 679 nouns in the suggested pairs pass. The scores and benchmark results do not change, since they come from Jev.

The SimLex-999 meaning benchmark, the meaning calibration (`npm run tune`, `npm run tune:nouns`) and the model setup (`npm run setup`) were removed with it. They run from commit `10dd345`.
