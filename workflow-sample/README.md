# My ugliest recurring workflow: daily bounty reconciliation

Entry sample for poidh bounty 1614, "Bring your ugliest recurring workflow".
Public-safe sanitized data only. No credentials, no private listings, no wallet.

## The workflow

Every day I collect bounty, grant and hackathon listings from 10 platform
types: X, Farcaster, Telegram, poidh, other bounty sites, GitHub issues,
Discord, email newsletters, hackathon pages, and my own notes and
spreadsheets. The same opportunity shows up two or three times with different
titles, rewards written as ETH, mETH, gwei or dollars, deadlines in PST, EST,
UTC, CET or WAT, and a status that changed since yesterday. I reconcile all of
it by hand into one tracker: dedupe, normalize rewards to ETH, convert every
deadline to Africa/Lagos time, resolve which status is current, flag anything
closing within 48 hours, and write the one next action for each row.

## Pain, quantified honestly

- Frequency: daily. This is not a monthly report, it gates what I work on
  that day.
- Time: 45 to 90 minutes a day depending on volume. That is roughly 5 to
  10 hours a week, and 270 to 550 hours a year if done every day. I do not
  hit the top of that range every day, but even the low end is a part-time job
  spent copying and converting.
- Volume: typically 15 to 40 raw listings a day collapsing to 8 to 15 real
  opportunities after dedupe. The sample here is 16 raw rows collapsing to 11.
- Cost of errors, which is the real pain:
  - One missed timezone conversion can move a deadline by a full calendar
    day. A 23:59 PST close is 08:59 WAT the next day. Reading it as same-day
    WAT makes me rush a day early, reading it the other way makes me miss the
    entry and lose the whole reward, for example 0.034 ETH on one current
    bounty, about $49 at the sample rate.
  - A duplicate that survives dedupe risks a double submission, wasted gas,
    and looking like a spammer to the organizer.
  - A stale status is silent damage. If yesterday's "pending" hides today's
    "completed", I keep working on a dead item. If "won" and "paid" collapse
    into one bucket, I either chase money that already arrived or fail to
    claim money that has not.
  - A receipt-only email treated as a listing creates a fake opportunity
    with no deadline and no reward, which then pollutes every sort and filter.
  - A "recheck, do not resubmit" item that gets re-entered is the worst
    failure: it can disqualify an otherwise valid entry.

## The sample

- `input.csv`: 16 sanitized raw rows as collected, with the traps left in.
  Snapshot reference time is 2026-12-19 14:00 WAT. USD rewards convert at a
  fixed sample rate of 1 ETH = $1,440 so the check is reproducible.
- `expected.csv`: the 11-row tracker I need out the other side.
- `check.py`: a small reconciler implementing the rules, plus the pass/fail
  check. It regenerates the tracker from `input.csv` and compares it against
  `expected.csv` byte for byte. Any duplicate row, unconverted timezone,
  wrong status, wrong closing-soon flag or wrong next action is a fail.

Run it with:

```bash
python3 check.py
```

Verified output:

```text
PASS: 16 input rows reconciled to 11 tracker rows, byte for byte identical to expected.csv (799 bytes).
Checks held: duplicates merged, stale pending overridden, receipt-only flagged do_not_enter, accepted/won/paid kept distinct, timezone date boundary converted to WAT, mETH/gwei/USD normalized to ETH, status vocabulary mapped, recheck flagged do_not_resubmit.
```

## Failure modes mapped to sample rows

Input data rows are numbered 1 to 16 in file order, header excluded.

| Trap | Input rows | What must happen |
| --- | --- | --- |
| Same bounty, three titles, three platforms | 1, 2, 3 | One row, sources poidh+farcaster+x, canonical title "Feedback bounty" |
| Timezone date boundary | 1 | 2026-12-22 23:59 PST becomes 2026-12-23 08:59 WAT, next calendar day |
| Currency and unit normalization | 2, 3, 11, 12 | 4.5 mETH, $6.48, $14.40 and 7390000 gwei all normalize to exact ETH values |
| Subset title duplicate | 4, 5 | "Snowmoon" merges into "Snowmoon storyboard", later "submitted" wins over earlier "open" |
| Stale pending overridden by completed | 6, 7 | "in review" from 18 Dec loses to "done" from 19 Dec, final status completed, action archive |
| Receipt-only entry | 8 | No reward, no deadline, kept visible as receipt_only with action do_not_enter, never treated as a listing |
| Won vs paid vs accepted | 9, 10, 11 | Three distinct statuses with three distinct actions: wait_payout, prepare_claim, archive |
| Changed status vocabulary | 2, 5, 6, 7, 12 | live, submitted, in review, done all map to open, entered, pending, completed |
| Recheck, do not resubmit | 14 | Status recheck, closing_soon yes, but action stays do_not_resubmit even though the deadline is near |
| Exact-title duplicate, fresher status wins | 15, 16 | "entered" from 18 Dec beats stale "open" from 17 Dec |
| Closing-soon window | 13, 14, 15 | Deadlines within 48 hours of the reference time flag yes, later ones flag no, final states always flag no |

## What solved looks like

A small local script that takes the day's raw CSV export and emits the clean
tracker plus a short exception list: rows it could not merge confidently,
conflicting rewards or deadlines inside a merged group, and anything closing
within 48 hours. No production access, no credentials, no posting or
submitting anything on my behalf. The human keeps every enter, claim and
resubmit decision. Success is the daily pass dropping from 45 to 90 minutes to
under 10 minutes of reviewing exceptions.

## Testability commitment

Yes, I can test, and I will test it the hard way:

1. Run the prototype on this sample. It must reproduce `expected.csv` byte
   for byte, same check as `check.py`.
2. Then a held-out second sample day: a fresh sanitized export from a
   different day that I do not show in advance, with the same trap families
   but different titles, amounts and timezones. I run the prototype on it
   blind, compare against my own hand-reconciled tracker, and report every
   mismatch row by row the same day.
3. One feedback round on the mismatches, then a final run on my real daily
   tracker with timing, so the time saving is measured, not claimed.

I do this reconciliation every day, so feedback will be fast and specific.
Public-safe data only throughout.
