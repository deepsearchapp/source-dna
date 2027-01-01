import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const run = (args, input = "") => spawnSync(process.execPath, ["src/cli.js", ...args], {
  cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", input
});

test("demo result, no excerpt by default", () => {
  const { status, stdout, stderr } = run(["demo", "--json"]);
  assert.equal(status, 0);
  assert.equal(stderr, "");
  assert.ok(!stdout.includes("bicycles"));
  const report = JSON.parse(stdout);
  assert.equal(report.schema, "source-dna/1");
  assert.equal(report.pairs.length, 3);
  assert.deepEqual(report.documents.map(d => d.sharedWords), [47, 47, 42, 0]);
  assert.equal(report.attributions[0].matched, true);
});

test("opt-in previews and check exit", () => {
  const r = run(["--check", "trace", "examples/harbor.json", "--excerpts"]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /bicycles/);
  assert.match(r.stdout, /L2–3 words 8–54/);
});

test("an edited passage shows its range and its longest runs", () => {
  const { stdout } = run(["demo"]);
  assert.match(stdout, /L1–2 words 1–47 ↔ L1–2 words 5–47  42 shared\n/);
  assert.match(stdout, /Longest runs without a change  1–29 ↔ 5–33, 35–47 ↔ 35–47\n/);
  assert.equal(stdout.split("Longest runs").length, 3);
});

test("differences name their places and show words only on request", () => {
  assert.match(run(["demo"]).stdout, /Differences\n {4}– ↔ L1 words 1–4\n {4}L2 words 30–34 ↔ L2 word 34\n\n/);
  assert.match(run(["demo", "--excerpts"]).stdout, /L2 words 30–34 ↔ L2 word 34\n {6}runs until the last Friday ↔ ends\n/);
  const text = Array.from({ length: 72 }, (_, i) => "k" + i), input = JSON.stringify([{ id: "a", text: text.join(" ") },
    { id: "b", text: text.map((word, i) => i % 6 === 5 ? "x" + i : word).join(" ") }]);
  assert.match(run(["trace", "-"], input).stdout, / {4}L1 word 60 ↔ L1 word 60\n {4}2 more, see --json\n/);
});

test("the report names shared quotations", () => {
  const quote = Array.from({ length: 30 }, (_, i) => "q" + i).join(" ");
  const input = JSON.stringify([{ id: "a", text: "He said, “" + quote + ".”" }, { id: "b", text: "“" + quote + ",” said the mayor." }]);
  const r = run(["trace", "-", "--check"], input);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /a  30\/32 words shared  30 in quotation marks\n/);
  assert.match(r.stdout, /a ↔ b  quotes only  30\/32 and 30\/33  30 in quotation marks  order unknown\n/);
  assert.match(r.stdout, /L1 words 3–32 ↔ L1 words 1–30  30 in quotation marks\n/);
});

test("stdin with insufficient evidence", () => {
  const r = run(["trace", "-", "--check"], JSON.stringify([{ id: "a", text: "yes" }, { id: "b", text: "no" }]));
  assert.equal(r.status, 3);
  assert.match(r.stdout, /limited input/);
});

test("file names are omitted and long distinct files pass", () => {
  const r = run(["files", "LICENSE", "examples/harbor.json", "--json", "--check"]);
  assert.equal(r.status, 0);
  assert.ok(!r.stdout.includes("LICENSE"));
  assert.equal(JSON.parse(r.stdout).documents[0].id, "doc1");
});

test("a text file from Windows PowerShell works, other encodings are refused by ID", t => {
  const dir = mkdtempSync(join(tmpdir(), "source-dna-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const text = Array.from({ length: 30 }, (_, i) => "café" + i).join(" ");
  const save = (name, ...data) => {
    writeFileSync(join(dir, name), ...data);
    return join(dir, name);
  };
  const plain = save("plain.txt", text);
  const r = run(["files", plain, save("powershell.txt", "\ufeff" + text, "utf16le"), "--json"]);
  assert.equal(JSON.parse(r.stdout).pairs[0].sameWords, true);
  const other = run(["files", plain, save("latin1.txt", text, "latin1")]);
  assert.equal(other.status, 2);
  assert.match(other.stderr, /Cannot read doc2\./);
});

test("malformed input never echoes source text", () => {
  for (const input of ["secret", Buffer.from([255]), "secret".repeat(360000)]) {
    const r = run(["trace", "-", "--json"], input);
    assert.equal(r.status, 2);
    assert.equal(r.stdout, "");
    assert.ok(!JSON.parse(r.stderr).error.includes("secret"));
  }
});

test("invalid paths and options give usage errors", () => {
  for (const args of [["trace", "missing"], ["files", "only"], ["demo", "--typo"], ["unknown"]])
    assert.equal(run(args).status, 2);
});

test("version and help", () => {
  assert.equal(run(["--version"]).stdout.trim(), "1.3.0");
  assert.match(run(["--help"]).stdout, /source-dna trace/);
});
