# Weekly auto-refresh routine

The site is rebuilt weekly by a **Claude Code cloud agent** (a "routine"), not a
local cron job. It runs in Anthropic's cloud, checks out this repo, rebuilds from
the live PDF, and republishes the Artifact.

- **Schedule:** `CRON_TZ=America/New_York 0 5 * * 3` = **Wednesday 5:00 AM New York
  time** (10:00 UTC in winter, 09:00 UTC in summer; a run can start some minutes later).
  Moved 5 hours later than the original midnight slot (owner, 2026-12-02): the Dec. 2 PDF
  was not yet up at midnight, so the first check now lands later in the morning.
- **Retry if nothing new:** if step 3 finds the downloaded PDF's `list_date` already matches
  `listings.json` (no new list yet), the run does not commit, and instead schedules **one**
  one-shot follow-up run about 4 hours later (`CRON_TZ=America/New_York 0 9 * * 3`, i.e.
  9:00 AM New York the same morning) with the `schedule` skill / `RemoteTrigger` tool, using
  the same `job_config` as this routine. It then reports that no new list was found and a
  recheck was scheduled. The follow-up run does the same thing again but does **not**
  reschedule itself a second time (so a stuck PDF update means a human checks in, not an
  infinite chain) - if it also finds nothing new, it just reports that and stops.
  This means the routine's `allowed_tools` must include the scheduling tool in addition to
  `Bash, Read, Write, Edit, Glob, Grep, Artifact`.
- **Model:** `claude-sonnet-5`
- **Environment:** `Default` (`env_01FcpMNRFRziToQU1Rdh3wMo`)
- **Tools:** `Bash`, `Read`, `Write`, `Edit`, `Glob`, `Grep`, `Artifact`, plus the `schedule`
  skill / `RemoteTrigger` tool (needed for the retry step above)
- **Manage / disable:** <https://claude.ai/code/routines>

## Agent prompt

The authoritative copy is the routine's saved prompt (claude.ai/code/routines);
this is a summary of what it does, in order:

1. `python3 -m pip install -r requirements.txt`
2. **Tests first** (`python3 -m unittest discover -s tests`, plus
   `node --test tests/search.test.js` if Node exists). Any failure stops the run. The tests check the code against a
   frozen sample week (`tests/fixtures/week.json`), so last week's list cannot block this week's refresh.
3. `python3 build.py` - downloads the PDF, parses it, runs the data-quality gate
   in `checks.py`.
   - `ABORT:` lines (hard failure): stop, write nothing, report them. The public
     site keeps last week's data.
   - `WARN:` lines (soft): continue, and include them in the report so the
     right rules get added to `parse.py`.
   - **No new list** (the downloaded PDF's `list_date` matches the one already in
     `listings.json`): revert the rebuild (nothing to commit), and if this run is the
     first check of the week (not itself a scheduled retry), create one one-shot
     `RemoteTrigger` about 4 hours out for a second check, then stop and report that
     no new list was found yet. A run that was itself that retry does not schedule
     another one.
4. `git add -A && git commit && git push` - this updates the public site
   <https://lakewoodnjrentals.com> (GitHub Pages serves `docs/`).
5. Republish the private Artifact copy.
6. Report: list date, listing count, tests, every WARN, push result, site URL (or,
   on the no-new-list path, that no new list was found and whether a recheck was scheduled).

## Re-create the routine (if deleted)

With the `schedule` skill / `RemoteTrigger` tool:

```json
{
  "action": "create",
  "body": {
    "name": "Lakewood NJ Area Rentals — weekly refresh",
    "cron_expression": "CRON_TZ=America/New_York 0 5 * * 3",
    "enabled": true,
    "job_config": {
      "ccr": {
        "environment_id": "env_01FcpMNRFRziToQU1Rdh3wMo",
        "session_context": {
          "model": "claude-sonnet-5",
          "sources": [{"git_repository": {"url": "https://github.com/OWNER/lakewood-rentals"}}],
          "allowed_tools": ["Bash", "Read", "Write", "Edit", "Glob", "Grep", "Artifact", "RemoteTrigger"]
        },
        "events": [{"data": {
          "uuid": "GENERATE-A-FRESH-UUID",
          "session_id": "",
          "type": "user",
          "parent_tool_use_id": null,
          "message": {"role": "user", "content": "<the agent prompt above>"}
        }}]
      }
    }
  }
}
```
