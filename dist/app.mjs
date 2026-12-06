import { createModel, formatScore } from "./similarity.mjs";
import { examples } from "./sample.mjs";

async function readData(name) {
  const response = await fetch(new URL(`./data/${name}.json`, import.meta.url));
  if (!response.ok) throw new Error(`Could not load ${name}`);
  return response.json();
}

const model = createModel(readData, (name) => readData(`context/${name}`));
const get = (id) => document.getElementById(id);
const inputs = [get("first"), get("second")];
const errorMessage = get("form-error");
const resultPanel = get("result");
let latestRequest = 0;

function displayScore(score, caption, detail = "", meaning = null, modelName = "Paragram", relatedness = null) {
  get("meaning").hidden = true;
  get("score").textContent = score === null ? "–" : formatScore(score);
  get("gauge").style.setProperty("--angle", `${(score ?? 0) * 1.8}deg`);
  get("result-caption").textContent = caption;
  get("result-detail").textContent = detail;
  get("model-label").textContent = modelName;
  get("meaning-text").textContent = meaning ?? "";
  get("shared-meaning").hidden = !meaning;
  get("relatedness").hidden = score === null;
  get("relatedness-score").textContent = relatedness === null ? "Unavailable" : `${formatScore(relatedness)} / 100`;
}

function clearError() {
  errorMessage.hidden = true;
  inputs.forEach((input) => input.removeAttribute("aria-invalid"));
}

function displayError(message, fields) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
  fields.forEach((invalid, index) => {
    if (invalid) inputs[index].setAttribute("aria-invalid", "true");
  });
}

async function compare() {
  const request = ++latestRequest;
  clearError();
  resultPanel.setAttribute("aria-busy", "true");
  displayScore(null, "Comparing words…");

  try {
    const words = inputs.map((input) => input.value);
    const result = await model.compare(...words);
    if (request !== latestRequest) return;

    if (result.status === "invalid") {
      displayError("Enter a single English noun in each field.", result.fields);
      displayScore(null, "Enter two English nouns to get a score.");
      return;
    }

    if (result.status === "nonNoun") {
      displayError("Use an English noun for both the clue and the target.", result.fields);
      displayScore(null, "This game scores noun pairs.");
      return;
    }

    if (result.status === "missing") {
      const missing = [...new Set(result.words.filter((_, index) => result.fields[index]))];
      const labels = missing.map((word) => `“${word}”`).join(" and ");
      displayError(`${labels} ${missing.length === 1 ? "is" : "are"} outside the English model vocabulary. Try another word.`, result.fields);
      displayScore(null, "No score for this pair.");
      return;
    }

    if (result.status === "incompatible") {
      displayError("These words are available in different models. Try another pair.", []);
      displayScore(null, "No shared model for this pair.");
      return;
    }

    const pair = result.words.join(" · ");
    const modelName = result.source === "glove" ? "GloVe fallback" : "Paragram";
    const detail = result.words[0] === result.words[1] ? "Exact noun match" : result.linked ? "Includes a curated clue connection" : "Meaning and contextual connection";
    displayScore(result.combined, pair, detail, result.sharedMeaning, modelName, result.context);
    get("meaning").hidden = false;
    get("meaning-score").textContent = formatScore(result.score) + " / 100";
  } catch {
    if (request !== latestRequest) return;
    displayError("The model could not load. Try comparing the words again.", []);
    displayScore(null, "The score is temporarily unavailable.");
  } finally {
    if (request === latestRequest) resultPanel.setAttribute("aria-busy", "false");
  }
}

function tryWords(pair, jumpToForm = false) {
  pair.forEach((word, index) => { inputs[index].value = word; });
  if (jumpToForm) {
    inputs[0].focus({ preventScroll: true });
    get("compare").scrollIntoView();
  }
  void compare();
}

get("comparison-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void compare();
});

get("swap").addEventListener("click", () => {
  [inputs[0].value, inputs[1].value] = [inputs[1].value, inputs[0].value];
  void compare();
});

inputs.forEach((input) => input.addEventListener("input", clearError));

