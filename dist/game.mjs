import connectionWeights from "./connection-weights.mjs";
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

export function connectionFeatures(meaning, context, glove, taxonomy) {
  return [1, meaning / 100, (context ?? meaning) / 100, glove / 100,
    taxonomy?.bestTaxonomy ?? 0, taxonomy?.ancestor ?? 0];
}

export function connectionScore(values, weights = connectionWeights) {
  const logOdds = values.reduce((sum, value, index) => sum + value * weights[index], 0);
  return 100 / (1 + Math.exp(-logOdds));
}

export function gameScore([a, b], meaning, context, glove = meaning, taxonomy = null) {
  const linked = Boolean(clues[a]?.includes?.(b) || clues[b]?.includes?.(a));
  const association = connectionScore(connectionFeatures(meaning, context, glove, taxonomy));
  const meaningWeight = 0.35;
  const associationWeight = 0.65;
  const meaningContribution = meaningWeight * meaning;
  const associationContribution = associationWeight * association;
  const weightedBlend = meaningContribution + associationContribution;
  const contextBlend = 0.25 * meaning + 0.75 * (context ?? 0);
  const clueMinimum = linked ? 75 : null;
  const candidates = [
    { rule: "weighted", score: weightedBlend },
    { rule: "meaning", score: meaning },
    { rule: "context", score: contextBlend },
    { rule: "clue", score: clueMinimum ?? 0 },
  ];
  const winner = candidates.reduce((best, candidate) => candidate.score > best.score ? candidate : best);
  const identical = a === b;
  const combined = identical ? 100 : Math.min(99, winner.score);
  return {
    combined,
    linked,
    breakdown: {
      meaning, association, context, meaningWeight, associationWeight,
      meaningContribution, associationContribution, weightedBlend, contextBlend,
      clueMinimum, highestCandidate: winner.score, winningRule: winner.rule,
      identical, limitApplied: !identical && winner.score > 99, final: combined,
    },
  };
}
