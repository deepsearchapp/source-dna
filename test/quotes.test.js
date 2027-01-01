import test from "node:test";
import assert from "node:assert/strict";
import { quotations } from "../src/quotes.js";

const quoted = text => {
  const inside = quotations(text);
  return [...text.matchAll(/[\p{L}\p{N}]+/gu)].filter(m => inside[m.index]).map(m => m[0]).join(" ");
};

test("quotation marks of several languages", () => {
  for (const text of ['A "b c" d.', "A “b c” d.", "A „b c“ d.", "A »b c« d.", "A « b c » d.", "A ”b c” d.", "A ‘b c’ d.", "A 'b c' d.", "A ''b c'' d.", "A 「b c」 d.", 'A:"b c." d'])
    assert.equal(quoted(text), "b c", text);
});

test("apostrophes and inches are not quotation marks", () => {
  assert.equal(quoted("In the '90s, John's 6\" pipe was the workers' joy."), "");
  assert.equal(quoted("‘It’s the workers’ rights that matter,’ he said."), "It s the workers rights that matter");
  assert.equal(quoted("The 'old' and the 'new' plan"), "old new");
});

test("a quotation of several paragraphs opens each of them", () => {
  assert.equal(quoted("“One two.\n“Three,” he said.\nFour."), "One two Three");
  assert.equal(quoted("“One two.\n\n“Three\nfour,” he said."), "One two Three four");
  assert.equal(quoted("A mark that “never closes.\nThe next line has “one quote.”"), "one quote");
  // An empty line somewhere in an article does not join its other paragraphs.
  const long = " word".repeat(30);
  assert.equal(quoted("“One two" + long + ".\n“Three,” he said" + long + ".\n\nFour" + long + "."), "One two" + long + " Three");
});
