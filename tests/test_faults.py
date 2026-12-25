"""The kept list of deliberate faults (tools/faults.json) still fits the code. tools/faults.py is what runs them."""
import importlib.util
import json
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("faults", ROOT / "tools" / "faults.py")
faults = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(faults)


class TheKeptFaults(unittest.TestCase):
    def setUp(self):
        self.faults = json.loads(faults.FILE.read_text(encoding="utf-8"))["faults"]

    def test_every_fault_still_applies_to_the_code_as_it_stands(self):
        """A fault names a line by its text. After a change to that line it can no longer be put in, and the rule it stood
        for is held by nothing that anyone can run: write the fault again for the new line, or take it out
        (python3 tools/faults.py --list says which)."""
        stale = ["%s: %s (its old text stands %d times)" % (f["file"], f["name"], faults.applies(f))
                 for f in self.faults if faults.applies(f) != 1]
        self.assertEqual(stale, [])

    def test_the_list_is_well_formed(self):
        self.assertTrue(self.faults)
        seen = set()
        for f in self.faults:
            self.assertEqual(sorted(f), ["file", "name", "new", "old"], f.get("name"))
            self.assertIn(f["file"], faults.TESTS, f["name"])            # the tests that must notice it are known
            self.assertTrue(f["name"].strip() and f["old"], f["name"])
            self.assertNotEqual(f["old"], f["new"], f["name"])
            self.assertNotIn((f["file"], f["name"]), seen, f["name"])    # one name, one fault
            seen.add((f["file"], f["name"]))


if __name__ == "__main__":
    unittest.main()
