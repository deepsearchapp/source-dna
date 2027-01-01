#!/usr/bin/env node
import { createReadStream, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { trace } from "./trace.js";

const help = `Source DNA • compare saved articles locally

  source-dna demo
  source-dna trace articles.json
  source-dna trace -                    read JSON from stdin
  source-dna files first.txt next.txt   IDs follow argument order (doc1, doc2…)

  --json         machine-readable report
  --excerpts     include up to 16 words per passage and per difference
  --check        exit 1 for any reported overlap, 3 for limited input alone
  --version      print version
  --help         show this help

JSON input is an array of {id, text, published?, credits?}.
published is a UTC timestamp like 2026-01-01T12:00:00Z or a day like 2026-01-01.
credits is an array of IDs.
No downloads. Pass only plain text or JSON you can use.`;

let remaining = 2 * 1024 * 1024;

async function read(path, name = "input") {
  const chunks = [];
  try {
    for await (const chunk of path === "-" ? process.stdin : createReadStream(path)) {
      remaining -= chunk.length;
      if (remaining < 0) throw Error();
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : "utf-8";
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    if (!text.includes("\0")) return text;
  } catch {
    if (remaining < 0) throw Error("Inputs exceed 2 MiB total.");
  }
  throw Error("Cannot read " + name + ". Check the path and save the text as UTF-8.");
}

async function input(command, args) {
  if (command === "files" && args.length >= 2 && args.length <= 40 && !args.includes("-")) {
    const rows = [];
    for (const path of args) {
      const id = "doc" + (rows.length + 1);
      rows.push({ id, text: await read(path, id) });
    }
    return rows;
  }
  let data;
  if (command === "demo" && !args.length)
    data = await read(new URL("../examples/harbor.json", import.meta.url));
  else if (command === "trace" && args.length === 1)
    data = await read(args[0]);
  else throw Error("Expected demo, trace FILE or files FILE FILE … See --help.");
  try { return JSON.parse(data); }
  catch { throw Error("Invalid JSON. See examples/harbor.json."); }
}

function display({ documents, pairs, attributions, caution }) {
  const result = [documents.length + " documents · " + pairs.length + (pairs.length === 1 ? " matching pair" : " matching pairs"), ""];
  const inMarks = ({ quotedWords }) => quotedWords ? "  " + quotedWords + " in quotation marks" : "";
  const size = ({ words: [first, last] }) => last - first + 1;
  const edited = ({ length, left, right }) => Math.max(size(left), size(right)) > length;
  const span = ([first, last]) => first === last ? first : first + "–" + last;
  const location = side => side ? "L" + span(side.lines) + (size(side) > 1 ? " words " : " word ") + span(side.words) : "–";
  const preview = side => side ? side.preview + (size(side) > 16 ? " …" : "") : "–";
  for (const d of documents) {
    result.push(d.id + "  " + d.sharedWords + "/" + d.words + " words shared" + inMarks(d) +
      (d.limited ? "  [limited input]" : "") +
      (d.credits.length ? "  credits " + d.credits.join(", ") : ""));
  }
  for (const edge of attributions) {
    const flags = [];
    if (edge.circular) flags.push("circular credit");
    if (edge.laterCredit) flags.push("credited document dated later");
    if (!edge.matched) flags.push("no qualifying overlap");
    if (flags.length) result.push("  Review " + edge.from + " → " + edge.to + "  " + flags.join(", "));
  }
  for (const p of pairs) {
    const amount = p.coveredWords.map((n, i) => n + "/" + p.totalWords[i]).join(" and ");
    const level = p.sameWords ? "same word sequence" : p.level === "quotes" ? "quotes only" : p.level;
    result.push("", p.ids.join(" ↔ ") + "  " + level + "  " + amount + inMarks(p) +
      (p.earlier ? "  earlier date on " + p.earlier : "  order unknown"));
    for (const e of p.passages) {
      result.push("  " + location(e.left) + " ↔ " + location(e.right) + (edited(e) ? "  " + e.length + " shared" : "") + inMarks(e));
      if (e.preview) result.push("    " + preview({ ...e.left, preview: e.preview }));
    }
    if (p.passages.some(edited))
      result.push("  Longest runs without a change  " + p.evidence.map(e => e.left.words.join("–") + " ↔ " + e.right.words.join("–")).join(", "));
    if (p.differences.length) result.push("  Differences");
    for (const { left, right } of p.differences.slice(0, 10)) {
      result.push("    " + location(left) + " ↔ " + location(right));
      if ((left ?? right).preview) result.push("      " + preview(left) + " ↔ " + preview(right));
    }
    const more = p.differences.length + p.moreDifferences - 10;
    if (more > 0) result.push("    " + more + " more, see --json");
  }
  return [...result, "", caution].join("\n");
}

async function main() {
  let parsed;
  try {
    const options = Object.fromEntries(["help", "version", "check", "json", "excerpts"].map(k => [k, { type: "boolean" }]));
    parsed = parseArgs({ allowPositionals: true, options });
  } catch { throw Error("Invalid option. See --help."); }
  const { values, positionals: [command, ...args] } = parsed;
  if (values.help || process.argv.length === 2) return console.log(help);
  if (values.version) return console.log(JSON.parse(readFileSync(new URL("../package.json", import.meta.url))).version);
  const report = trace(await input(command, args), values);
  console.log(values.json ? JSON.stringify(report, null, 2) : display(report));
  if (values.check) process.exitCode = report.pairs.length ? 1 : report.documents.some(d => d.limited) ? 3 : 0;
}

main().catch(error => {
  const message = error.message;
  console.error(process.argv.includes("--json") ? JSON.stringify({ error: message }) : "source-dna: " + message);
  process.exitCode = 2;
});
