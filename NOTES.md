# Notes

## I/O contract

- Program: `main.ts` at the repo root, run as `node main.ts` on Node.js 22
  (plain JavaScript with an import line; no type annotations, no
  dependencies, standard library only).
- Each run reads the only file in `/input`, `/input/<id>.in`, and writes
  `/output/<id>.out`. Standard input is not read; nothing is printed.
- Output is the input with the matches below replaced and every other byte
  unchanged: CR LF stays CR LF, a missing final line end stays missing,
  leading/trailing spaces and tabs are kept, non-ASCII bytes are preserved
  exactly. Answers are compared byte for byte.
- Input is UTF-8, at most 4 MiB, no BOM, no NUL (per the brief). The program
  reads the file once, whole; it never decodes in pieces, so a multi-byte
  character can never be cut.

## The three passes (exact patterns, exact order)

Each pass runs over the whole text the previous pass produced:

1. `/(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g` → `[KEY]`
2. `/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g` → `[EMAIL]`
3. `/\b(?:\d{4}[- ]?){3}\d{4}\b/g` → `[CARD]`

Semantics that fall out of reading them as JavaScript regexes, all preserved:
a match may start inside a word (`disk_usage_bytes_total` → `di[KEY]`);
letter case counts for key prefixes (`SK_`, `Pk_`, `MFK_` never start a key)
but not for emails; `\b`/`\d` are ASCII (`x4532111122223333` and
`_4532111122223333` hold no card, `é4532111122223333` does); a card is any
16 digits in four groups of four with each gap empty, `-` or space, no
checksum; the order matters (a key inside an email is replaced first and
`john.[KEY]@corp.com` is then no email; `alice@example.com4532111122223333`
becomes `[EMAIL][CARD]` because `]` before a digit is a word boundary).
No pattern can match across a newline — every class is ASCII
letters/digits plus a few punctuation marks and the card gap is only `-` or
space — so whole-text processing is both what the brief specifies and safe;
the text is never split into lines.

## Optimizations and why each is semantics-preserving

Baseline is the brief's three `replace` calls on the UTF-8-decoded text.
Three changes, each proved to find exactly the same matches:

### 1. Read/write as latin1 instead of UTF-8

Latin1 decoding is a bijection byte ↔ code point: ASCII bytes become the
same characters, bytes ≥ 0x80 become U+0080..U+00FF. Every character any
pattern can match is ASCII, and `\d`/`\b` use the ASCII word characters
`[A-Za-z0-9_]`. So in both readings a match is a span of ASCII characters
inside an ASCII run that is identical in both, flanked by characters that
are non-matching and non-word in both (a multi-byte character is one or two
non-word code units as UTF-8, two to four non-word code points as latin1 —
either way it cannot be part of, or extend, a match, and it is a word
boundary next to a digit in both). The passes therefore find the same
matches, the ASCII replacements are the same, and writing latin1 restores
every untouched byte exactly. Bonus: the string stays one byte per
character even when the log contains emoji/CJK, which would force a
UTF-8-decoded string to two bytes per character; decode and encode are also
cheaper (measured on a dense 1.8 MB log: decode 1.0 ms vs 2.6 ms, encode
0.1 ms vs 5.5 ms).

### 2. Skip a pass when a substring every match must contain is absent

Every key contains `k_` (`sk_`, `pk_`, `mfk_` all end in it), so the key
pass runs only if `text.indexOf('k_') !== -1`. Every card contains a digit,
so the card pass runs only if `/\d/.test(text)`. When the substring is
present it is found early in a typical log (measured ≈ 0.00 ms); when absent
the scan is far cheaper than the regex pass it saves (on a 1.8 MB log with
no `k_` and no `@`: 4.4 ms with guards vs 31.9 ms without, min of 60).
The email pass needs no separate guard: its first step is the `indexOf('@')`
search itself.

### 3. Anchor the email pass on `@`

The email pattern's local-part class matches almost every word character, so
a searching `replace` tries — and backtracks through the greedy local part —
at nearly every position of every word. Measured on a dense 1.8 MB log, that
pass alone took 22.5 ms of the ~29 ms latin1 transform, while the key pass
took 1.5 ms and the card pass 3.4 ms.

Instead: find each `@` with `indexOf`, scan backwards over local-part
characters `[A-Za-z0-9._%+-]` (256-entry lookup table; latin1 codes ≥ 128
are correctly absent) to the start of the run ending at that `@`, and test
the exact email pattern made sticky (`.../y`) at that start, rebuilding the
text from slices around the matches. Same matches as the searching replace:

