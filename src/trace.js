import { findPassages, rules, windows } from "./passages.js";
import { quotations } from "./quotes.js";

const MIN_WORDS = 24;
const MIN_WORTH = 12;
const SUBSTANTIAL = 0.55;
const limits = { documents: 40, words: 100000, differences: 50 };
const fields = new Set(["id", "text", "published", "credits"]);

// These scripts have no spaces between words, so a dictionary that comes with Node.js finds the words.
const scripts = ["Han", "Hiragana", "Katakana", "Thai", "Lao", "Khmer", "Myanmar"].map(name => "\\p{Script=" + name + "}").join("");
const unspaced = new RegExp("[" + scripts + "]", "u");
const dictionary = new Intl.Segmenter(undefined, { granularity: "word" });
// What belongs to a word on its left and right, up to the next space or the next word of such a script.
const partBefore = new RegExp("[^\\s" + scripts + "]*$", "u"), partAfter = new RegExp("^[^\\s" + scripts + "]*", "u");

// The words and line breaks of a text.
function* split(text) {
  for (const { 0: raw, index } of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*|\n/gu)) {
    if (!unspaced.test(raw)) yield { raw, index };
    else for (const part of dictionary.segment(raw)) yield { raw: part.segment, index: index + part.index };
  }
}

// A time in UTC such as 2026-05-12T07:00:00Z, or a day such as 2026-05-12.
function isDate(value) {
  if (typeof value !== "string" ||
      !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\dZ)?$/.test(value) ||
      !Number.isFinite(Date.parse(value))) return false;
  return new Date(value).toISOString().startsWith(value.replace("Z", ""));
}

