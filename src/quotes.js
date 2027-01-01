// Find the text inside quotation marks. Two reporters who quote the same statement share its words.
const opens = /[\s([{—–/-]/u;
const closes = /[\s)\]},.;:!?…—–/-]/u;
const letter = /[\p{L}\p{N}]/u;

// The space around a mark shows its side. Without this clue, its shape decides.
function side(mark, before, after) {
  const left = opens.test(before), right = closes.test(after);
  if (left !== right) return left ? "open" : "close";
  if (/^["″']/u.test(mark)) return "either";
  return /^[“„‟«「『`]/u.test(mark) ? "open" : "close";
}

function doubleMarks(text, continues, fill) {
  let start = -1;
  for (const { 0: mark, index } of text.matchAll(/[“”„‟"«»「」『』″]|‘‘|’’|''|``/gu)) {
    const kind = side(mark, text[index - 1] ?? " ", text[index + mark.length] ?? " ");
    if (start >= 0 && kind !== "open") { fill(start, index); start = -1; }
    else if (kind !== "close") start = index;
  }
  if (start >= 0 && continues) fill(start, text.length);
}

// Many British papers use single marks. After a letter, the same mark can be an apostrophe,
// so one that follows a comma or full stop is the better end of a quotation.
function singleMarks(text, inside, fill) {
  let start = -1, end = -1;
  const finish = () => { if (start >= 0 && end >= 0) fill(start, end); start = end = -1; };
  for (const { 0: mark, index } of text.matchAll(/[‘’']/gu)) {
    if (inside(index)) continue;
    const before = text[index - 1] ?? " ", after = text[index + 1] ?? " ";
    if (mark !== "’" && opens.test(before) && letter.test(after) && !/^\d\ds/u.test(text.slice(index + 1, index + 4))) {
      finish();
      start = index;
    } else if (start >= 0 && mark !== "‘" && !letter.test(after)) {
      if (/[.,!?…]/u.test(before)) { end = index; finish(); }
      else if (end < 0 && letter.test(before)) end = index;
    }
  }
  finish();
}

// Returns one byte per UTF-16 code unit, 1 inside a quotation. A quotation ends in the paragraph
// where it began, or the next paragraph opens with another mark.
export function quotations(text) {
  const quoted = new Uint8Array(text.length);
  // An empty line ends a paragraph, unless most of the text is in lines so long that each of them is one.
  const long = text.match(/[^\n]{120,}/gu)?.join("").length ?? 0;
  const parts = text.split(/\n[^\S\n]*\n/u.test(text) && long * 2 < text.length ? /(\n\s*\n)/u : /(\n\s*)/u);
  let offset = 0;
  for (const [i, part] of parts.entries()) {
    const at = offset;
    offset += part.length;
    if (i % 2) continue;
    const fill = (start, end) => quoted.fill(1, at + start, at + end);
    doubleMarks(part, /^\s*(?:[“”„«»"「『]|‘‘|’’|'')\S/u.test(parts[i + 2] ?? ""), fill);
    singleMarks(part, index => quoted[at + index], fill);
  }
  return quoted;
}
