// A passage is a run of equal words, or several runs in the same order with small changes between them.
export const rules = {
  window: 2,        // equal words that can start a run, with one position in each text
  breakCost: 0.5,   // for each change between two runs
  changeCost: 0.4,  // and for each changed word, on the side with more of them
  maxGap: 12,       // changed words between two runs
  minPassage: 8     // words that a passage has to be worth after these costs
};
const LOOK_BACK = 50;

// The position of every window, or -1 if it occurs more than once.
// Repeated words cannot show which of their copies belong together.
export function windows(words) {
  const places = new Map();
  for (let i = 0; i + rules.window <= words.length; i++) {
    const key = words.slice(i, i + rules.window).join(" ");
    places.set(key, places.has(key) ? -1 : i);
  }
  return places;
}

// Every run of equal words that contains such a window, as long as it goes in both directions.
function findRuns(a, b) {
  const runs = [], ends = new Map();
  for (const [key, i] of a.windows) {
    const j = b.windows.get(key) ?? -1;
    if (i < 0 || j < 0 || ends.get(j - i) > i) continue;
    let from = 0, to = rules.window;
    while (i + from > 0 && j + from > 0 && a.words[i + from - 1] === b.words[j + from - 1]) from--;
    while (i + to < a.words.length && a.words[i + to] === b.words[j + to]) to++;
    ends.set(j - i, i + to);
    runs.push({ i: i + from, j: j + from, n: to - from });
  }
  return runs.sort((x, y) => x.i - y.i || x.j - y.j);
}

export function findPassages(a, b) {
  const runs = findRuns(a, b);
  for (const [k, run] of runs.entries()) {
    run.worth = run.n;
    for (const before of runs.slice(Math.max(0, k - LOOK_BACK), k)) {
      const left = run.i - before.i - before.n, right = run.j - before.j - before.n;
      const gap = Math.max(0, left, right), overlap = Math.max(0, -left, -right);
      if (gap > rules.maxGap || overlap >= run.n || run.i <= before.i || run.j <= before.j) continue;
      const worth = before.worth + run.n - overlap - rules.breakCost - rules.changeCost * gap;
      if (worth > run.worth) Object.assign(run, { worth, before });
    }
  }
  // Take the best passage first, and count each position once.
  const left = new Uint8Array(a.words.length), right = new Uint8Array(b.words.length);
  const used = new Set(), passages = [];
  for (const end of [...runs].sort((x, y) => y.worth - x.worth || x.i - y.i)) {
    const parts = [];
    let run = end;
    for (; run && !used.has(run); run = run.before) { used.add(run); parts.unshift(run); }
    const passage = { worth: end.worth - (run?.worth ?? 0), runs: [] };
    if (passage.worth < rules.minPassage) continue;
    for (const { i, j, n } of parts) {
      let start = 0;
      for (let k = 0; k <= n; k++) {
        if (k < n && !left[i + k] && !right[j + k]) { left[i + k] = right[j + k] = 1; continue; }
        if (k > start) passage.runs.push({ i: i + start, j: j + start, n: k - start });
        start = k + 1;
      }
    }
    if (passage.runs.length) passages.push(passage);
  }
  return passages;
}
