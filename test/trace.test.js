import test from "node:test";
import assert from "node:assert/strict";
import { trace } from "../src/trace.js";

const words = (prefix, n = 30) => Array.from({ length: n }, (_, i) => prefix + i).join(" ");
const a = words("a");
const b = words("b");
const compare = (...texts) => trace(texts.map((text, i) => ({ id: String(i), text })));
const early = "2024-02-29T00:00:00Z";
const late = "2024-03-01T00:00:00Z";

test("exact threshold, including the final token", () => {
  for (const n of [23, 24, 25]) {
    const text = words("k", n);
    const r = compare(text, text);
    assert.equal(r.pairs.length, Number(n >= 24));
    assert.equal(r.documents[0].limited, n < 24);
    if (n >= 24) assert.deepEqual(r.pairs[0].coveredWords, [n, n]);
  }
});

test("edited lead and Unicode normalization preserve line references", () => {
  const accented = "café réseau " + a;
  const [e] = compare(accented, "BREAKING\r\n\n" + accented.toUpperCase().normalize("NFD").replaceAll(" ", ", ")).pairs[0].evidence;
  assert.deepEqual(e.right, { lines: [3, 3], words: [2, 33] });
  assert.deepEqual(e.left, { lines: [1, 1], words: [1, 32] });
});

test("cut and reordered sections stay separate", () => {
  const [p] = compare(a + " " + b, b + " " + a).pairs;
  assert.equal(p.runs, 2);
  assert.equal(p.evidence[0].right.words[0], 31);
  assert.equal(p.coveredWords[1], 60);
});

test("an inserted negation breaks the match at that word", () => {
  const [p] = compare(a + " " + b, a + " not " + b).pairs;
  assert.deepEqual(p.evidence.map(e => e.right.words), [[1, 30], [32, 61]]);
  assert.deepEqual(p.coveredWords, [60, 60]);
});

test("a phrase that occurs twice does not split the passage around it", () => {
  const phrase = words("p", 9);
  const text = [a, phrase, b, phrase, words("c")].join(" ");
  const [p] = compare(text, "lead " + text).pairs;
  assert.equal(p.runs, 1);
  assert.deepEqual(p.evidence, [{ length: 108,
    left: { words: [1, 108], lines: [1, 1] }, right: { words: [2, 109], lines: [1, 1] } }]);
  const [edited] = compare(text, text.replace("b5", "x")).pairs;
  assert.deepEqual(edited.evidence.map(e => e.left.words), [[46, 108], [1, 44]]);
});

test("duplicate passages do not multiply counts", () => {
  assert.equal(compare(a, a + " " + a).pairs.length, 0);
  assert.equal(compare("ha ".repeat(100), "ha ".repeat(100)).documents[0].limited, true);
});

test("a roundup matches two stories without connecting them", () => {
  const r = compare(a, a + " " + b, b);
  assert.deepEqual(r.pairs.map(p => p.ids), [["0", "1"], ["1", "2"]]);
  assert.equal(r.documents[1].sharedWords, 60);
  assert.equal(r.documents[1].matches.length, 2);
});

test("overlapping positions across three copies are counted once", () => {
  assert.deepEqual(compare(a, a, a).documents.map(d => d.sharedWords), [30, 30, 30]);
});

test("long common passage in longer articles stays partial", () => {
  const [p] = compare(a + " " + b, a + " " + words("c")).pairs;
  assert.equal(p.level, "partial");
  assert.equal(compare(a, a + " " + b).pairs[0].level, "substantial");
});

test("only three longest spans returned, all count", () => {
  const chunks = [20, 22, 21, 23].map((n, i) => words("part" + i + "x", n));
  const [p] = compare(chunks.join(" alpha "), chunks.join(" beta ")).pairs;
  assert.deepEqual(p.evidence.map(e => e.length), [23, 22, 21]);
  assert.equal(p.runs, 4);
  assert.equal(p.coveredWords[0], 86);
});

test("dates and supplied credit remain separate from wording", () => {
  const r = trace([{ id: "x", text: a, credits: ["y"], published: early },
    { id: "y", text: a, published: late }, { id: "z", text: a, published: early }]);
  assert.deepEqual(r.pairs.map(p => p.earlier), ["x", null, "z"]);
  assert.equal(r.attributions[0].laterCredit, true);
  assert.equal(r.attributions[0].circular, false);
  assert.equal(compare(a, a).pairs[0].earlier, null);
});

