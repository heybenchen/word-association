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

function displayScore(score, caption, meaning = null) {
  get("score-breakdown").hidden = true;
  get("score").textContent = score === null ? "–" : formatScore(score);
  get("gauge").style.setProperty("--angle", `${(score ?? 0) * 1.8}deg`);
  get("result-caption").textContent = caption;
  get("meaning-text").textContent = meaning ?? "";
  get("shared-meaning").hidden = !meaning;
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
    displayScore(result.combined, pair, result.sharedMeaning);
    renderBreakdown(result.breakdown);
  } catch {
    if (request !== latestRequest) return;
    displayError("The model could not load. Try comparing the words again.", []);
    displayScore(null, "The score is temporarily unavailable.");
  } finally {
    if (request === latestRequest) resultPanel.setAttribute("aria-busy", "false");
  }
}

function renderBreakdown(breakdown) {
  const container = get("score-calculation");
  const rows = [];
  function row(label, detail, value, className = "") {
    const item = document.createElement("div");
    item.className = "calculation-row " + className;
    const term = document.createElement("dt");
    term.textContent = label;
    if (detail) {
      const description = document.createElement("small");
      description.textContent = detail;
      term.append(description);
    }
    if (className === "selected") {
      const selected = document.createElement("span");
      selected.className = "calculation-choice";
      selected.textContent = "Selected";
      term.append(selected);
    }
    const amount = document.createElement("dd");
    amount.textContent = value;
    item.append(term, amount);
    rows.push(item);
  }

  if (breakdown.identical) {
    row("Identical words", "The words match, ignoring case and surrounding spaces.", "100.0");
  } else {
    row("Meaning contribution",
      formatScore(breakdown.meaning) + " × " + Math.round(breakdown.meaningWeight * 100) + "%",
      formatScore(breakdown.meaningContribution));
    row("Association contribution",
      formatScore(breakdown.association) + " × " + Math.round(breakdown.associationWeight * 100) + "%",
      "+ " + formatScore(breakdown.associationContribution));
    row("Weighted blend", formatScore(breakdown.meaningContribution) + " + " + formatScore(breakdown.associationContribution),
      formatScore(breakdown.weightedBlend), breakdown.winningRule === "weighted" ? "selected" : "");

    row("Meaning minimum", "",
      formatScore(breakdown.meaning), breakdown.winningRule === "meaning" ? "selected" : "");
    if (breakdown.context !== null) {
      row("Context blend",
        "25% × " + formatScore(breakdown.meaning) + " + 75% × " + formatScore(breakdown.context),
        formatScore(breakdown.contextBlend), breakdown.winningRule === "context" ? "selected" : "");
    } else {
      row("Context blend", "Contextual relatedness is unavailable.", "Unavailable");
    }
    if (breakdown.clueMinimum !== null) {
      row("Curated connection minimum", "Known clue pair.",
        formatScore(breakdown.clueMinimum), breakdown.winningRule === "clue" ? "selected" : "");
    }
    row("Highest candidate", "",
      formatScore(breakdown.highestCandidate), "calculation-total");
    if (breakdown.limitApplied) {
      row("Distinct-word limit", "Different words can score at most 99.", "99.0");
    }
  }
  row("Final score", "", formatScore(breakdown.final), "calculation-final");
  container.replaceChildren(...rows);
  get("score-breakdown").hidden = false;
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

function renderSample(set) {
  get("group-description").textContent = set.description;
  for (const [index, metric] of set.metricDisplays.entries()) {
    const name = ["error", "ranking"][index];
    get(name + "-label").textContent = metric.label;
    get("new-" + name).textContent = metric.value;
  }
  set.columnLabels.forEach((label, index) => {
    get("score-heading-" + index).textContent = label;
  });
  get("rating-range-label").textContent = set.rangeLabel;
  get("group-buttons").setAttribute("aria-label", set.rangeLabel);
  get("benchmark-note").textContent = set.note;

  const buttons = set.groups.map((group, index) => {
    const button = document.createElement("button");
    button.className = "group";
    button.textContent = group.band;
    button.setAttribute("aria-controls", "pair-rows");
    button.addEventListener("click", () => selectBand(index));
    return button;
  });

  function selectBand(index) {
    buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
    get("pair-rows").replaceChildren(...set.groups[index].pairs.map(renderPair));
  }

  get("group-buttons").replaceChildren(...buttons);
  selectBand(4);
  get("test-table").hidden = false;
}

function renderPair({ words, score, reference }) {
  const row = document.createElement("tr");
  const pairCell = row.insertCell();
  const divider = document.createElement("span");
  divider.className = "pair-divider";
  divider.textContent = "·";
  pairCell.append(words[0], divider, words[1]);

  for (const value of [score, reference]) {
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
    const association = await readData("association-results");
    renderSample(association.sets[0]);
    get("test-status").hidden = true;
  } catch {
    get("test-status").textContent = "The test results could not load. Reload the page to try again.";
  } finally {
    get("sample-results").setAttribute("aria-busy", "false");
  }
}

displayScore(null, "Enter two nouns to compare.");
void loadSample();