// Two days are compared as they are. Next to a time, a day is the one at the place of publication.
// It can begin 14 hours earlier and end 12 hours later than in UTC.
const HOUR = 3600000;
function isBefore({ published: a }, { published: b }) {
  if (!a || !b) return false;
  if (a.length === b.length) return a < b;
  return a.length > b.length
    ? Date.parse(a) < Date.parse(b) - 14 * HOUR
    : Date.parse(a) + 36 * HOUR <= Date.parse(b);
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
    if (published !== null && !isDate(published))
      throw Error("Expected a day like 2026-01-01 or a UTC timestamp like 2026-01-01T12:00:00Z on " + id);
    if (!Array.isArray(credits) || credits.length >= rows.length || new Set(credits).size !== credits.length)
      throw Error("Expected a list of distinct source IDs in credits on " + id);

    const tokens = [];
    // A soft hyphen only shows where a word may break at the end of a line.
    const plain = text.replace(/\r\n?|\u2028|\u2029/gu, "\n").replaceAll("\u00ad", "");
    let line = 1;
    for (const { raw, index } of split(plain)) {
      if (raw === "\n") { line++; continue; }
      if (++count > limits.words) throw Error("Limit exceeded (100000 words total).");
      if (raw.length > 512) throw Error("Oversized token on " + id + ". Use plain article text.");
      tokens.push({ raw, index, line });
    }
    if (!tokens.length) throw Error("No words on " + id);
    const inside = quotations(plain);
    for (const token of tokens) token.quoted = inside[token.index];
    const words = tokens.map(t => t.raw.normalize("NFKC").toLowerCase());
    return { id, published, credits, plain, tokens, words, windows: windows(words),
      shared: new Uint8Array(words.length), quoted: new Uint8Array(words.length) };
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

const total = (list, key) => list.reduce((sum, item) => sum + item[key], 0);

// The first seven words of a passage add nothing, so a few common phrases are not enough.
function qualifies(passages) {
  const worth = total(passages, "worth") - passages.length * (rules.minPassage - 1);
  return worth >= MIN_WORTH && total(passages.flatMap(p => p.runs), "n") >= MIN_WORDS;
}

// Words without the punctuation between them.
const phrase = tokens => tokens.map(({ raw, index }, k) => {
  const before = tokens[k - 1];
  return (before && index > before.index + before.raw.length ? " " : "") + raw;
}).join("");

// The three spans with the most shared words. A span reaches from its first run to its last.
function longest(a, b, spans, excerpts) {
  return spans.map(runs => ({ runs, length: total(runs, "n"), quoted: total(runs, "quoted") }))
    .sort((x, y) => y.length - x.length || x.runs[0].i - y.runs[0].i)
    .slice(0, 3)
    .map(({ runs, length, quoted }) => {
      const { i, j } = runs[0], last = runs.at(-1);
      const left = range(a, i, last.i + last.n - i), right = range(b, j, last.j + last.n - j);
      return {
        length, left, right,
        ...(quoted ? { quotedWords: quoted } : {}),
        ...(excerpts ? { preview: phrase(a.tokens.slice(i, Math.min(i + 16, left.words[1]))) } : {})
      };
    });
}

// Up to 16 words as they are in the text. Where only a part of a word or an amount differs,
// the whole of it is shown, as in can't or $1,500.
function quote({ plain, tokens }, { words: [first, last] }) {
  const from = tokens[first - 1].index, end = tokens[Math.min(last, first + 15) - 1], to = end.index + end.raw.length;
  const [before] = plain.slice(Math.max(from - 12, 0), from).match(partBefore);
  const [after] = plain.slice(to, to + 12).match(partAfter);
  return (before + plain.slice(from, to) + after).replace(/\s+/g, " ").replace(/\p{C}/gu, "").slice(0, 200);
}

// Everything that two texts don't share, in the order of the left one. What lies between the same
// two runs on both sides belongs together. Where one text has more than the other, one side is null.
function differences(a, b, runs) {
  const first = { i: 0, j: 0, n: 0 }, end = { i: a.words.length, j: b.words.length, n: 0 };
  const gaps = (doc, side) => [...runs, end].sort((x, y) => x[side] - y[side]).map((after, k, order) => {
    const before = order[k - 1] ?? first, start = before[side] + before.n, length = after[side] - start;
    return { before, after, part: length ? range(doc, start, length) : null };
  });
  const right = new Map(gaps(b, "j").map(gap => [gap.before, gap]));
  const list = gaps(a, "i").map(({ before, after, part }) => {
    const other = right.get(before);
    if (other.after !== after) return { before, left: part, right: null };
    right.delete(before);
    return { before, left: part, right: other.part };
  });
  for (const { before, part } of right.values()) list.push({ before, left: null, right: part });
  return list.filter(({ left, right }) => left || right)
    .sort((x, y) => x.before.i + x.before.n - y.before.i - y.before.n)
    .map(({ left, right }) => ({ left, right }));
}

function compare(a, b, excerpts) {
  const passages = findPassages(a, b);
  if (!qualifies(passages)) return;
  // If the complete sequence is identical there is no ambiguity about
  // alignment, including repeated sections between unique windows.
  const sameWords = a.words.length === b.words.length && a.words.every((word, i) => word === b.words[i]);
  const spans = sameWords ? [[{ i: 0, j: 0, n: a.words.length }]] : passages.map(p => p.runs);
  const runs = spans.flat();
  for (const run of runs) {
    run.quoted = 0;
    for (let i = run.i, j = run.j; i < run.i + run.n; i++, j++) {
      a.shared[i] = b.shared[j] = 1;
      if (!a.tokens[i].quoted && !b.tokens[j].quoted) continue;
      a.quoted[i] = b.quoted[j] = 1;
      run.quoted++;
    }
  }
  const words = total(runs, "n"), quotedWords = total(runs, "quoted");
  // The other shared words have to be few, and also a small part of the shorter text.
  const shorter = Math.min(a.words.length, b.words.length), others = words - quotedWords;
  const quotesOnly = !sameWords && others < MIN_WORDS && others <= SUBSTANTIAL * (shorter - quotedWords);
  const different = differences(a, b, runs);
  const shown = (doc, part) => part && excerpts ? { ...part, preview: quote(doc, part) } : part;
  const earlier = isBefore(a, b) ? a.id : isBefore(b, a) ? b.id : null;
  return {
    ids: [a.id, b.id], sameWords,
    level: quotesOnly ? "quotes" : words >= SUBSTANTIAL * shorter ? "substantial" : "partial",
    coveredWords: [words, words],
    totalWords: [a.words.length, b.words.length],
    quotedWords,
    earlier,
    passages: longest(a, b, spans, excerpts),
    runs: runs.length,
    evidence: longest(a, b, runs.map(run => [run]), excerpts),
    differences: different.slice(0, limits.differences)
      .map(({ left, right }) => ({ left: shown(a, left), right: shown(b, right) })),
    moreDifferences: Math.max(different.length - limits.differences, 0)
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
      laterCredit: isBefore(from, to)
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
  const documents = docs.map(doc => ({
    id: doc.id, published: doc.published, credits: doc.credits,
    words: doc.words.length, sharedWords: covered(doc.shared), quotedWords: covered(doc.quoted),
    limited: !qualifies(findPassages(doc, doc)),
    matches: pairs.filter(p => p.ids.includes(doc.id)).map(p => p.ids.find(other => other !== doc.id))
  }));
  return {
    schema: "source-dna/1",
    rules: { ...rules, minWorth: MIN_WORTH, minWords: MIN_WORDS, substantial: SUBSTANTIAL },
    documents, pairs, attributions: auditCredits(documents),
    caution: "Shared wording alone cannot establish authorship, direction or independent reporting."
  };
}
