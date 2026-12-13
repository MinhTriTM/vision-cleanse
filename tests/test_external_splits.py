"""Regression tests: data.yaml must not pull files from outside root.

SEC-2026-12-14-364: a ``data.yaml`` shipped with an untrusted
dataset could point ``train:`` at an absolute or ``../`` path
outside the dataset root; ``--apply`` then moved duplicate files
from that outside directory into quarantine. Split paths resolving
outside root are now skipped with a warning unless the caller
explicitly opts in with ``allow_external_splits``.
"""

import shutil
import tempfile
import unittest
from pathlib import Path

from helpers import photo_like

from vision_cleanse import clean
from vision_cleanse.cli import build_parser
from vision_cleanse.utils import move_to_quarantine


class TestExternalSplits(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.root = self.tmp / "ds"
        self.outside = self.tmp / "outside"
        (self.root / "images" / "val").mkdir(parents=True)
        self.outside.mkdir(parents=True)
        photo_like(self.root / "images" / "val" / "a.jpg", seed=1)
        # Byte-identical copy outside the root: the would-be victim.
        shutil.copy(
            self.root / "images" / "val" / "a.jpg", self.outside / "victim.jpg"
        )

    def _write_yaml(self, train_value: str) -> None:
        (self.root / "data.yaml").write_text(
            f"train: {train_value}\nval: images/val\nnc: 1\nnames: [cat]\n",
            encoding="utf-8",
        )

    def test_absolute_external_split_skipped_by_default(self):
        self._write_yaml(str(self.outside))
        qdir = self.tmp / "q"
        report = clean(
            self.root, splits=("train", "val"),
            dry_run=False, quarantine_dir=qdir, report_dir=None,
        )
        self.assertEqual(report["images_found"], 1)
        self.assertEqual(report["to_quarantine"], 0)
        self.assertTrue((self.outside / "victim.jpg").exists())
        self.assertTrue(report["warnings"])
        self.assertEqual(
            report["layout"]["skipped_external_splits"][0]["split"], "train"
        )

    def test_relative_escape_split_skipped_by_default(self):
        self._write_yaml("../outside")
        report = clean(self.root, splits=("train", "val"), report_dir=None)
        self.assertEqual(report["images_found"], 1)
        self.assertTrue(report["warnings"])
        self.assertTrue((self.outside / "victim.jpg").exists())

    def test_path_key_escape_skipped_by_default(self):
        (self.outside / "train").mkdir()
        shutil.copy(
            self.outside / "victim.jpg", self.outside / "train" / "victim.jpg"
        )
        (self.root / "data.yaml").write_text(
            "path: ../outside\ntrain: train\nval: ../ds/images/val\n"
            "nc: 1\nnames: [cat]\n",
            encoding="utf-8",
        )
        report = clean(self.root, splits=("train", "val"), report_dir=None)
        # train resolves outside via path: -> skipped (no in-root
        # fallback exists); val falls back to in-root images/val.
        self.assertEqual(report["images_found"], 1)
        self.assertTrue(report["warnings"])
        self.assertTrue((self.outside / "train" / "victim.jpg").exists())

    def test_allow_external_splits_opt_in_scans(self):
        self._write_yaml(str(self.outside))
        report = clean(
            self.root, splits=("train", "val"), report_dir=None,
            allow_external_splits=True,
        )
        self.assertEqual(report["images_found"], 2)
        self.assertEqual(report["warnings"], [])

    def test_symlink_file_to_outside_not_moved(self):
        (self.root / "images" / "train").mkdir(parents=True)
        link = self.root / "images" / "train" / "link.jpg"
        try:
            link.symlink_to(self.outside / "victim.jpg")
        except OSError:
            self.skipTest("symlinks not available on this platform")
        self._write_yaml("images/train")
        qdir = self.tmp / "q"
        report = clean(
            self.root, splits=("train", "val"),
            dry_run=False, quarantine_dir=qdir, report_dir=None,
        )
        self.assertEqual(report["images_found"], 1)
        self.assertTrue((self.outside / "victim.jpg").exists())
        self.assertTrue(link.is_symlink())

    def test_move_to_quarantine_refuses_outside_file(self):
        with self.assertRaises(ValueError):
            move_to_quarantine(
                self.outside / "victim.jpg", self.root, self.tmp / "q"
            )
        self.assertTrue((self.outside / "victim.jpg").exists())

    def test_cli_flag_parses(self):
        args = build_parser().parse_args(["ds", "--allow-external-splits"])
        self.assertTrue(args.allow_external_splits)
        args = build_parser().parse_args(["ds"])
        self.assertFalse(args.allow_external_splits)


if __name__ == "__main__":
    unittest.main()