- A match contains exactly one `@` (neither side's class includes it), so
  matches are ordered by their `@`. The local part of a match using a given
  `@` lies in the run of local-part characters immediately before it.
- From any start inside that run, the greedy local part consumes up to the
  `@`, and the domain part does not depend on where the local part started.
  So the leftmost match using that `@` starts at the run's start — or at the
  resume position if the previous match ended inside the run, which is
  exactly where the `g` flag would resume searching.
- If the sticky test at that start fails, no match uses that `@` (a shorter
  local part would leave the same failing domain); if it succeeds, its span
  is the searching replace's match, greedy domain backtracking included
  (`a@b.co1` → `[EMAIL]1`, `a@b.com.x@y.org` → `[EMAIL][EMAIL]`).
- After a match, searching resumes at its end, like the `g` flag; matches
  never overlap.
- Each character is scanned backwards at most once (runs before successive
  `@`s are disjoint, and a successful match only moves the floor forward),
  so the pass is linear apart from the sticky tests, which do the same
  domain matching the searching replace would do at that start — never more
  work than the plain pass, even on adversarial `@`-dense input.

Measured: email pass 22.5 ms → 2.6 ms median on the dense 1.8 MB log.

### Measured and rejected

- Anchoring the key pass on `k_` and the card pass on digit runs (same
  trick): slower — 3.5 ms vs 1.5 ms and 11.2 ms vs 3.4 ms — because those
  regexes already search efficiently (literal-ish prefixes) and the JS loop
  plus slice/join rebuild costs more than the native `replace`. Kept as
  plain `replace` passes.
- Finding email candidates with a `/[A-Za-z0-9._%+-]+@/g` exec loop:
  23.9 ms, no better than the searching replace; the engine still tries
  every word position.
- Non-capturing key group, `[sp]k` alternation, unrolled card groups:
  all within noise of the exact patterns, so the patterns stay byte-for-byte
  as the brief writes them (the email pattern only gains the `y` flag).
- Byte scanner / line-by-line processing: the brief's own timings put both
  behind the three-`replace` reference; not used.

## Fuzz

Compared byte-for-byte against the naive reference (UTF-8 decode, the three
`replace` calls in order, UTF-8 encode), running the real `node main.ts`
through `/input` → `/output`. Cases were batched into one input file joined
by `\n` (no pattern matches across a newline, and a newline flanks a case
exactly like start/end of text for every pattern, so batching cannot change
a case's result); any mismatching batch would be bisected case by case.

- 22,000 cases across two seeds, **0 mismatches**. Generators: token soup
  from pattern fragments (`sk_`, `SK_`, `@@`, `[KEY]`, `disk_usage_bytes_total`,
  UUIDs, phone numbers, emoji, CR, quotes…), character soup over a weighted
  alphabet, structured keys (prefix case variants, body lengths
  0/1/10/11/12/13/14/20/64/120/155), structured emails (local lengths
  0–160, 0–3 domain labels, `..` gaps, TLD lengths 0/1/2/3/12, digit/dot/`@`
  suffixes), structured cards (14–24 digits, gaps `-`/space/none/`.`/`--`/
  double space, glued letter/`_`/é/emoji/`[EMAIL]`-style prefixes), and
  overlaps (key inside email, email glued to card and vice versa, multiple
  `@`, `[KEY]`/`[EMAIL]`/`[CARD]` literals next to values, 200-char local
  runs, 300-char key bodies, 100-digit runs).
- The brief's example and every worked example in the rules
  (`disk_usage_bytes_total`, `a@b.co1`, `a@b.com.x@y.org`,
  `john.sk_abcdefghijklmnop@corp.com`, `alice@example.com4532111122223333`,
  five-group card, card starting at the second group, …): 22/22 exact,
  including empty input, empty-lines-only (`\n\r\n\n`), CRLF preservation,
  no final line end, and kept spaces/tabs.
- Multi-byte characters straddling byte offsets 65530/65535/65536/131072/
  100000/1000000: 6/6 exact.

## Benchmarks

Local machine, Node v24.22.1, shared CPU (medians; the grader's Node 22 CPU
differs, but the ratios are the point). Synthetic logs mixing key=value,
JSON, free text, access-log and SQL lines with keys/emails/cards,
near-misses, non-ASCII text and some CRLF line ends.

Transform only (decode + 3 passes + encode), dense unicode 1.8 MB:

| variant | median | min |
|---|---|---|
| reference (UTF-8, 3 replaces) | 38.8 ms | 36.3 ms |
| latin1, 3 replaces | 28.5 ms | 27.5 ms |
| latin1 + guards | 29.6 ms | 28.3 ms |
| **this entry (latin1 + guards + anchored email)** | **11.1 ms** | **9.2 ms** |

End-to-end `node main.ts` (process start included, median of 15), output
verified identical to the reference on every dataset:

| dataset | this entry | reference | speedup |
|---|---|---|---|
| dense unicode 1.8 MB | 159.4 ms | 193.8 ms | 1.22× |
| sparse unicode 1.6 MB | 157.9 ms | 192.6 ms | 1.22× |
| dense ASCII 1.8 MB | 164.7 ms | 177.9 ms | 1.08× |
| dense unicode 12 MB | 268.1 ms | 489.1 ms | 1.82× |

Process start dominates the end-to-end numbers locally; on the transform
itself the entry is roughly 3× the reference on dense unicode logs, and the
gap grows with size. Hidden tests are 1.1–2.0 MB with a 1.5 s cap; the
reference's slower grader run was 0.26–0.48 s, so this entry has a wide
margin under the cap while being materially faster than the reference.
