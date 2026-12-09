// Checks that a word is an English noun, using the WordNet list in ./lexicon (one file per first letter).
// Scores come from the server; this only checks input and finds a shared meaning to show.

const shards = new Map();

async function fetchShard(letter) {
  const response = await fetch(new URL(`./lexicon/${letter}.json`, import.meta.url));
  if (!response.ok) throw new Error("The word list could not load. Try again.");
  return response.json();
}

export function normalizeWord(input) {
  const word = String(input ?? "").trim().toLowerCase();
  return /^[a-z]{1,40}$/.test(word) ? word : null;
}

// WordNet's own rules for undoing a regular noun plural.
const pluralEndings = [["ses", "s"], ["xes", "x"], ["zes", "z"], ["ches", "ch"], ["shes", "sh"], ["men", "man"], ["ies", "y"], ["s", ""]];

export function createLexicon(load = fetchShard) {
  function shard(letter) {
    if (!shards.has(load)) shards.set(load, new Map());
    const cache = shards.get(load);
    if (!cache.has(letter)) {
      const pending = Promise.resolve(load(letter)).then((data) => ({ ...data, nouns: new Set(data.nouns.split(" ")) }));
      pending.catch(() => cache.delete(letter));
      cache.set(letter, pending);
    }
    return cache.get(letter);
  }

  async function isNoun(word) {
    return (await shard(word[0])).nouns.has(word);
  }

  // The dictionary form of a noun, or null when the word is not a noun.
  async function lemma(word) {
    const own = await shard(word[0]);
    if (own.nouns.has(word)) return word;
    if (own.plurals[word]) return own.plurals[word];
    for (const [ending, replacement] of pluralEndings) {
      if (!word.endsWith(ending)) continue;
      const base = word.slice(0, -ending.length) + replacement;
      if (base && await isNoun(base)) return base;
    }
    return null;
  }

  async function sense(base) {
    const data = await shard(base[0]);
    const offset = data.senses[base];
    return offset ? { offset, gloss: data.glosses[offset] } : null;
  }

  return {
    lemma,
    async check(first, second) {
      const words = [first, second].map(normalizeWord);
      if (words.includes(null)) return { status: "invalid", fields: words.map((word) => word === null) };

      const bases = await Promise.all(words.map(lemma));
      if (bases.includes(null)) return { status: "nonNoun", fields: bases.map((base) => base === null), words };

      let sharedMeaning = null;
      if (bases[0] !== bases[1]) {
        const [a, b] = await Promise.all(bases.map(sense));
        if (a && a.offset === b?.offset) sharedMeaning = a.gloss;
      }
      return { status: "ok", words, sharedMeaning };
    },
  };
}

export const formatScore = (score) => score.toFixed(1);
