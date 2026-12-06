import weights from "./weights.mjs";

// Optional English clue links. These only affect the game score.
const clues = {
  umbrella: ["rain", "storm", "drizzle"],
  honey: ["bee", "hive"],
  library: ["book", "shelf"],
  hospital: ["doctor", "nurse"],
  telescope: ["moon", "star"],
  smoke: ["fire"], brush: ["paint"], keyboard: ["computer"],
  mug: ["coffee", "tea"], butter: ["bread"]
};

export function features(left, right, base, context, glove) {
  let synonym = 0, antonym = 0, parent = 0, sibling = 0, definition = 0;
  for (const [a, parentsA, oppositeA, termsA] of left) {
    for (const [b, parentsB, oppositeB, termsB] of right) {
      if (a === b) synonym = 1;
      if (oppositeA.includes(b) || oppositeB.includes(a)) antonym = 1;
      if (parentsA.includes(b) || parentsB.includes(a)) parent = 1;
      if (parentsA.some(id => parentsB.includes(id))) sibling = 1;
      const common = termsA.filter(term => termsB.includes(term)).length;
      definition = Math.max(definition, 2 * common / Math.max(1, termsA.length + termsB.length));
    }
  }
  return { intercept: 1, base: base / 100, context: context / 100, glove: glove / 100,
    synonym, antonym, parent, sibling, definition };
}

export function predict(signals, coefficients = weights) {
  const total = Object.entries(signals).reduce((sum,[key,value]) => sum + value * coefficients[key], 0);
  return Math.min(100, Math.max(0, total));
}

export function gameScore([a,b], meaning, context) {
  const linked = clues[a]?.includes?.(b) || clues[b]?.includes?.(a);
  const combined = Math.max(meaning, 0.75 * (context ?? 0) + 0.25 * meaning);
  return { combined: Math.max(combined, linked ? 75 : 0), linked: Boolean(linked) };
}
