#!/usr/bin/env python3
"""Reconcile sanitized bounty listings (input.csv) and compare byte for byte
against expected.csv.

Rules implemented (the actual daily workflow, not a lookup table):
- Duplicate listings of the same bounty merge across platforms. Titles are
  normalized (case, punctuation, platform prefixes, filler words) and merged
  when one normalized title is a subset of another, e.g. "Snowmoon" into
  "Snowmoon storyboard", "poidh feedback" into "Feedback bounty".
- Rewards normalize to ETH: ETH, mETH, gwei, and USD at the fixed sample
  reference rate below so the sample is reproducible.
- Deadlines convert to Africa/Lagos (WAT, UTC+1) from PST, EST, UTC, CET, WAT,
  including date-boundary flips (22 Dec 23:59 PST is 23 Dec 08:59 WAT).
- Status vocabulary maps to one canonical set (live -> open, submitted ->
  entered, in review -> pending, done -> completed, receipt -> receipt_only,
  "recheck - do not resubmit" -> recheck). Accepted, won and paid stay
  distinct. The most recently updated row wins, so a stale pending row is
  overridden by a later completed row.
- closing_soon is yes when the deadline falls within 48 hours after the
  reference time and the item is not in a final state.
- Every row gets one explicit next action. Receipt-only rows are flagged
  do_not_enter and recheck rows do_not_resubmit, never silently dropped
  or re-entered.

Exit 0 and print PASS only if generated output matches expected.csv exactly,
byte for byte. Otherwise print a diff and exit 1.
"""

import csv
import difflib
import io
import re
import sys
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
REFERENCE_WAT = datetime(2026, 12, 19, 14, 0)  # sample snapshot time
USD_PER_ETH = Decimal("1440")  # fixed sample rate, stated in README
WAT = timezone(timedelta(hours=1))
TZ_OFFSETS = {"PST": -8, "EST": -5, "UTC": 0, "CET": 1, "WAT": 1}

STATUS_MAP = {
    "open": "open",
    "live": "open",
    "submitted": "entered",
    "entered": "entered",
    "in review": "pending",
    "pending": "pending",
    "done": "completed",
    "completed": "completed",
    "accepted": "accepted",
    "won": "won",
    "paid": "paid",
    "receipt": "receipt_only",
    "recheck - do not resubmit": "recheck",
}
FINAL_STATES = {"completed", "paid", "receipt_only"}
ACTION_MAP = {
    "open": "enter",
    "entered": "wait_result",
    "pending": "wait_review",
    "completed": "archive",
    "accepted": "wait_payout",
    "won": "prepare_claim",
    "paid": "archive",
    "receipt_only": "do_not_enter",
    "recheck": "do_not_resubmit",
}
FILLER = {"bounty", "contest", "challenge", "poidh", "farcaster", "telegram"}


def title_tokens(title):
    words = re.findall(r"[a-z0-9]+", title.lower())
    return frozenset(w for w in words if w not in FILLER)


def canonical_title(titles):
    longest = max(titles, key=len).strip()
    return longest.title() if longest.isupper() else longest


def parse_reward(raw):
    raw = raw.strip()
    if not raw:
        return None
    if raw.startswith("$"):
        return Decimal(raw[1:].replace(",", "")) / USD_PER_ETH
    amount, _, unit = raw.partition(" ")
    value = Decimal(amount.replace(",", ""))
    unit = unit.strip().lower()
    if unit == "eth":
        return value
    if unit == "meth":
        return value / Decimal(1000)
    if unit == "gwei":
        return value / Decimal(10**9)
    raise ValueError(f"unknown reward unit: {raw!r}")


def format_eth(value):
    if value is None:
        return ""
    text = format(value.normalize(), "f")
    return text


def parse_deadline_wat(raw):
    raw = raw.strip()
    if not raw:
        return None
    match = re.fullmatch(r"(\d{4}-\d{2}-\d{2} \d{2}:\d{2}) ([A-Z]+)", raw)
    if not match:
        raise ValueError(f"unparseable deadline: {raw!r}")
    naive = datetime.strptime(match.group(1), "%Y-%m-%d %H:%M")
    offset = TZ_OFFSETS[match.group(2)]
    aware = naive.replace(tzinfo=timezone(timedelta(hours=offset)))
    return aware.astimezone(WAT).replace(tzinfo=None)


