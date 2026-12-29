"""Security and input-validation regression tests for the core engine (T1.1)."""

import csv
import shutil
import tempfile
import unittest
from pathlib import Path

from helpers import photo_like

from vision_cleanse import clean
from vision_cleanse.cli import main as cli_main
from vision_cleanse.utils import _csv_safe, write_conflict_report


class TestCoreSecurityAndValidation(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.root = self.tmp / "ds"
        (self.root / "images" / "train").mkdir(parents=True)
        (self.root / "labels" / "train").mkdir(parents=True)
        photo_like(self.root / "images" / "train" / "a.jpg", seed=1)

    def test_missing_root_raises_and_cli_exits_2(self):
        missing = self.tmp / "does_not_exist"
        with self.assertRaises(FileNotFoundError):
            clean(missing, report_dir=None)
        code = cli_main([str(missing), "--report-dir", str(self.tmp / "rep")])
        self.assertEqual(code, 2)

    def test_file_as_root_raises(self):
        f = self.tmp / "not_a_dir.txt"
        f.write_text("hi", encoding="utf-8")
        with self.assertRaises(NotADirectoryError):
            clean(f, report_dir=None)

    def test_invalid_hash_algo_and_thresholds_raise(self):
        with self.assertRaises(ValueError):
            clean(self.root, hash_algo="shake_128", report_dir=None)
        with self.assertRaises(ValueError):
            clean(self.root, phash_threshold=-1, report_dir=None)
        with self.assertRaises(ValueError):
            clean(self.root, min_size=0, report_dir=None)

    def test_duplicate_splits_do_not_self_quarantine(self):
        report = clean(
            self.root,
            splits=("train", "train"),
            dry_run=False,
            quarantine_dir=self.tmp / "q",
            report_dir=None,
        )
        self.assertEqual(report["images_found"], 1)
        self.assertEqual(report["duplicate_groups"], 0)
        self.assertEqual(report["to_quarantine"], 0)
        self.assertTrue((self.root / "images" / "train" / "a.jpg").exists())

    def test_symlink_label_outside_root_not_leaked(self):
        outside = self.tmp / "secret.txt"
        outside.write_text("TOP_SECRET_TOKEN_XYZ", encoding="utf-8")
        link = self.root / "labels" / "train" / "a.txt"
        try:
            link.symlink_to(outside)
        except OSError:
            self.skipTest("symlinks not available on this platform")
        report = clean(self.root, splits=("train",), report_dir=None)
        self.assertNotIn("TOP_SECRET_TOKEN_XYZ", str(report))
        self.assertTrue(any("label outside" in w for w in report["warnings"]))

    def test_csv_formula_injection_escaped(self):
        self.assertEqual(_csv_safe("=cmd|' /C calc'!A0"), "'=cmd|' /C calc'!A0")
        self.assertEqual(_csv_safe("+1+1"), "'+1+1")
        self.assertEqual(_csv_safe("@SUM(A1)"), "'@SUM(A1)")
        self.assertEqual(_csv_safe("normal"), "normal")
        out = write_conflict_report(
            self.tmp / "rep",
            [
                {
                    "group_id": 0,
                    "method": "exact",
                    "labels": ["=BAD()", "cat"],
                    "splits": ["train"],
                    "files": ["+evil.jpg"],
                }
            ],
        )
        with open(out, encoding="utf-8", newline="") as f:
            rows = list(csv.reader(f))
        self.assertTrue(rows[1][2].startswith("'="))
        self.assertTrue(rows[1][4].startswith("'+"))

    def test_external_dir_not_probed_before_accept(self):
        nonexistent_outside = self.tmp / "outside_missing"
        (self.root / "data.yaml").write_text(
            f"train: {nonexistent_outside}\nval: images/train\nnames: [cat]\n",
            encoding="utf-8",
        )
        report = clean(self.root, splits=("train", "val"), report_dir=None)
        self.assertEqual(report["images_found"], 1)
        self.assertTrue(report["layout"]["skipped_external_splits"])


if __name__ == "__main__":
    unittest.main()
