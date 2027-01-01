#!/usr/bin/env python3
"""Break the code on purpose, one line at a time, and see that a test fails.

tools/faults.json holds single faults that were tried on the code that reads the rental PDF and says how an ad is
reached (a word dropped from a list the note reader matches by, a condition turned round, a guard taken out):
[{"file", "name", "old", "new"}]. Each is put into a copy of the repo, the tests for its file are run there, and the
copy is put back; this folder is never changed. A fault that every test passes is a rule no test holds: write the test.

    python3 tools/faults.py                      every fault (roughly a quarter of an hour with six copies at once)
    python3 tools/faults.py --file parse.py      the faults of one file
    python3 tools/faults.py --name shtiebel      the faults whose name holds these letters
    python3 tools/faults.py --list               only say which faults still apply to the code as it stands
    --jobs N        copies of the repo to work in at once (default 4)
    --every-test    a fault that its own file's tests pass is tried against every test before it counts as unnoticed

A fault applies while its "old" text stands exactly once in its file. After a change to a line that a fault names it
no longer applies: write it again for the new line or take it out, so that the list keeps saying what the tests hold.
The exit code is 1 when a fault goes unnoticed or no longer applies.
"""
import argparse
import concurrent.futures
import json
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
FILE = ROOT / "tools" / "faults.json"
NODE, PY = "node --test tests/search.test.js", sys.executable + " -m unittest -f "
TESTS = {"site/search-core.js": NODE, "site/template.html": NODE, "site/pages.js": NODE, "parse.py": PY + "tests.test_parser",
         "build.py": PY + "tests.test_checks", "pages.py": PY + "tests.test_pages",
         "listed.py": PY + "tests.test_listed", "geo.py": PY + "tests.test_geo tests.test_streets"}
QUICK = {NODE: NODE.replace("--test ", '--test --test-name-pattern="how an ad asks" ')}       # tried first: one second, and most of that file's faults end there
EVERY = [NODE, PY + "discover -s tests"]
SECONDS = {NODE: 7, PY + "tests.test_checks": 95, PY + "tests.test_pages": 15, PY + "tests.test_parser": 1}   # as measured, to share the work out
LEFT_OUT = shutil.ignore_patterns(".git", ".claude", "business", "node_modules", "__pycache__", "preview")
LIMIT = 1800                    # seconds: a fault can make a test run without end, which is a test that fails


def applies(fault, root=ROOT):
    """How often the fault's old text stands in its file (1 = it applies), or -1 when the file is gone."""
    path = root / fault["file"]
    return path.read_text(encoding="utf-8").count(fault["old"]) if path.is_file() else -1


def run(command, folder):
    """(a test failed, the first lines that say which) for a test command run in a copy of the repo."""
    try:
        done = subprocess.run(command, shell=True, cwd=folder, capture_output=True, text=True, timeout=LIMIT)
    except subprocess.TimeoutExpired:
        return True, ["ran for more than %d seconds" % LIMIT]
    said = [line.strip() for line in (done.stdout + done.stderr).splitlines() if re.match(r"\s*(FAIL:|ERROR:|not ok )", line)]
    return done.returncode != 0, said


def try_faults(folder, faults, every_test):
    """Put each fault into the copy at `folder`, run its tests, put the file back. [(fault, noticed, by)]."""
    results = []
    for fault in faults:
        target = folder / fault["file"]
        sound = target.read_text(encoding="utf-8")
        commands = [TESTS[fault["file"]]] if fault["file"] in TESTS else list(EVERY)
        commands = [QUICK[c] for c in commands if c in QUICK] + commands
        if every_test:
            commands += [c for c in EVERY if c not in commands]
        noticed, by = False, []
        try:
            target.write_text(sound.replace(fault["old"], fault["new"]), encoding="utf-8")
            for command in commands:
                noticed, by = run(command, folder)
                if noticed:
                    break
        finally:
            target.write_text(sound, encoding="utf-8")
        results.append((fault, noticed, by[:1]))
        print(("noticed    " if noticed else "UNNOTICED  ") + fault["file"] + ": " + fault["name"] + ("   [" + by[0][:90] + "]" if by else ""), flush=True)
    return results


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--file", help="only the faults of this file, e.g. site/search-core.js")
    parser.add_argument("--name", help="only the faults whose name holds these letters")
    parser.add_argument("--list", action="store_true", help="say which faults apply, and run nothing")
    parser.add_argument("--jobs", type=int, default=4, help="copies of the repo to work in at once")
    parser.add_argument("--every-test", action="store_true", help="try a fault its own tests pass against every test")
    args = parser.parse_args(argv)
    faults = [f for f in json.loads(FILE.read_text(encoding="utf-8"))["faults"]
              if (not args.file or f["file"] == args.file) and (not args.name or args.name.lower() in f["name"].lower())]
    stale = [f for f in faults if applies(f) != 1]
    live = [f for f in faults if applies(f) == 1]
    for f in stale:
        print("NO LONGER APPLIES  %s: %s   (its old text stands %d times)" % (f["file"], f["name"], applies(f)))
    print("%d faults, %d apply to the code as it stands" % (len(faults), len(live)))
    if args.list or not live:
        return 1 if stale else 0
    with tempfile.TemporaryDirectory(prefix="faults-") as tmp:
        jobs = max(1, min(args.jobs, len(live)))
        folders = [pathlib.Path(tmp) / ("copy%d" % i) for i in range(jobs)]
        for folder in folders:
            shutil.copytree(ROOT, folder, ignore=LEFT_OUT)
        needed = set(EVERY) if args.every_test else set()
        for fault in live:
            needed.update([TESTS[fault["file"]]] if fault["file"] in TESTS else EVERY)
        for command in sorted(needed):
            failed, said = run(command, folders[0])
            if failed:
                print("The tests fail before any fault is put in (%s): %s" % (command, "; ".join(said[:3]) or "no test named"))
                return 2
        shares, load = [[] for _ in folders], [0] * jobs
        for fault in sorted(live, key=lambda f: -SECONDS.get(TESTS.get(f["file"]), 150)):
            least = load.index(min(load))
            shares[least].append(fault)
            load[least] += SECONDS.get(TESTS.get(fault["file"]), 150)
        with concurrent.futures.ThreadPoolExecutor(jobs) as pool:
            results = [r for part in pool.map(try_faults, folders, shares, [args.every_test] * jobs) for r in part]
    unnoticed = [f for f, noticed, _ in results if not noticed]
    print("\n%d of %d faults made a test fail." % (len(results) - len(unnoticed), len(results)))
    for f in unnoticed:
        print("  unnoticed: %s: %s\n      was: %s\n      now: %s" % (f["file"], f["name"], f["old"][:200], f["new"][:200]))
    if stale:
        print("%d no longer apply as written (listed above)." % len(stale))
    return 1 if unnoticed or stale else 0


if __name__ == "__main__":
    sys.exit(main())
