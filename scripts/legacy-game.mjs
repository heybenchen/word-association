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

export function gameScore([a,b], meaning, context) {
  const linked = clues[a]?.includes?.(b) || clues[b]?.includes?.(a);
  const combined = Math.max(meaning, 0.75 * (context ?? 0) + 0.25 * meaning);
  return { combined: Math.max(combined, linked ? 75 : 0), linked: Boolean(linked) };
}
