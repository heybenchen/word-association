import { formatScore } from "./similarity.mjs";

const get = (id) => document.getElementById(id);

async function readData(name) {
  const response = await fetch(new URL(`./data/${name}.json`, import.meta.url));
  if (!response.ok) throw new Error(`Could not load ${name}`);
  return response.json();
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

  const link = document.createElement("a");
  link.className = "try-pair";
  link.textContent = "Try";
  link.href = `./?${new URLSearchParams({ first: words[0], second: words[1] })}`;
  link.setAttribute("aria-label", `Compare ${words[0]} and ${words[1]}`);
  row.insertCell().append(link);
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

void loadSample();
