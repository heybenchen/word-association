// Server-side Jev scoring for the game. Never import this from the browser: it reads the API key.
export const ENDPOINT = process.env.JEV_ENDPOINT ?? "https://api.typesafe.ai/v1/systemone";
export const MODEL = process.env.JEV_MODEL ?? "jev-latest";
export const PROMPT = (a, b) => `On a scale of 0-100 how associated are the words ${a} and ${b}?`;
export const STATE = "Rate how associated each pair of English nouns is.";
// Ten evenly spaced levels, the most the API accepts for one score question.
export const LEVELS = Array.from({ length: 10 }, (_, i) => String(Math.round(i * 100 / 9)));

export const normalizeWord = word => typeof word === "string" ? word.trim().toLowerCase() : "";
export const validWord = word => /^[a-z]{1,40}$/.test(word);

// The game score: identical nouns earn 100; otherwise the mean of both word orders,
// rounded to the nearest 0.5 and capped at 99.
export function gameScore(a, b, forward, reverse) {
  if (a === b) return 100;
  return Math.min(99, Math.round(forward + reverse) / 2);
}

// Ask Jev about each pair in both orders in one call. Returns one result per pair.
export async function askJev(pairs, { key = process.env.TYPESAFE_API_KEY, fetchImpl = fetch } = {}) {
  if (!key) throw Object.assign(new Error("TYPESAFE_API_KEY is not set"), { status: 503 });
  const questions = {};
  pairs.forEach(([a, b], i) => {
    questions[`p${i}f`] = { type: "score", instructions: PROMPT(a, b), criteria: LEVELS };
    questions[`p${i}r`] = { type: "score", instructions: PROMPT(b, a), criteria: LEVELS };
  });
  let response;
  for (let attempt = 0; attempt < 3; attempt++) {
    response = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "User-Agent": "word-distance/2.0" },
      body: JSON.stringify({ model: MODEL, state: STATE, questions }),
      signal: AbortSignal.timeout(30_000),
    });
    if (response.ok || (response.status < 500 && response.status !== 429)) break;
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 200);
    throw Object.assign(new Error(`Jev returned HTTP ${response.status}: ${detail}`), { status: 502 });
  }
  const body = await response.json();
  return pairs.map(([a, b], i) => {
    const f = body.answers[`p${i}f`], r = body.answers[`p${i}r`];
    const forward = f.score * 100 / (Object.keys(f.probabilities).length - 1);
    const reverse = r.score * 100 / (Object.keys(r.probabilities).length - 1);
    return { first: a, second: b, model: body.model, forward, reverse,
      confidence: (f.confidence + r.confidence) / 2, score: gameScore(a, b, forward, reverse) };
  });
}
