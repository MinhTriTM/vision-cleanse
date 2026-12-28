"""Unit tests for VisionCleanse meaningful ID standard."""

from __future__ import annotations

import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from web.backend.domain.id_generator import generate_id, is_valid_id, parse_id


class IdGeneratorTests(unittest.TestCase):
    def test_GenerateId_YoloDataset_MatchesStandardFormat(self) -> None:
        dt = datetime(2026, 12, 29, tzinfo=timezone.utc)
        value = generate_id("DS", "YL", now=dt)
        parsed = parse_id(value)
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed.prefix, "DS")
        self.assertEqual(parsed.tag, "YL")
        self.assertEqual(parsed.date_str, "20261229")
        self.assertEqual(len(parsed.rand), 6)
        self.assertTrue(is_valid_id(value, expected_prefix="DS"))
        self.assertFalse(is_valid_id(value, expected_prefix="USR"))

    def test_GenerateId_InvalidPrefixOrTag_RaisesValueError(self) -> None:
        with self.assertRaises(ValueError):
            generate_id("BAD", "US")
        with self.assertRaises(ValueError):
            generate_id("USR", "YL")

    def test_GenerateId_MultipleCalls_ProduceUniqueIds(self) -> None:
        ids = {generate_id("SCN", "DR") for _ in range(100)}
        self.assertEqual(len(ids), 100)


if __name__ == "__main__":
    unittest.main()