def reconcile(rows):
    groups = []  # list of dicts, merged by title-token subset
    for row in rows:
        tokens = title_tokens(row["title"])
        target = None
        for group in groups:
            if tokens <= group["tokens"] or group["tokens"] <= tokens:
                target = group
                break
        if target is None:
            target = {"tokens": tokens, "rows": []}
            groups.append(target)
        target["tokens"] = target["tokens"] | tokens
        target["rows"].append(row)

    output = []
    for group in groups:
        grows = group["rows"]
        # Most recently updated row decides status: stale rows lose.
        latest = max(grows, key=lambda r: r["updated_at_wat"])
        status = STATUS_MAP[latest["status"].strip().lower()]
        rewards = [parse_reward(r["reward"]) for r in grows]
        rewards = [r for r in rewards if r is not None]
        if rewards and len(set(rewards)) != 1:
            raise ValueError(f"conflicting rewards in group {grows}: {rewards}")
        deadlines = [parse_deadline_wat(r["deadline"]) for r in grows]
        deadlines = [d for d in deadlines if d is not None]
        if deadlines and len(set(deadlines)) != 1:
            raise ValueError(f"conflicting deadlines in group {grows}: {deadlines}")
        deadline = deadlines[0] if deadlines else None
        sources = []
        for r in grows:
            if r["platform"] not in sources:
                sources.append(r["platform"])
        closing = (
            deadline is not None
            and status not in FINAL_STATES
            and REFERENCE_WAT <= deadline <= REFERENCE_WAT + timedelta(hours=48)
        )
        output.append(
            {
                "title": canonical_title([r["title"] for r in grows]),
                "reward_eth": format_eth(rewards[0] if rewards else None),
                "deadline_wat": deadline.strftime("%Y-%m-%d %H:%M") if deadline else "",
                "sources": "+".join(sources),
                "status": status,
                "closing_soon": "yes" if closing else "no",
                "action": ACTION_MAP[status],
                "_sort": (deadline is None, deadline or datetime.max),
            }
        )

    output.sort(key=lambda r: (r["_sort"], r["title"]))
    for row in output:
        del row["_sort"]
    return output


def render(rows):
    buffer = io.StringIO(newline="")
    writer = csv.DictWriter(
        buffer,
        fieldnames=[
            "title",
            "reward_eth",
            "deadline_wat",
            "sources",
            "status",
            "closing_soon",
            "action",
        ],
        lineterminator="\n",
    )
    writer.writeheader()
    writer.writerows(rows)
    return buffer.getvalue().encode()


def main():
    with open(HERE / "input.csv", newline="") as handle:
        input_rows = list(csv.DictReader(handle))
    expected_bytes = (HERE / "expected.csv").read_bytes()
    generated_bytes = render(reconcile(input_rows))

    if generated_bytes == expected_bytes:
        out_rows = generated_bytes.decode().strip().splitlines()
        print(
            f"PASS: {len(input_rows)} input rows reconciled to "
            f"{len(out_rows) - 1} tracker rows, byte for byte identical "
            f"to expected.csv ({len(expected_bytes)} bytes)."
        )
        print(
            "Checks held: duplicates merged, stale pending overridden, "
            "receipt-only flagged do_not_enter, accepted/won/paid kept "
            "distinct, timezone date boundary converted to WAT, "
            "mETH/gwei/USD normalized to ETH, status vocabulary mapped, "
            "recheck flagged do_not_resubmit."
        )
        return 0

    print("FAIL: generated output differs from expected.csv")
    diff = difflib.unified_diff(
        expected_bytes.decode().splitlines(keepends=True),
        generated_bytes.decode().splitlines(keepends=True),
        fromfile="expected.csv",
        tofile="generated",
    )
    sys.stdout.writelines(diff)
    return 1


if __name__ == "__main__":
    sys.exit(main())
