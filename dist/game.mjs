import coefficients from "./game-weights.mjs";

// Log frequency measures how often WordNet tagged the target in a noun sense.
export function gameFeatures(meaning, context, glove, nounCount) {
  return [1, meaning / 100, (context ?? meaning) / 100, glove / 100, Math.log1p(nounCount)];
}

export function scoreResponseFrequency(values) {
  const logOdds = values.reduce((sum, value, i) => sum + value * coefficients[i], 0);
  return 100 / (1 + Math.exp(-logOdds));
}

// Curated clue links retain the original game scale for familiar associations.
const clues = {
  umbrella: ["rain", "storm", "drizzle"],
  honey: ["bee", "hive"],
  library: ["book", "shelf"],
  hospital: ["doctor", "nurse"],
  telescope: ["moon", "star"],
  smoke: ["fire"], brush: ["paint"], keyboard: ["computer"],
  mug: ["coffee", "tea"], butter: ["bread"]
};

export function gameScore([a,b], meaning, context) {
  const linked = clues[a]?.includes?.(b) || clues[b]?.includes?.(a);
  const combined = Math.max(meaning, 0.75 * (context ?? 0) + 0.25 * meaning);
  return { combined: Math.max(combined, linked ? 75 : 0), linked: Boolean(linked) };
}
