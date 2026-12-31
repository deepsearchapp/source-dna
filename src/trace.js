// An anchor is a sequence of words with exactly one position in each text.
// Repeated sequences cannot reliably align two passages.
const WIDTH = 8;
const MIN_WORDS = 24;
const MIN_ANCHORS = 12;
const SUBSTANTIAL = 0.55;
const limits = { documents: 40, words: 100000 };
const fields = new Set(["id", "text", "published", "credits"]);

function timestamp(value) {
  if (typeof value !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) ||
      !Number.isFinite(Date.parse(value))) return false;
  return new Date(value).toISOString() === value.replace("Z", ".000Z");
}

function prepare(rows) {
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > limits.documents)
    throw Error("Supply a JSON array of 2 to 40 documents.");
  const ids = new Set();
  let count = 0;
  const docs = rows.map((row, index) => {
    if (!row || typeof row.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(row.id))
      throw Error("Invalid id at record " + (index + 1) + ". Use 1–64 ASCII letters, digits, dots, dashes or underscores, starting with a letter or digit.");
    const { id, text, published = null, credits = [] } = row;
    if (ids.has(id)) throw Error("Duplicate id " + id);
    ids.add(id);
    if (Object.keys(row).some(key => !fields.has(key))) throw Error("Unexpected field on " + id);
    if (typeof text !== "string") throw Error("Expected plain text on " + id);
    if (published !== null && !timestamp(published))
      throw Error("Expected a UTC timestamp like 2026-01-01T12:00:00Z on " + id);
    if (!Array.isArray(credits) || credits.length >= rows.length || new Set(credits).size !== credits.length)
      throw Error("Expected a list of distinct source IDs in credits on " + id);

    const tokens = [];
    let lineNumber = 0;
    for (const line of text.split(/\r\n?|\n|\u2028|\u2029/u)) {
      lineNumber++;
      for (const [raw] of line.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)) {
        if (++count > limits.words) throw Error("Limit exceeded (100000 words total).");
        if (raw.length > 512) throw Error("Oversized token on " + id + ". Use plain article text.");
        tokens.push({ raw, key: raw.normalize("NFC").toLowerCase(), line: lineNumber });
      }
    }
    if (!tokens.length) throw Error("No words on " + id);
    const anchors = new Map();
    for (let i = 0; i <= tokens.length - WIDTH; i++) {
      const key = tokens.slice(i, i + WIDTH).map(t => t.key).join(" ");
      anchors.set(key, anchors.has(key) ? -1 : i);
    }
    return { id, published, credits, tokens, anchors, shared: new Uint8Array(tokens.length) };
  });
  for (const doc of docs)
    if (doc.credits.some(id => id === doc.id || !ids.has(id)))
      throw Error("Unknown or self credit on " + doc.id);
  return docs;
}

function range(doc, start, length) {
  return {
    words: [start + 1, start + length],
    lines: [doc.tokens[start].line, doc.tokens[start + length - 1].line]
  };
}

function covered(mask) {
  return mask.reduce((total, bit) => total + bit, 0);
}

function compare(a, b, excerpts) {
  const hits = [];
  let anchors = 0;
  // Map insertion order follows the left document. Windows that overlap or touch
  // at the same offset on BOTH sides extend a run, so a phrase that occurs twice
  // does not split it. Edits and rearrangements split the evidence.
  for (const [key, i] of a.anchors) {
    if (i < 0) continue;
    const j = b.anchors.get(key);
    if (j === undefined || j < 0) continue;
    anchors++;
    const prev = hits.at(-1);
    if (prev && i - prev.i === j - prev.j && i <= prev.i + prev.n)
      prev.n = i - prev.i + WIDTH;
    else hits.push({ i, j, n: WIDTH });
  }
  if (anchors < MIN_ANCHORS) return;
  // If the complete sequence is identical there is no ambiguity about
  // alignment, including repeated sections between unique anchors.
  const sameWords = a.tokens.length === b.tokens.length &&
    a.tokens.every((t, i) => t.key === b.tokens[i].key);
  if (sameWords) {
    hits.length = 0;
    hits.push({ i: 0, j: 0, n: a.tokens.length });
  }
  const left = new Uint8Array(a.tokens.length);
  const right = new Uint8Array(b.tokens.length);
  for (const { i, j, n } of hits) {
    left.fill(1, i, i + n);
    right.fill(1, j, j + n);
  }
  const counts = [covered(left), covered(right)];
  if (Math.min(...counts) < MIN_WORDS) return;
  const ratios = [counts[0] / left.length, counts[1] / right.length];
  for (const { i, j, n } of hits) {
    a.shared.fill(1, i, i + n);
    b.shared.fill(1, j, j + n);
  }
  hits.sort((x, y) => y.n - x.n || x.i - y.i);
  const earlier = a.published && b.published && a.published !== b.published
    ? (a.published < b.published ? a.id : b.id) : null;
  return {
    ids: [a.id, b.id], sameWords,
    level: Math.max(...ratios) >= SUBSTANTIAL ? "substantial" : "partial",
    coveredWords: counts,
    totalWords: [left.length, right.length],
    earlier,
    runs: hits.length,
    evidence: hits.slice(0, 3).map(({ i, j, n }) => ({
      length: n, left: range(a, i, n), right: range(b, j, n),
      ...(excerpts ? { preview: a.tokens.slice(i, i + Math.min(n, 16)).map(t => t.raw).join(" ") } : {})
    }))
  };
}

// Treat a credit as a supplied assertion, even when its text matches.
// Check whether following other declared credits brings us back to the start.
function auditCredits(documents) {
  const byId = new Map(documents.map(d => [d.id, d]));
  function reaches(id, target, visited) {
    if (id === target) return true;
    if (visited.has(id)) return false;
    visited.add(id);
    return byId.get(id).credits.some(next => reaches(next, target, visited));
  }
  return documents.flatMap(from => from.credits.map(id => {
    const to = byId.get(id);
    return {
      from: from.id, to: id,
      matched: from.matches.includes(id),
      circular: reaches(id, from.id, new Set()),
      laterCredit: Boolean(from.published && to.published && from.published < to.published)
    };
  }));
}

export function trace(rows, { excerpts = false } = {}) {
  const docs = prepare(rows);
  const pairs = [];
  for (let i = 0; i < docs.length; i++) {
    for (const other of docs.slice(i + 1)) {
      const pair = compare(docs[i], other, excerpts);
      if (pair) pairs.push(pair);
    }
  }
  const documents = docs.map(({ id, tokens, published, shared, credits, anchors }) => ({
    id, published, credits, words: tokens.length, sharedWords: covered(shared),
    limited: tokens.length < MIN_WORDS || [...anchors.values()].filter(i => i >= 0).length < MIN_ANCHORS,
    matches: pairs.filter(p => p.ids.includes(id)).map(p => p.ids.find(other => other !== id))
  }));
  return {
    schema: "source-dna/1",
    rules: { window: WIDTH, minAnchors: MIN_ANCHORS, minWords: MIN_WORDS, substantial: SUBSTANTIAL },
    documents, pairs, attributions: auditCredits(documents),
    caution: "Shared wording alone cannot establish authorship, direction or independent reporting."
  };
}