for (const pair of examples) {
  const button = document.createElement("button");
  button.className = "chip";
  const separator = document.createElement("span");
  separator.textContent = "·";
  button.append(pair[0], separator, pair[1]);
  button.addEventListener("click", () => tryWords(pair));
  get("examples").append(button);
}

function renderSample(sets) {
  let bandIndex = 4;
  const setButtons = get("benchmark-buttons");

  for (const [index, set] of sets.entries()) {
    const button = document.createElement("button");
    button.className = "benchmark";
    button.textContent = set.name;
    button.setAttribute("aria-controls", "pair-rows");
    button.addEventListener("click", () => selectSet(index));
    setButtons.append(button);
  }

  function selectSet(index) {
    Array.from(setButtons.children).forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
    const set = sets[index];
    get("group-description").textContent = set.description;
    const metrics = set.metricDisplays ?? [
      { label: "Average meaning error", value: formatScore(set.comparison.updated.error) + " pts",
        previous: "GloVe " + formatScore(set.comparison.old.error) + " pts" },
      { label: "Rank correlation", value: set.comparison.updated.correlation.toFixed(2),
        previous: "GloVe " + set.comparison.old.correlation.toFixed(2) },
    ];
    for (const [index, metric] of metrics.entries()) {
      const name = ["error", "ranking"][index];
      get(name + "-label").textContent = metric.label;
      get("new-" + name).textContent = metric.value;
      get("old-" + name).textContent = metric.previous;
    }
    const columns = set.columnLabels ?? ["Meaning", "Human", "GloVe"];
    columns.forEach((label, i) => { get("score-heading-" + i).textContent = label; });
    get("rating-range-label").textContent = set.rangeLabel ?? "Human rating range";
    get("group-buttons").setAttribute("aria-label", set.rangeLabel ?? "Human rating range");
    get("benchmark-note").textContent = set.note ??
      "SimLex-999 supplies the human meaning-similarity ratings, scaled to 0–100. Paragram was evaluated on SimLex during its development.";
    get("pair-table").setAttribute("aria-label", set.name + " scores");

    const buttons = set.groups.map((group, i) => {
      const button = document.createElement("button");
      button.className = "group";
      button.textContent = group.band;
      button.setAttribute("aria-controls", "pair-rows");
      button.addEventListener("click", () => selectBand(i));
      return button;
    });

    function selectBand(index) {
      bandIndex = index;
      buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
      const rows = set.groups[index].pairs.map(renderPair);
      get("pair-rows").replaceChildren(...rows);
    }

    get("group-buttons").replaceChildren(...buttons);
    selectBand(bandIndex);
  }

  selectSet(0);
  get("test-table").hidden = false;
}

function renderPair({ words, score, reference, human, oldScore }) {
  const row = document.createElement("tr");
  const pairCell = row.insertCell();
  const divider = document.createElement("span");
  divider.className = "pair-divider";
  divider.textContent = "·";
  pairCell.append(words[0], divider, words[1]);

  for (const value of [score, reference ?? human, oldScore]) {
    const cell = row.insertCell();
    cell.textContent = formatScore(value);
    cell.className = "pair-score";
  }

  const compare = document.createElement("button");
  compare.className = "try-pair";
  compare.textContent = "Try";
  compare.setAttribute("aria-label", `Compare ${words[0]} and ${words[1]}`);
  compare.addEventListener("click", () => tryWords(words, true));
  row.insertCell().append(compare);
  return row;
}

async function loadSample() {
  try {
    const [association, meaning] = await Promise.all([
      readData("association-results"), readData("sample-results"),
    ]);
    const nounSets = meaning.sets.filter(set => set.groups.every(group =>
      group.pairs.every(pair => pair.pos === "Noun"))).map(set => ({
        ...set, name: "Meaning · 100 noun pairs",
      }));
    renderSample([...association.sets, ...nounSets]);
    get("test-status").hidden = true;
  } catch {
    get("test-status").textContent = "The test results could not load. Reload the page to try again.";
  } finally {
    get("sample-results").setAttribute("aria-busy", "false");
  }
}

displayScore(null, "Enter two nouns to compare.");
void loadSample();
