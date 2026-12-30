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

    def test_html_report_escapes_untrusted_fields_and_sets_csp(self):
        from vision_cleanse.html_report import write_html_report

        rep_dir = self.tmp / "html_rep"
        charts_dir = self.tmp / "custom_charts"
        charts_dir.mkdir(parents=True)
        (charts_dir / "safe.png").write_bytes(b"\x89PNG\r\n\x1a\n")
        fake_report = {
            "lang": "en",
            "images_found": '<script>alert(1)</script>',
            "groups_exact": 0,
            "groups_near": 0,
            "to_quarantine": 0,
            "label_conflicts": 0,
            "warnings": ['<img src=x onerror=alert(2)>'],
            "images_unreadable": ['<svg onload=alert(3)>'],
            "health": {"counts": {"errors": 0, "warnings": 0}, "findings": []},
            "charts": {
                "dir": str(charts_dir),
                "generated": ["safe.png", "../evil.png"],
            },
            "groups": [
                {
                    "group_id": '" onclick="alert(4)',
                    "method": 'exact"><script>alert(5)</script>',
                    "kept": [],
                    "removed": [],
                    "conflict": False,
                }
            ],
        }
        out = write_html_report(rep_dir, fake_report, [])
        content = out.read_text(encoding="utf-8")
        self.assertIn("Content-Security-Policy", content)
        self.assertIn('<html lang="en">', content)
        self.assertNotIn("<script>alert(1)</script>", content)
        self.assertNotIn("<img src=x onerror=alert(2)>", content)
        self.assertIn("&lt;img src=x onerror=alert(2)&gt;", content)
        self.assertNotIn("<svg onload=alert(3)>", content)
        self.assertNotIn('onclick="alert(4)', content)
        self.assertNotIn("<script>alert(5)</script>", content)
        self.assertIn("safe.png", content)
        self.assertNotIn("../evil.png", content)

    def test_chart_url_fetcher_blocks_external_and_file_urls(self):
        from vision_cleanse.charts import _deny_url_fetcher

        with self.assertRaises(ValueError):
            _deny_url_fetcher("file:///etc/passwd")
        with self.assertRaises(ValueError):
            _deny_url_fetcher("https://example.com/pixel.png")

    def test_unlabeled_test_does_not_quarantine_labeled_train(self):
        (self.root / "images" / "test").mkdir(parents=True)
        (self.root / "labels" / "train" / "a.txt").write_text("0 0.5 0.5 0.2 0.2\n", encoding="utf-8")
        shutil.copy(self.root / "images" / "train" / "a.jpg", self.root / "images" / "test" / "a_unlbl.jpg")
        rep = clean(self.root, splits=("train", "test"), dry_run=False, quarantine_dir=self.tmp / "q", report_dir=None)
        self.assertEqual(rep["label_conflicts"], 1)
        self.assertEqual(rep["to_quarantine"], 0)
        self.assertTrue((self.root / "images" / "train" / "a.jpg").exists())
        self.assertTrue((self.root / "labels" / "train" / "a.txt").exists())

    def test_quarantine_inside_root_rejected(self):
        with self.assertRaises(ValueError):
            clean(self.root, splits=("train",), dry_run=False, quarantine_dir=self.root / "q_inside", report_dir=None)

    def test_on_disk_report_includes_quarantine_and_manifest(self):
        import json

        shutil.copy(self.root / "images" / "train" / "a.jpg", self.root / "images" / "train" / "b.jpg")
        rep_dir = self.tmp / "rep"
        q_dir = self.tmp / "q"
        clean(self.root, splits=("train",), dry_run=False, quarantine_dir=q_dir, report_dir=rep_dir)
        on_disk = json.loads((rep_dir / "report.json").read_text(encoding="utf-8"))
        self.assertEqual(on_disk["quarantine_dir"], str(q_dir))
        self.assertEqual(on_disk["manifest"], str(q_dir / "manifest.json"))

    def test_manifest_preserves_previous_entries(self):
        import json
        from vision_cleanse.utils import write_manifest

        q_dir = self.tmp / "q_hist"
        write_manifest(q_dir, [{"image": "first.jpg"}])
        write_manifest(q_dir, [{"image": "second.jpg"}])
        data = json.loads((q_dir / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual([e["image"] for e in data], ["first.jpg", "second.jpg"])

    def test_sync_coco_refuses_overwrite_same_path(self):
        from vision_cleanse.utils import sync_coco

        coco = self.tmp / "ann.json"
        coco.write_text('{"images":[],"annotations":[]}', encoding="utf-8")
        with self.assertRaises(ValueError):
            sync_coco(coco, [], coco)

    def test_stem_collision_preserves_keeper_label(self):
        from PIL import Image

        img_dir = self.root / "images" / "train"
        lbl_dir = self.root / "labels" / "train"
        # Save identical RGB copy as PNG with the same stem "a"
        with Image.open(img_dir / "a.jpg") as im:
            im.save(img_dir / "a.png")
        (lbl_dir / "a.txt").write_text("0 0.5 0.5 0.2 0.2\n", encoding="utf-8")
        rep = clean(self.root, splits=("train",), dry_run=False, quarantine_dir=self.tmp / "q_stem", report_dir=None)
        self.assertEqual(rep["to_quarantine"], 1)
        # Shared label must still be in place for the surviving image
        self.assertTrue((lbl_dir / "a.txt").exists())

    def test_parse_data_yaml_bom_sparse_dict_quoted_comma_and_nested(self):
        from vision_cleanse.utils import parse_data_yaml

        yaml_file = self.tmp / "data.yaml"
        yaml_file.write_text(
            "\ufeffpath: ./root\n"
            "meta:\n"
            "  path: ./wrong_nested\n"
            "training: images/train\n"
            "names: {0: 'cat, wild', 2: bird}\n",
            encoding="utf-8",
        )
        parsed = parse_data_yaml(yaml_file)
        self.assertEqual(parsed["path"], "./root")
        self.assertEqual(parsed["split_paths"]["train"], "images/train")
        self.assertEqual(parsed["names"], ["cat, wild", "", "bird"])

    def test_transparent_png_not_black_alpha_blank(self):
        from PIL import Image
        from vision_cleanse.extractors import is_blank

        png = self.tmp / "alpha.png"
        im = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
        for x in range(10, 40):
            for y in range(10, 40):
                im.putpixel((x, y), (20, 20, 20, 255))
        im.save(png)
        # On white background, dark shape gives strong contrast (not blank)
        self.assertFalse(is_blank(png))

    def test_cli_fail_on_issues_exit_code_1(self):
        bad_img = self.root / "images" / "train" / "corrupt.jpg"
        bad_img.write_bytes(b"not an image")
        code = cli_main([str(self.root), "--splits", "train", "--report-dir", str(self.tmp / "rep_ci"), "--fail-on-issues"])
        self.assertEqual(code, 1)

    def test_keeper_override_and_skip_removals(self):
        (self.root / "images" / "test").mkdir(parents=True)
        train_img = self.root / "images" / "train" / "a.jpg"
        test_img = self.root / "images" / "test" / "a_test.jpg"
        shutil.copy(train_img, test_img)

        # Override keeper to train_img (normally test_img wins)
        rep = clean(
            self.root,
            splits=("train", "test"),
            dry_run=False,
            quarantine_dir=self.tmp / "q_ovr",
            report_dir=None,
            keeper_overrides={0: str(train_img)},
        )
        self.assertTrue(train_img.exists())
        self.assertFalse(test_img.exists())
        self.assertEqual(rep["removals"][0]["reason"], "user_override_duplicate")

        # Restore and test skip_removals (keep both)
        shutil.copy(train_img, test_img)
        rep_skip = clean(
            self.root,
            splits=("train", "test"),
            dry_run=False,
            quarantine_dir=self.tmp / "q_skip",
            report_dir=None,
            skip_removals=[str(train_img)],
        )
        self.assertEqual(rep_skip["to_quarantine"], 0)
        self.assertTrue(train_img.exists())
        self.assertTrue(test_img.exists())

    def test_keeper_override_ignored_for_non_member_and_conflict(self):
        (self.root / "images" / "train" / "b.jpg").write_bytes(b"not-a-member")
        other_img = self.root / "images" / "train" / "dup.jpg"
        shutil.copy(self.root / "images" / "train" / "a.jpg", other_img)
        # Non-member path is ignored safely
        rep = clean(
            self.root,
            splits=("train",),
            dry_run=True,
            report_dir=None,
            keeper_overrides={0: str(self.tmp / "outside.jpg")},
        )
        self.assertEqual(rep["to_quarantine"], 1)

    def test_yolo_seg_obb_detect_and_invalid_rows(self):
        from vision_cleanse.utils import MAX_LABEL_BYTES, parse_yolo_line, read_safe_text
        from vision_cleanse.charts import _load_boxes

        self.assertEqual(parse_yolo_line("0 0.5 0.5 0.2 0.3")[2], "detect")
        self.assertEqual(
            parse_yolo_line("1 0.1 0.2 0.4 0.2 0.4 0.6 0.1 0.6")[2],
            "obb",
        )
        self.assertEqual(
            parse_yolo_line("2 0.1 0.1 0.5 0.1 0.6 0.4 0.4 0.8 0.1 0.6")[2],
            "seg",
        )
        self.assertIsNone(parse_yolo_line("0 0.1 0.2 0.3 0.4 0.5"))  # 6 tokens invalid
        self.assertIsNone(parse_yolo_line("0 nan 0.5 0.2 0.2"))
        self.assertIsNone(parse_yolo_line("0 0.5 1.2 0.2 0.2"))
        self.assertIsNone(parse_yolo_line("-1 0.5 0.5 0.2 0.2"))

        lbl = self.root / "labels" / "train" / "a.txt"
        lbl.write_text(
            "0 0.5 0.5 0.2 0.3\n"
            "1 0.1 0.2 0.5 0.2 0.5 0.6 0.1 0.6\n"
            "2 0.2 0.1 0.4 0.1 0.6 0.3 0.4 0.5 0.2 0.5\n",
            encoding="utf-8",
        )
        rep = clean(self.root, splits=("train",), dry_run=True, report_dir=None)
        diag = rep["health"]["label_diagnostics"]
        self.assertEqual(diag["malformed_lines"], 0)
        self.assertEqual(diag["formats"], {"detect": 1, "seg": 1, "obb": 1})

        boxes = _load_boxes([{"split": "train", "path": self.root / "images" / "train" / "a.jpg", "label_path": lbl}])
        self.assertEqual(len(boxes), 3)
        # OBB bounding box derived from (0.1..0.5, 0.2..0.6)
        self.assertAlmostEqual(boxes[1]["x"], 0.3)
        self.assertAlmostEqual(boxes[1]["y"], 0.4)
        self.assertAlmostEqual(boxes[1]["w"], 0.4)
        self.assertAlmostEqual(boxes[1]["h"], 0.4)

        # Oversized label rejected via MAX_LABEL_BYTES
        huge = self.tmp / "huge.txt"
        huge.write_bytes(b"a" * (MAX_LABEL_BYTES + 1))
        with self.assertRaises(ValueError):
            read_safe_text(huge)

    def test_html_report_full_i18n_and_charts_svg_margins(self):
        from vision_cleanse.charts import _bar_svg, _donut_svg, _stacked_svg
        from vision_cleanse.html_report import write_html_report

        base_rep = {
            "images_found": 4,
            "groups_exact": 1,
            "groups_near": 0,
            "to_quarantine": 1,
            "label_conflicts": 0,
            "groups": [{"group_id": 0, "method": "exact", "kept": [str(self.root / "images" / "train" / "a.jpg")], "removed": [], "conflict": False}],
            "removals": [],
            "health": {"counts": {"errors": 0, "warnings": 0}, "findings": [], "label_diagnostics": {"label_files": 1, "lines_scanned": 3, "malformed_lines": 0, "empty_label_files": 0, "empty_label_rate": 0.0, "unknown_class_ids": [], "formats": {"detect": 1, "seg": 1, "obb": 1}}},
        }
        en_html = write_html_report(self.tmp / "rep_en", {**base_rep, "lang": "en"}, []).read_text(encoding="utf-8")
        zh_html = write_html_report(self.tmp / "rep_zh", {**base_rep, "lang": "zh"}, []).read_text(encoding="utf-8")
        self.assertIn("duplicate group review", en_html)
        self.assertIn("Images scanned", en_html)
        self.assertIn("Conflicts only", en_html)
        self.assertIn("seg=1", en_html)
        self.assertNotIn("Ảnh đã quét", en_html)
        self.assertIn("重复组审核报告", zh_html)
        self.assertIn("已扫描图片", zh_html)
        self.assertNotIn("Images scanned", zh_html)

        # SVG bar & stacked charts use left y-axis gutter so tick text doesn't collide with bars
        bar_svg = _bar_svg(["train", "val"], [10, 5], ["#4f46e5", "#06b6d4"])
        self.assertIn('x1="84"', bar_svg)
        self.assertIn('text-anchor="end"', bar_svg)
        stk_svg = _stacked_svg(["c0", "c1"], [("train", "#4f46e5", [3, 4])])
        self.assertIn('x1="84"', stk_svg)

        # Donut legend scales cleanly for 7 slices without clipping below SVG height=500
        donut_svg = _donut_svg([f"class_{i}" for i in range(7)], [10] * 7, ["#4f46e5"] * 7, 70, "boxes")
        import re
        ys = [float(m) for m in re.findall(r'<rect x="610" y="([\d.]+)"', donut_svg)]
        self.assertEqual(len(ys), 7)
        self.assertLess(max(ys), 475.0)


if __name__ == "__main__":
    unittest.main()
