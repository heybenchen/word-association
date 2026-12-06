import { features, predict, nounFeatures } from "./combine.mjs";
import { gameFeatures, scoreResponseFrequency, gameScore } from "./game.mjs";
import nounWeights from "./noun-weights.mjs";
const validWord = /^[a-z]+(?:[-'][a-z]+)*$/;
const sharedSenseFloor = 92;

export function normalizeWord(input) {
  const word = input.trim().toLowerCase().replaceAll("’", "'").replaceAll("‑", "-");
  return validWord.test(word) ? word : null;
}

function shardFor(word) {
  const bucket = Array.from(word).reduce((total, character) => total + character.charCodeAt(0), 0) % 4;
  return word[0] + bucket;
}

function decodeVector(encoded) {
  return Int8Array.from(atob(encoded), (byte) => byte.charCodeAt(0) - 128);
}

function calculateSimilarity(first, second, sameWord) {
  const cosine = sameWord ? 1 : cosineSimilarity(decodeVector(first), decodeVector(second));
  return { cosine, score: 100 * Math.max(0, cosine) };
}

function createLookup(loadShard) {
  const shards = new Map();

  return async (word) => {
    const shard = shardFor(word);
    if (!shards.has(shard)) {
      shards.set(shard, Promise.resolve().then(() => loadShard(shard)).catch((error) => {
        shards.delete(shard);
        throw error;
      }));
    }
    const vocabulary = await shards.get(shard);
    return Object.hasOwn(vocabulary, word) ? vocabulary[word] : null;
  };
}

export function createModel(loadShard, loadContextShard) {
  const entryFor = createLookup(loadShard);
  const contextFor = loadContextShard && createLookup(loadContextShard);

  async function evaluate(first, second, baseline, nounsOnly) {
    const words = [first, second].map(normalizeWord);
    if (words.some((word) => word === null)) {
      return { status: "invalid", fields: words.map((word) => word === null) };
    }

    const [a, b] = await Promise.all(words.map(entryFor));
    if (!a || !b) return { status: "missing", fields: [!a, !b], words };

    if (nounsOnly) {
      const fields = [a, b].map(entry => !Number.isFinite(entry[4]));
      if (fields.some(Boolean)) return { status: "nonNoun", fields, words };
    }
    const [paragramA, gloveA, primarySenseA] = a;
    const [paragramB, gloveB, primarySenseB] = b;
    const sameWord = words[0] === words[1];

    const useParagram = !baseline && paragramA && paragramB;
    const source = useParagram ? "paragram" : "glove";
    const vectors = useParagram ? [paragramA, paragramB] : [gloveA, gloveB];
    if (vectors.some((vector) => vector === null)) return { status: "incompatible", words };

    const similarity = calculateSimilarity(...vectors, sameWord);
    const sharedMeaning = !baseline && !sameWord && primarySenseA?.[0] === primarySenseB?.[0]
      ? primarySenseA?.[1] ?? null
      : null;
    const context = baseline ? null : await relatedness(...words).catch(() => null);
    const glove = gloveA && gloveB ? calculateSimilarity(gloveA, gloveB, sameWord).score : similarity.score;
    const taxonomy = a[5]?.length && b[5]?.length ? nounFeatures(a[5], b[5]) : null;
    const signals = { ...features(a[3] ?? [], b[3] ?? [], similarity.score, context ?? similarity.score, glove),
      ...taxonomy };
    let score = useParagram && !sameWord ? predict(signals, taxonomy ? nounWeights : undefined) : similarity.score;
    if (sharedMeaning) score = Math.max(sharedSenseFloor, score);
    const inputs = nounsOnly ? gameFeatures(score, context, glove, b[4]) : null;
    return { status: "ok", words, source, cosine: similarity.cosine, baseScore: similarity.score,
      score, sharedMeaning, signals, context,
      ...(nounsOnly && { gameFeatures: inputs, responseFrequency: scoreResponseFrequency(inputs),
        ...gameScore(words, score, context, glove, taxonomy) }) };
  }

  async function relatedness(first, second) {
    const words = [first, second].map(normalizeWord);
    if (!contextFor || words.some((word) => word === null)) return null;
    const [a, b] = await Promise.all(words.map(contextFor));
    if (!a || !b) return null;
    return calculateSimilarity(a, b, words[0] === words[1]).score;
  }

  return {
    compare: (first, second) => evaluate(first, second, false, true),
    compareMeaning: (first, second, { baseline = false } = {}) => evaluate(first, second, baseline, false),
    relatedness,
  };
}

export function cosineSimilarity(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return Math.max(-1, Math.min(1, dot / Math.sqrt(normA * normB)));
}

export const formatScore = (score) => score.toFixed(1);