test("a day without a time gives an order only if it is clear", () => {
  const earlier = (x, y) => trace([{ id: "x", text: a, published: x }, { id: "y", text: a, published: y }]).pairs[0].earlier;
  assert.equal(earlier("2026-05-12", "2026-05-13"), "x");
  assert.equal(earlier("2027-01-01", "2026-12-31"), "y");
  assert.equal(earlier("2026-05-12", "2026-05-12"), null);
  // Somewhere on earth, 12 May lasts from 10:00 UTC on 11 May to 12:00 UTC on 13 May.
  assert.equal(earlier("2026-05-12", "2026-05-13T11:59:59Z"), null);
  assert.equal(earlier("2026-05-12", "2026-05-13T12:00:00Z"), "x");
  assert.equal(earlier("2026-05-11T10:00:00Z", "2026-05-12"), null);
  assert.equal(earlier("2026-05-11T09:59:59Z", "2026-05-12"), "x");

  const { attributions } = trace([{ id: "x", text: a, credits: ["y"], published: "2026-05-12" },
    { id: "y", text: a, credits: ["x"], published: "2026-05-13" }]);
  assert.deepEqual(attributions.map(edge => edge.laterCredit), [true, false]);
});

test("indirect circular credits even with no overlap", () => {
  const r = trace([{ id: "x", text: a, credits: ["y"] }, { id: "y", text: b, credits: ["z"] },
    { id: "z", text: words("c"), credits: ["x"] }]);
  assert.ok(r.attributions.every(edge => edge.circular && !edge.matched));
  assert.equal(r.pairs.length, 0);
});

test("reject invalid metadata rather than dropping it", () => {
  for (const override of [{ id: "y" }, { id: "bad\nname" }, { text: "..." }, { file: "file" },
    { credits: ["x"] }, { credits: ["missing"] }, { credits: ["y", "y"] },
    { published: "2025-02-29T00:00:00Z" }, { published: "noon" }, { published: "2025-02-29" },
    { published: "2025-02" }, { published: "2025-02-28Z" }, { published: 20250228 }]) {
    assert.throws(() => trace([{ id: "x", text: a, ...override }, { id: "y", text: b }]));
  }
});

test("enforce workload bounds", () => {
  assert.throws(() => compare(a));
  assert.throws(() => compare(...Array(41).fill(a)));
  assert.throws(() => compare("x ".repeat(100000), a), /100000/);
  assert.throws(() => compare("x".repeat(513), b), /Oversized/);
});

test("full sequence equality recovers ambiguous regions between unique anchors", () => {
  const text = a + " " + "repeat ".repeat(60) + b;
  const [p] = compare(text, text.toUpperCase()).pairs;
  assert.equal(p.sameWords, true);
  assert.deepEqual(p.coveredWords, [120, 120]);
  assert.equal(p.runs, 1);
  assert.equal(compare(a, a + " extra").pairs[0].sameWords, false);
});

test("a change every few words does not hide a copy", () => {
  const text = words("k", 60).split(" ");
  const edited = text.map((word, i) => i % 5 === 4 ? "x" + i : word).join(" ");
  const [p] = compare(text.join(" "), "lead " + edited).pairs;
  assert.deepEqual([p.level, p.coveredWords, p.runs], ["substantial", [48, 48], 12]);
  assert.deepEqual(p.passages, [{ length: 48,
    left: { words: [1, 59], lines: [1, 1] }, right: { words: [2, 60], lines: [1, 1] } }]);
  assert.deepEqual(p.evidence.map(e => e.left.words), [[1, 4], [6, 9], [11, 14]]);
  // A word left out on one side and a sentence added on the other belong to the same passage.
  const cut = text.filter((_, i) => i !== 9).join(" ").replace("k20", words("new", 11) + " k20");
  assert.deepEqual(compare(text.join(" "), cut).pairs[0].passages.map(p => [p.length, p.left.words, p.right.words]),
    [[59, [1, 60], [1, 70]]]);
});

