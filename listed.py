"""When was each ad first listed? ("Listed since Dec. 9, 2026")

An ad's code says which issue of the paper it was placed for (`11TT81_1061:7` is issue 1181), and the issue goes up by one
with every list. The paper skips some weeks (holidays), so between two issues whose dates are known the date is a range,
never a guess: the page says "Sept.-Oct. 2026" or "2025" when that is all that is known.

A renewed ad gets a new code. The build therefore looks for every ad in the listings.json it is about to replace (by its
code, by its code without the type letters, which the paper redraws, or by what it says) and keeps the date it had.

An advertiser who comes back gets the OLD code back: an ad with a 2022 code can have been out of the paper for years. The code
then says when the ad was first placed, not since when it has been listed. So each ad also has `seen`, the first list of the
unbroken run it is in now, as far as the saved lists go. An ad that was missing from the list before says "Back in the list
since Dec. 9, 2026", and one with an old code that was there when our record began says "Listed since Nov. 18, 2026 or earlier".
"""
import collections
import datetime
import hashlib
import json
import pathlib
import re

import seo

ISSUE_DATES = pathlib.Path(__file__).parent / "data" / "issue_dates.json"
CODE = re.compile(r"^([^_]*)_+(\d+):\d+$")
BATCH = re.compile(r"(\d{3,4}):\d+$")        # the batch of a code whose issue does not read
REAL_CODE = re.compile(r"\d[_:]\d")          # an ad code as printed, not a made-up id ("p2r18")
WEEK = datetime.timedelta(days=7)
MAX_OFF = 6                                  # how far an issue may be from what its batch says before the code is a misreading
UNBROKEN = 3 * WEEK                          # two lists further apart than this: what ran in between is not known
STALE = 12 * WEEK                            # a code this much older than the run we saw does not date the run
MONTHS = ["Jan.", "Feb.", "March", "April", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."]


def day(text):
    try:
        return datetime.date.fromisoformat(text)
    except (TypeError, ValueError):
        return None


def strings(v):
    """The texts of a list, whatever a file really holds there."""
    return [i for i in v if isinstance(i, str)] if isinstance(v, list) else []


def numbers(x):
    """(issue, batch) of an ad: "11TT81_1061:7" -> (1181, 1061). (None, None) when the code does not read."""
    m = CODE.match(str(x.get("id") or ""))
    issue = re.sub(r"\D", "", m.group(1)) if m else ""
    return (int(issue), int(m.group(2))) if 3 <= len(issue) <= 5 else (None, None)


def ad_print(x):
    """A short print of what an ad says, to know it again under another code: its first phone number, its place as printed
    and its words (letters and figures only). "" for an ad that lacks one of them."""
    def squash(v):
        return re.sub(r"[^a-z0-9]", "", str(v or "").lower())
    first = (strings(x.get("phones")) or [""])[0]
    place, words = squash(x.get("location_printed") or x.get("location")), squash(x.get("comments"))
    if not (first and place and words):
        return ""
    return hashlib.sha1(f"{first}|{place}|{words}".encode("utf-8", "replace")).hexdigest()[:12]


def match(listings, before):
    """{index in `listings`: its ad in `before`}. A code without its letters, and a print, each vouch for one row only:
    the paper sometimes sets a second home under the code of an ad it already lists."""
    found, left = {}, dict(enumerate(before))

    def code(name):                                  # `id_was`: what the parser called this ad before it read the code right
        def of(x):
            v = x.get(name)
            v = (strings(v) or [""])[0] if isinstance(v, list) else v
            return v if isinstance(v, str) and REAL_CODE.search(v) else ""
        return of

    def letterless(name):
        return lambda x: re.sub(r"[A-Za-z]", "", code(name)(x))

    for key, was in ((code("id"),) * 2, (code("id_was"), code("id")), (letterless("id"),) * 2,
                     (letterless("id_was"), letterless("id")), (ad_print,) * 2):
        rows = collections.defaultdict(list)
        for j, old in left.items():
            rows[was(old)].append(j)
        for i, x in enumerate(listings):
            if i not in found and key(x) and rows.get(key(x)):
                found[i] = left.pop(rows[key(x)].pop(0))
    return found


def interpolate(points, x):
    """The value at x on the line through sorted (x, y) points, carried on past either end."""
    i = next((i for i in range(1, len(points) - 1) if x <= points[i][0]), len(points) - 1)
    (xa, ya), (xb, yb) = points[i - 1], points[i]
    return ya + (yb - ya) * (x - xa) / (xb - xa)


def newest_issue(listings):
    """(issue, its middle batch) of this list: the highest issue at least 3 ads share, or (None, None)."""
    per = collections.defaultdict(list)
    for x in listings:
        issue, batch = numbers(x)
        if issue:
            per[issue].append(batch)
    top = max((i for i, b in per.items() if len(b) >= 3), default=None)
    return (top, sorted(per[top])[len(per[top]) // 2]) if top else (None, None)


def issue_range(issue, dates):
    """The first and last day issue `issue` can have come out: one list a week, some weeks skipped. The first day is None for
    an issue older than every known one; None for one newer than all of them (a misread code)."""
    if issue in dates:
        return dates[issue], dates[issue]
    below, above = [i for i in dates if i < issue], [i for i in dates if i > issue]
    if not above:
        return None
    last = dates[min(above)] - WEEK * (min(above) - issue)
    if not below:
        return None, last
    return min(dates[max(below)] + WEEK * (issue - max(below)), last), last


def settle(kept, code):
    """An ad's remembered range and the one its code gives: what both allow, or, when they exclude each other, what was
    remembered (a renewed ad has a newer code; one entered late was not yet in the list its code names)."""
    if not kept or not code:
        return kept or code
    low, high = max(kept[0] or datetime.date.min, code[0] or datetime.date.min), min(kept[1], code[1])
    if low > high:
        return kept
    return (None if low == datetime.date.min else low), high


def label(first, last):
    """What the page says after "Listed since"."""
    if first is None:
        return f"{last.year} or earlier"
    if last - first < WEEK:
        return f"{MONTHS[last.month - 1]} {last.day}, {last.year}"
    a, b = MONTHS[first.month - 1], MONTHS[last.month - 1]
    if (last - first).days <= 62:
        if first.year != last.year:
            return f"{a} {first.year}\u2013{b} {last.year}"
        return f"{a} {last.year}" if a == b else f"{a}\u2013{b} {last.year}"
    return str(last.year) if first.year == last.year else f"{first.year}\u2013{last.year}"


def since(x):
    """The whole line the page shows, "" for an ad whose date is not known (search-core.js has the same: listedSince)."""
    return f"{'Back in the list' if x.get('back') else 'Listed'} since {x['listed_since']}" if x.get("listed_since") else ""


def read_day(list_date, dates, top):
    """The day of a list. One whose printed date does not read is put a week after the last known issue for each issue
    since (build.py warns about such a date); None when its issue is not known either."""
    printed = day(seo.iso_date(list_date if isinstance(list_date, str) else ""))
    last = max(dates, default=None)
    if printed or not (top and last) or not 0 <= top - last <= 3:
        return printed or dates.get(top)
    return dates[last] + WEEK * (top - last)


def mark(listings, list_date, previous=None, known=None):
    """Set on every ad `listed` ([first, last] possible day of its first list), `seen` and `back` (the run it is in now),
    `listed_since` (the words) and `new_this_week`. Returns what the next build must know, for listings.json: `issue_dates`
    and `listed_on`, the day of this list. `previous` is the listings.json being replaced: the list before, or this same
    list built again, whose answers are kept."""
    known = known or json.loads(ISSUE_DATES.read_text())
    previous = previous if isinstance(previous, dict) else {}
    kept = previous.get("issue_dates")
    kept = {i: d for i, d in kept.items() if str(i).isdigit()} if isinstance(kept, dict) else {}
    dates = {int(i): day(d) for i, d in {**kept, **known["dates"]}.items() if day(d)}
    top, middle = newest_issue(listings)
    today = read_day(list_date, dates, top)
    was = day(previous.get("listed_on")) or day(seo.iso_date(previous.get("list_date") if isinstance(previous.get("list_date"), str) else ""))
    for x in listings:
        for key in ("listed", "listed_since", "new_this_week", "seen", "back"):
            x.pop(key, None)
    if not today:
        return {"issue_dates": {str(i): d.isoformat() for i, d in sorted(dates.items())}}

    last = max((i for i, d in dates.items() if d <= today), default=None)
    if top and last and last < top <= last + (today - dates[last]).days // 7 + 1:
        dates[top] = today
    batches = {b: i for i, b in known["batches"]}
    if top in dates and middle > max(batches):
        batches[middle] = top
    batches = sorted(batches.items())

    rows = previous.get("listings")
    before = [x for x in rows if isinstance(x, dict)] if isinstance(rows, list) and was and was <= today else []
    old = match(listings, before)
    follows = bool(before) and today - was <= UNBROKEN          # the list before is this one's neighbour (or itself)
    for i, x in enumerate(listings):
        issue, batch = numbers(x)
        if issue and abs(issue - interpolate(batches, batch)) > MAX_OFF:
            issue = None                                   # one of the code's two numbers was misread: neither is believed
        when = issue_range(issue, dates) if issue else None
        batch = BATCH.search(str(x.get("id") or ""))
        if not numbers(x)[0] and batch and top:            # "RCF916:9": no issue to read, but its batch is of long ago
            latest = int(interpolate(batches, int(batch.group(1)))) + MAX_OFF
            if latest < top:
                when = None, issue_range(latest, dates)[1]
        if i in old:
            kept = old[i].get("listed")
            kept = (day(kept[0]), day(kept[1])) if isinstance(kept, list) and len(kept) == 2 and day(kept[1]) else None
            when = settle(kept, when) or (None, was)
            if was < today and when[1] > was:              # it was in the list before, whatever its code says
                when = min(when[0] or was, was), was
        elif before and was < today and (not when or when[0] == when[1] == was):
            # not in the list before: a code that does not read, or an ad entered after last week's list was made
            when = (min(was + WEEK, today), today)
        if when and when[1] > today:
            when = (min(when[0], today) if when[0] else None), today
        # the run the ad is in now: carried on from the list before, or begun with this one
        ran = i in old and follows
        seen = (day(old[i].get("seen")) or was) if ran else today
        x["seen"] = seen.isoformat()
        if ran and old[i].get("back") is True or not ran and follows and when and when[1] < was:
            x["back"] = True
        if when:
            x["listed"] = [d and d.isoformat() for d in when]
            x["new_this_week"] = when[0] is not None and today - when[0] < WEEK
            x["listed_since"] = (label(seen, seen) if x.get("back") else
                                 f"{label(seen, seen)} or earlier" if when[1] < seen - STALE else label(*when))
    return {"issue_dates": {str(i): d.isoformat() for i, d in sorted(dates.items())}, "listed_on": today.isoformat()}
