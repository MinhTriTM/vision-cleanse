"""Equivalence, scale, and incremental-cache tests for MIH matching & FeatureCache (0.4.0)."""

import random
import shutil
import tempfile
import time
import unittest
from pathlib import Path

from helpers import photo_like

from vision_cleanse import clean
from vision_cleanse.matchers import UnionFind, group_duplicates, hamming


def _brute_force_groups(records: list[dict], pt: int, dt: int, near_mode: str) -> set[tuple[int, ...]]:
    n = len(records)
    uf = UnionFind(n)
    for i in range(n):
        for j in range(i + 1, n):
            dp = hamming(records[i]["phash"], records[j]["phash"]) <= pt
            dd = hamming(records[i]["dhash"], records[j]["dhash"]) <= dt
            near = (dp or dd) if near_mode == "or" else (dp and dd)
            if records[i].get("blank") or records[j].get("blank"):
                near = False
            if records[i]["md5"] == records[j]["md5"] or near:
                uf.union(i, j)
    return {tuple(sorted(g)) for g in uf.groups()}


def _make_records(seed: int, n: int, planted_dist: int) -> list[dict]:
    rng = random.Random(seed)
    recs = []
    for i in range(n):
        recs.append({
            "md5": f"hash-{i}",
            "phash": rng.getrandbits(64),
            "dhash": rng.getrandbits(64),
            "blank": (i % 40 == 0),
        })
    # Plant boundary near-duplicates with exact Hamming distance == planted_dist
    for base in range(5, min(n - 10, 60), 10):
        flip_bits = rng.sample(range(64), planted_dist)
        mask = 0
        for b in flip_bits:
            mask |= 1 << b
        recs[base + 1]["phash"] = recs[base]["phash"] ^ mask
        if base % 20 == 5:
            # Also plant dhash match for AND mode testing
            recs[base + 1]["dhash"] = recs[base]["dhash"] ^ mask
    # Plant one exact duplicate
    recs[2]["md5"] = recs[1]["md5"]
    return recs


class TestMihMatcherAndCache(unittest.TestCase):
    def test_mih_matches_brute_force_exact_for_all_radii(self):
        for thr in (3, 6, 10):
            for mode in ("or", "and"):
                recs = _make_records(seed=42 + thr, n=320, planted_dist=thr)
                expected = _brute_force_groups(recs, thr, thr, mode)
                actual = {
                    tuple(sorted(g["members"]))
                    for g in group_duplicates(recs, thr, thr, mode)
                }
                self.assertEqual(actual, expected, f"Mismatch at thr={thr}, mode={mode}")

    def test_numpy_fallback_matches_brute_force_above_11(self):
        for mode in ("or", "and"):
            recs = _make_records(seed=99, n=320, planted_dist=14)
            expected = _brute_force_groups(recs, 14, 14, mode)
            actual = {
                tuple(sorted(g["members"]))
                for g in group_duplicates(recs, 14, 14, mode)
            }
            self.assertEqual(actual, expected, f"NumPy fallback mismatch for mode={mode}")

    def test_mih_5k_hashes_performance(self):
        rng = random.Random(7)
        recs = [
            {
                "md5": f"m-{i}",
                "phash": rng.getrandbits(64),
                "dhash": rng.getrandbits(64),
                "blank": False,
            }
            for i in range(5000)
        ]
        # Plant one exact-distance-10 pair across 5,000 items
        mask = sum(1 << b for b in range(10))
        recs[4999]["phash"] = recs[0]["phash"] ^ mask

        t0 = time.perf_counter()
        groups = group_duplicates(recs, 10, 10, "or")
        elapsed = time.perf_counter() - t0
        self.assertTrue(any(0 in g["members"] and 4999 in g["members"] for g in groups))
        self.assertLess(elapsed, 5.0, f"5k MIH took too long: {elapsed:.2f}s")

    def test_incremental_feature_cache_hits_on_rescan(self):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, True)
        root = tmp / "ds"
        (root / "train").mkdir(parents=True)
        for i in range(3):
            photo_like(root / "train" / f"img_{i}.jpg", seed=i + 1)
        cache_db = tmp / "cache.db"

        r1 = clean(root, splits=("train",), report_dir=None, cache_path=cache_db)
        self.assertEqual(r1["cache_hits"], 0)
        r2 = clean(root, splits=("train",), report_dir=None, cache_path=cache_db)
        self.assertEqual(r2["cache_hits"], 3)


if __name__ == "__main__":
    unittest.main()
