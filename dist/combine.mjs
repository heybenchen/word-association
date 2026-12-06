import weights from "./weights.mjs";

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

// Wu–Palmer similarity uses the depth of the most specific shared ancestor.
// Every ancestor is included, so differently sized noun branches can meet.
export function nounFeatures(left, right) {
  let taxonomy = 0;
  let path = 0;
  let alternateTaxonomy = 0;
  let sharedNounSense = 0;
  let bestTaxonomy = 0;
  let ancestor = 0;
  let ancestorPath = 0;
  const totalLeft = left.reduce((sum, sense) => sum + sense[2] + 1, 0);
  const totalRight = right.reduce((sum, sense) => sum + sense[2] + 1, 0);
  for (const [i, [idA, depthA, countA, ancestorsA]] of left.entries()) {
    const lookup = new Map(ancestorsA.map(([id, distance, depth]) => [id, [distance, depth]]));
    for (const [j, [idB, depthB, countB, ancestorsB]] of right.entries()) {
      let commonDepth = 0;
      let distance = Infinity;
      for (const [id, steps, depth] of ancestorsB) {
        const match = lookup.get(id);
        if (match) {
          commonDepth = Math.max(commonDepth, depth);
          distance = Math.min(distance, steps + match[0]);
        }
      }
      const similarity = 2 * commonDepth / (depthA + depthB);
      bestTaxonomy = Math.max(bestTaxonomy, similarity);
      if (idA !== idB && (lookup.has(idB) || ancestorsB.some(([id]) => id === idA))) {
        ancestor = 1;
        ancestorPath = Math.max(ancestorPath, 1 / (1 + distance));
      }
      if (i === 0 && j === 0) {
        taxonomy = similarity;
        path = 1 / (1 + distance);
        sharedNounSense = Number(idA === idB);
      }
      const evidence = Math.sqrt((countA + 1) * (countB + 1) / (totalLeft * totalRight));
      alternateTaxonomy = Math.max(alternateTaxonomy, similarity * evidence);
    }
  }
  return { taxonomy, path, alternateTaxonomy, sharedNounSense, bestTaxonomy, ancestor, ancestorPath };
}
