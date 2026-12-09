import { createModel, formatScore } from "./similarity.mjs";
import { pickNoun, suggestPairs } from "./word-pairs.mjs";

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

// The game score comes from Jev through the site's API route, which keeps the API key on the server.
async function fetchGameScore(first, second) {
  const response = await fetch(`/api/score?${new URLSearchParams({ first, second })}`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "The score is temporarily unavailable.");
  return body;
}
let latestRequest = 0;

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let rolling = null;

// state: "empty" before the first comparison, "loading" while waiting, "error" with no score, or "scored".
function displayScore(score, caption, meaning = null, state = score === null ? "error" : "scored") {
  const gauge = get("gauge");
  const angle = `${(score ?? 0) * 1.8}deg`;
  const settling = resultPanel.dataset.state === "loading" && state !== "loading";
  if (settling) {
    // Stop the sweep where the needle is now, then glide from there to the score on the next frame.
    gauge.style.setProperty("--angle", getComputedStyle(gauge).getPropertyValue("--angle"));
  }
  clearInterval(rolling);
  resultPanel.dataset.state = state;
  const scoreText = get("score");
  if (state === "loading") {
    scoreText.textContent = "…";
    if (!reducedMotion.matches) {
      // The number follows the sweeping needle, like a meter searching for its reading.
      rolling = setInterval(() => {
        scoreText.textContent = String(Math.round(parseFloat(getComputedStyle(gauge).getPropertyValue("--angle")) / 1.8));
      }, 50);
    }
  } else {
    scoreText.textContent = score !== null ? formatScore(score) : state === "empty" ? "?" : "–";
  }
  if (settling) requestAnimationFrame(() => requestAnimationFrame(() => {
    if (resultPanel.dataset.state === state) gauge.style.setProperty("--angle", angle);
  }));
  else gauge.style.setProperty("--angle", angle);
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
  displayScore(null, "Measuring the distance…", null, "loading");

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

    const game = await fetchGameScore(...result.words);
    if (request !== latestRequest) return;
    displayScore(game.score, result.words.join(" · "), result.sharedMeaning);
  } catch (error) {
    if (request !== latestRequest) return;
    displayError(error.message ?? "Try comparing the words again.", []);
    displayScore(null, "The score is temporarily unavailable.");
  } finally {
    if (request === latestRequest) resultPanel.setAttribute("aria-busy", "false");
  }
}

function tryWords(pair) {
  pair.forEach((word, index) => { inputs[index].value = word; });
  void compare();
}

get("comparison-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void compare();
});

inputs.forEach((input) => input.addEventListener("input", clearError));

// Each random button fills its own field with a noun that differs from the other field,
// then compares once both fields have a word.
for (const button of document.querySelectorAll(".random")) {
  button.addEventListener("click", () => {
    const index = Number(button.dataset.field);
    const other = inputs[1 - index].value.trim().toLowerCase();
    inputs[index].value = pickNoun([other, inputs[index].value.trim().toLowerCase()]);
    button.blur();
    clearError();
    if (other) void compare();
  });
}

// Reference pairs with no word in common, chosen again on every page load. As many as fit
// on two rows are shown, rechecked when the window is resized.
const suggestions = suggestPairs(40).map((pair) => {
  const button = document.createElement("button");
  button.className = "chip";
  const separator = document.createElement("span");
  separator.textContent = "·";
  button.append(pair[0], separator, pair[1]);
  button.addEventListener("click", () => tryWords(pair));
  return button;
});

// Adds each pair in turn and keeps it only if the list still fits on two rows,
// so a long pair that does not fit leaves room for a shorter one after it.
function fitSuggestions() {
  const list = get("examples");
  list.replaceChildren();
  for (const chip of suggestions) {
    list.append(chip);
    if (new Set([...list.children].map((item) => item.offsetTop)).size > 2) chip.remove();
  }
}
fitSuggestions();
new ResizeObserver(() => {
  const width = get("examples").clientWidth;
  if (width !== fitSuggestions.width) { fitSuggestions.width = width; fitSuggestions(); }
}).observe(get("examples"));

// The "How it works" page links pairs here as ?first=…&second=….
const linked = ["first", "second"].map((name) => new URLSearchParams(location.search).get(name) ?? "");
displayScore(null, "How connected are two words?", null, "empty");
if (linked.every(Boolean)) tryWords(linked);
