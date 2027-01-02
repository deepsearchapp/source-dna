![Source DNA — a double helix made of rolled newspapers](art/cover.jpg)

# Source DNA

**Did three publications run the same story?** Give Source DNA the article text. It points to the shared passages, shows how much of each article they cover, lists where the copies differ and checks the credits you supply.

Free, offline and dependency-free. Node.js 22+ · [Agent instructions](SKILL.md) · [MIT](LICENSE) · By [DeepSearch](https://deepsearch.app)

## Try it in a minute

```sh
git clone --depth 1 --branch v1.3.0 https://github.com/deepsearchapp/source-dna.git
cd source-dna
node src/cli.js demo --excerpts
```

To give it to your agent as a skill, run `npx skills add deepsearchapp/source-dna` in your project.

In the [fictional demo](examples/harbor.json), a ferry starts carrying bikes for free. A newspaper adds a lead, a radio script edits the story, and a reporter counts cyclists at the dock.

```text
4 documents · 3 matching pairs

wire  47/47 words shared
daily  47/54 words shared  credits wire
radio  42/47 words shared
dock  0/37 words shared
```

The newspaper carries all 47 words from the wire. The radio script shares 42 with the wire, and the report shows what it changed.

```text
wire ↔ radio  substantial  42/47 and 42/47  earlier date on wire
  …
  Differences
    – ↔ L1 words 1–4
      – ↔ In transit news today,
    L2 words 30–34 ↔ L2 word 34
      runs until the last Friday ↔ ends
```

Read the dock report separately. Its wording didn't match, which leaves its reporting process unknown.

## Compare your own sources

Save the article bodies as UTF-8 text, with one file per source. Remove HTML, menus, ads, related links and footers first. If you leave an empty line for each line you remove, the line numbers in the report are also those of the original. Use material you have permission to process.

```sh
node src/cli.js files wire.txt daily.txt radio.txt
node src/cli.js files wire.txt daily.txt radio.txt --json > report.json
```

File IDs follow the argument order, starting at `doc1`. For stable IDs, dates or attributions, use a JSON array. Start with the working example.

```sh
node src/cli.js trace examples/harbor.json --json
cat examples/harbor.json | node src/cli.js trace - --check
```

The second command intentionally exits 1 because the example has matches.

| Field | Input |
| --- | --- |
| `id` | Unique label of 1–64 ASCII letters, digits, dots, underscores or dashes. Begin with a letter or digit. |
| `text` | Plain article body. Each record needs at least one word. |
| `published` | Optional day such as `2026-05-10`, or UTC timestamp such as `2026-05-10T07:00:00Z` if you know the time. Omit or use null for unknown. |
| `credits` | Optional list of other IDs that this article names as a source, directly or by their publisher. Enter these yourself. |

The CLI reads 2–40 documents, up to 2 MiB and 100,000 words in total. A token may contain up to 512 UTF-16 code units. It never fetches links or follows paths from JSON. Reports contain IDs, credits and dates. File paths and article text stay out of the report unless you put them in labels or show words with `--excerpts`. Treat reports as sensitive.

## How to read a match

Take the pair `wire ↔ radio`. The passage spans words 1–47 of the wire and 5–47 of the script, and 42 of them are shared. The differences show where the script was edited. It has a new beginning, and after word 29 of the wire it leaves out that the trial lasts until the last Friday of August. Open the original lines to see them in context. Check the byline, credit and publication history before counting separate confirmations.

1. Split on punctuation and whitespace, keeping runs of Unicode letters, numbers and combining marks. Chinese, Japanese, Thai, Lao, Khmer and Burmese have no spaces between words, so the dictionaries in Node.js split them. Normalize each word to NFKC, which makes full-width letters and digits equal to the usual ones, and lowercase it.
2. Find runs of equal words. A pair of neighboring words that occurs once on each side starts a run, which extends in both directions as far as the words agree. This can recover sections that changed order.
3. Join runs in the same order with at most 12 words between them into a passage, so a word changed, left out or misread by a scanner every few words doesn't hide a copy. A passage is worth its shared words, minus 0.5 for each change and 0.4 for each changed word. It counts from a worth of 8.
4. Require 24 shared words and passages that are worth 12 together after subtracting 7 from each. One exact passage of 24 words is enough, three separate phrases of eight words are not. When the full word sequences agree, include repeated sections too. Otherwise a passage that occurs twice in one text is skipped.
5. Count each position once. A pair is `substantial` if the passages cover at least 55% of **either** text, so a short bulletin inside a long roundup can qualify. Other reported pairs are `partial`. These are review thresholds, not probabilities.
6. Look for quotation marks around the shared words, because two reporters who quote the same statement share its words without sharing a story. A pair is `quotes` if fewer than 24 shared words are outside the marks and they cover at most 55% of the rest of the shorter text.
7. List what the texts don't share, in the order of the first one. What stands between the same two runs in both texts is one difference.

A roundup can match two unrelated stories. Source DNA compares each pair directly and never merges stories through a third article. Boilerplate can trigger a match, and so can a quote without quotation marks. Texts made from one template, such as market reports, share most of their words and report different things. Their differences are names and numbers throughout. Paraphrases, translations and repetitive material can escape detection, and so can a Chinese copy that switches between traditional and simplified characters. Word matching ignores punctuation and case, so a change from $5 to €5 is not a difference. Check amounts by hand. Shared text alone cannot identify the original publisher or prove copying. A missing match leaves independence unresolved.

### JSON contract and automation

`--json` emits one `source-dna/1` object. Fields include the active `rules` and three lists.

- `documents` carries per-source totals, matches and the union of shared positions across reported pairs. `quotedWords` counts those inside quotation marks in one of the texts. `limited` marks a text too short or repetitive to match its own copy.
- `pairs` keeps counts in `ids` order. `sameWords` means the complete normalized sequences agree. `earlier` is the ID with the earlier supplied date, or null if a date is missing or the order isn't clear, as for two texts from the same day. Next to a timestamp, a day counts as the day at the place of publication, wherever that is. `passages` shows the three longest at most, with the shared words as `length` and inclusive, one-based line and word ranges on both sides. `runs` counts all runs without a change, and `evidence` shows the three longest of them in the same way. `quotedWords` counts shared words inside quotation marks. `differences` lists the first 50 places with words that are not shared, with the ranges on both sides. `left` or `right` is null if only the other text has words there. `moreDifferences` counts the other places. `--excerpts` adds a `preview` of up to 16 words, for a span from the left side without punctuation, and for a difference from both sides as written.
- `attributions` lists every declared credit, including those with no matching text. Check `matched`, `circular` and `laterCredit` (the credited article has a later date). These checks use supplied metadata and cannot authenticate it.

Normal success exits 0. With `--check`, any qualifying pair exits 1, otherwise limited input exits 3, otherwise 0. Credit flags alone do not change the exit code. Invalid input exits 2 with an error on stderr, also in JSON when requested.

## Install the release package locally

Download the tarball and SHA256SUMS from [v1.3.0](https://github.com/deepsearchapp/source-dna/releases/tag/v1.3.0). In an empty directory with those files, run

```sh
grep '  deepsearchapp-source-dna-1.3.0.tgz$' SHA256SUMS | shasum -a 256 -c -
npm install --offline --ignore-scripts --no-audit --no-fund ./deepsearchapp-source-dna-1.3.0.tgz
./node_modules/.bin/source-dna demo
```

From a source checkout, run `npm test` for the offline tests. No install step is required.

The demo is fictional. The cover uses an AI-generated newspaper sculpture. The DeepSearch name and mark identify the publisher.