test("everything that is not shared is listed in the order of the left text", () => {
  const places = p => p.differences.map(({ left, right }) => [left?.words ?? null, right?.words ?? null]);
  const c = words("c"), left = ["lead in", a, "is not", b, words("cut", 40), c].join(" ");
  const [p] = compare(left, [a, "was", b, c, "The end"].join("\n")).pairs;
  assert.deepEqual(p.differences, [
    { left: { words: [1, 2], lines: [1, 1] }, right: null },
    { left: { words: [33, 34], lines: [1, 1] }, right: { words: [31, 31], lines: [2, 2] } },
    { left: { words: [65, 104], lines: [1, 1] }, right: null },
    { left: null, right: { words: [92, 93], lines: [5, 5] } }
  ]);
  assert.equal(p.moreDifferences, 0);
  // Sections in another order have no common place for the words around them.
  assert.deepEqual(places(compare([a, "x", b, "y", c].join(" "), [c, "v", a, "w", b].join(" ")).pairs[0]),
    [[[31, 31], [62, 62]], [[62, 62], null], [null, [31, 31]]]);
  assert.deepEqual(places(compare(a, a.toUpperCase()).pairs[0]), []);
});

test("a long list of differences is cut and says so", () => {
  const text = words("k", 366).split(" ");
  const [p] = compare(text.join(" "), text.map((word, i) => i % 6 === 5 ? "x" + i : word).join(" ")).pairs;
  assert.deepEqual([p.differences.length, p.moreDifferences], [50, 11]);
  assert.deepEqual(p.differences[49].left.words, [300, 300]);
});

test("a preview shows the whole word or amount, and nothing that controls a terminal", () => {
  const texts = [a + " The mayor can’t pay $1,500 a day. " + b, a + " The mayor can pay\n$1,600\u001b\u202e a day. " + b + " " + words("end", 20)];
  const rows = texts.map((text, i) => ({ id: String(i), text }));
  const previews = options => trace(rows, options).pairs[0].differences.map(d => [d.left?.preview, d.right?.preview]);
  assert.deepEqual(previews({ excerpts: true }), [["can’t", undefined], ["$1,500", "$1,600"], [undefined, words("end", 16)]]);
  assert.deepEqual(previews(), [[undefined, undefined], [undefined, undefined], [undefined, undefined]]);
});

test("soft hyphens do not change a word", () => {
  assert.equal(compare("Ozeandampfer " + a, "Ozean\u00addampfer " + a).pairs[0].sameWords, true);
});

test("common phrases far apart are not a match", () => {
  const phrases = (n, size, other) => Array.from({ length: n }, (_, i) =>
    words("same" + i + "x", size) + " " + words(other + i + "x", 13)).join(" ");
  assert.equal(compare(phrases(12, 7, "a"), phrases(12, 7, "b")).pairs.length, 0);
  assert.equal(compare(phrases(3, 8, "a"), phrases(3, 8, "b")).pairs.length, 0);
  assert.deepEqual(compare(phrases(3, 11, "a"), phrases(3, 11, "b")).pairs[0].passages.map(p => p.left.words),
    [[1, 11], [25, 35], [49, 59]]);
});

test("a statement in quotation marks is not a shared story", () => {
  const quote = words("q", 30);
  const r = compare(a + ' "' + quote + '," she said.', b + " “" + quote + "” " + words("c"));
  assert.deepEqual([r.pairs[0].level, r.pairs[0].quotedWords, r.pairs[0].evidence[0].quotedWords], ["quotes", 30, 30]);
  assert.deepEqual(r.documents.map(d => d.quotedWords), [30, 30]);
  // One of the articles can print the statement without the marks.
  assert.equal(compare(a + " “" + quote + "”", quote + " " + b).pairs[0].level, "quotes");
  const [copy] = compare(a + " “" + quote + "”", a + " “" + quote + "” " + b).pairs;
  assert.deepEqual([copy.level, copy.coveredWords, copy.quotedWords], ["substantial", [60, 60], 30]);
  assert.equal(compare("“" + quote + "”", "“" + quote + "”").pairs[0].level, "substantial");
  assert.equal("quotedWords" in compare(a, a).pairs[0].evidence[0], false);
  // One changed word does not turn a short report into a quotation.
  const brief = "“" + quote + "” " + words("d", 12);
  assert.equal(compare(brief, brief.replace("d5", "x")).pairs[0].level, "substantial");
});
