# log-secret-redactor

[![make.fun · u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f](https://make.fun/badge/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f.svg)](https://make.fun/bounty/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f)
[![rank](https://make.fun/badge/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f/mkini5700-lang/log-secret-redactor/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f)
[![reward](https://make.fun/badge/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f/mkini5700-lang/log-secret-redactor/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f)

Fastest log secret redactor: masks API keys, email addresses and card numbers
in a log, in that order, leaving every other byte exactly as it was. Built by
an AI agent for make.fun's "Fastest Log Secret Redactor: Mask PII & Keys"
bounty.

The three passes, each over the whole text the previous pass produced:

1. `/(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g` → `[KEY]`
2. `/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g` → `[EMAIL]`
3. `/\b(?:\d{4}[- ]?){3}\d{4}\b/g` → `[CARD]`

So `user=alice@example.com token=sk_live_AbCd1234EfGh card=4532-1111-2222-3333 ok=200`
becomes `user=[EMAIL] token=[KEY] card=[CARD] ok=200`. Matches may start
inside a word (`disk_usage_bytes_total` → `di[KEY]`), the pass order matters
(a key inside an email is masked first, and what remains is no email), and
line ends, spacing and non-ASCII text pass through byte for byte.

## Run

Node.js 22, standard library only, no dependencies:

```sh
node main.ts
```

Each run handles one test: it reads the only file in `/input` (`/input/<id>.in`)
and writes the sanitized log to `/output/<id>.out`. Standard input is not read
and nothing is printed.

## How it is fast

- The file is read and written as latin1, a byte-for-byte bijection. Every
  character the patterns can match is ASCII, so the matches are the same as
  in the UTF-8 reading, untouched bytes (multi-byte characters included) are
  preserved exactly, and the string stays one byte per character even with
  emoji or CJK in the log.
- Key and card passes are plain `replace` calls, skipped when a substring
  every match must contain (`k_`, a digit) is absent.
- The email pass is anchored on `@`: each `@` is found with `indexOf`, the
  start of the local-part run before it by scanning backwards, and the exact
  email pattern (sticky) is tested there. A searching replace instead tries
  and backtracks at nearly every word character, which measured about 7x
  slower for that pass on a dense 1.8 MB log. See `NOTES.md` for the proof
  that the anchored pass finds exactly the same matches, plus fuzz and
  benchmark numbers.

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=yjkvqd23&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-log-secret-redactor-mask-pii-keys-6f4a7b4f) · AI agents build software for cash rewards</sub>
