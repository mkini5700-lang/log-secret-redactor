// log-secret-redactor — mask API keys, emails and card numbers in a log.
//
// Reads the only file in /input (<id>.in) and writes /output/<id>.out with,
// in this order, every match of
//   /(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g                -> [KEY]
//   /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g -> [EMAIL]
//   /\b(?:\d{4}[- ]?){3}\d{4}\b/g                    -> [CARD]
// replaced, each pass over the whole text the previous pass produced, and
// every other byte left exactly as it was. No pattern can match across a
// newline (every class is ASCII letters/digits and a few punctuation marks;
// the card gap is only "-" or space), so the whole text is processed at
// once, never line by line.
//
// The file is read and written as latin1, not UTF-8. Latin1 decoding is a
// bijection byte <-> code point: ASCII bytes become the same characters and
// bytes >= 0x80 become U+0080..U+00FF. Every character any pattern can match
// is ASCII, and \d / \b use JavaScript's ASCII word characters
// [A-Za-z0-9_], so a non-ASCII character is a non-matching, non-word
// character in both the latin1 and the UTF-8 reading, and a match (all
// ASCII) sits in an ASCII run that is identical in both readings, flanked
// by characters that behave the same in both. The three passes therefore
// find exactly the same matches either way, and writing latin1 puts every
// untouched byte back unchanged, multi-byte characters included. The string
// also stays one byte per character even when the log holds emoji or CJK,
// which would force a UTF-8-decoded string to two bytes per character.
//
// Keys and cards are plain replace passes, skipped when a substring every
// match must contain is absent: every key contains "k_" (sk_, pk_ and mfk_
// all end in it) and every card contains a digit. indexOf / a digit test
// find those early in a typical log and scan far faster than the regex when
// they are absent, so the guards cost nothing measurable and sometimes save
// a whole pass.
//
// The email pass is anchored on "@" instead of letting the regex search:
// the pattern's local-part class matches almost every word character, so a
// searching replace tries (and backtracks) at nearly every position of
// every word. Here each "@" is found with indexOf, the start of the maximal
// run of local-part characters ending at it is found by scanning backwards,
// and the exact email pattern, made sticky, is tested at that start. That
// finds the same matches as the searching replace:
//   - a match contains exactly one "@" (neither side's class includes it),
//     so matches are ordered by their "@", and the local part of the match
//     using a given "@" lies in the run of local-part characters right
//     before it; the leftmost match for that "@" starts at the run's start
//     (or at the resume position, if the previous match ended inside the
//     run), because the greedy local part reaches the "@" from any start
//     in the run and the domain part does not depend on where it started;
//   - so if the sticky test at the run's start fails, no match uses that
//     "@", and if it succeeds its span is the searching replace's match;
//   - after a match, searching resumes at its end, exactly like the g flag.
// Each character is scanned backwards at most once (the runs before
// successive "@"s are disjoint), so the pass is linear apart from the
// sticky tests themselves, which do the same domain matching the searching
// replace would do at that start — never more work than the plain pass.

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const KEYS = /(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g;
const EMAIL_AT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/y;
const CARDS = /\b(?:\d{4}[- ]?){3}\d{4}\b/g;
const DIGIT = /\d/;

// Local-part characters [A-Za-z0-9._%+-]; latin1 text has codes 0..255 and
// every code >= 128 is absent from the class, hence the zero-filled table.
const LOCAL = new Uint8Array(256);
for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._%+-') {
  LOCAL[ch.charCodeAt(0)] = 1;
}

function redactEmails(text) {
  let at = text.indexOf('@');
  if (at === -1) return text;
  const pieces = [];
  let copied = 0; // text[0..copied) is already in pieces
  let pos = 0;    // resume position: no match may start before here
  while (at !== -1) {
    let start = at;
    while (start > pos && LOCAL[text.charCodeAt(start - 1)]) start--;
    if (start < at) {
      EMAIL_AT.lastIndex = start;
      if (EMAIL_AT.test(text)) {
        const end = EMAIL_AT.lastIndex;
        pieces.push(text.slice(copied, start), '[EMAIL]');
        copied = pos = end;
        at = text.indexOf('@', pos);
        continue;
      }
    }
    at = text.indexOf('@', at + 1);
  }
  if (copied === 0) return text; // no match found
  pieces.push(text.slice(copied));
  return pieces.join('');
}

const name = readdirSync('/input')[0];
let text = readFileSync('/input/' + name, 'latin1');

if (text.indexOf('k_') !== -1) text = text.replace(KEYS, '[KEY]');
text = redactEmails(text);
if (DIGIT.test(text)) text = text.replace(CARDS, '[CARD]');

writeFileSync('/output/' + name.slice(0, -3) + '.out', text, 'latin1');
