# Weekly auto-refresh routine

The site is rebuilt weekly by a **Claude Code cloud agent** (a "routine"), not a
local cron job. It runs in Anthropic's cloud, checks out this repo, rebuilds from
the live PDF, and republishes the Artifact.

- **Schedule:** `CRON_TZ=America/New_York 0 5,9 * * 3` = **Wednesday 5:00 and 9:00 AM New York
  time** (a run can start some minutes later). It was midnight until 2026-12-02, when the PDF
  was not yet up; Masa U'Matan posts it late some weeks, so there are now two slots.
- **Two runs, one publish:** each run rebuilds from the live PDF. If nothing changed besides
  `generated_at` (the list is not posted yet, or the 5:00 run already published it), the run
  reverts the rebuild, commits nothing and reports "no new list yet" / "already up to date". If neither
  slot finds a new list, the second report says so and the owner looks into it. The routine
  never schedules anything itself.
- **Model:** `claude-sonnet-5`
- **Environment:** `Default` (`env_01FcpMNRFRziToQU1Rdh3wMo`)
- **Tools:** `Bash`, `Read`, `Write`, `Edit`, `Glob`, `Grep`, `Artifact` only. Do not add `RemoteTrigger`:
  an unattended run that reads a PDF should not be able to create or run other routines.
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
   - **No new list** (`git diff -U0 listings.json` shows nothing but `generated_at`): revert the rebuild
     (`git checkout -- docs listings.json data`), skip steps 4 and 5, commit nothing, report that
     there is no new list yet (or that it is already up to date).
4. `git add docs listings.json data/neighborhoods_seen.json && git commit && git push` -
   stages only the files `build.py` writes (never `git add -A`: the repo is public). This updates the public site
   <https://lakewoodnjrentals.com> (GitHub Pages serves `docs/`).
5. Republish the private Artifact copy.
6. Report: list date, listing count, tests, every WARN, push result, site URL (or, on the
   no-new-list path, that there is no new list yet).

## Re-create the routine (if deleted)

With the `schedule` skill / `RemoteTrigger` tool:

```json
{
  "action": "create",
  "body": {
    "name": "Lakewood NJ Area Rentals — weekly refresh",
    "cron_expression": "CRON_TZ=America/New_York 0 5,9 * * 3",
    "enabled": true,
    "job_config": {
      "ccr": {
        "environment_id": "env_01FcpMNRFRziToQU1Rdh3wMo",
        "session_context": {
          "model": "claude-sonnet-5",
          "sources": [{"git_repository": {"url": "https://github.com/OWNER/lakewood-rentals"}}],
          "allowed_tools": ["Bash", "Read", "Write", "Edit", "Glob", "Grep", "Artifact"]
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
