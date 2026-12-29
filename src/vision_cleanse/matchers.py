"""Matchers for VisionCleanse MVP: exact and near-duplicate grouping.

Near-duplicate grouping is pairwise (O(n^2)) in the MVP. That is
fine for small-to-medium datasets and for the test suite; a vector
index (FAISS) replaces it in a later ring.

A pair is grouped when *either* perceptual hash is within
threshold. The two hashes are complementary, not redundant:
dHash reads horizontal gradient signs and proved extremely stable
under JPEG noise (distance 0 even at quality 30, including on
smooth images where pHash drifts to 16); pHash reads global
low-frequency structure and catches changes dHash is blind to
(dHash only compares left-right neighbours). Requiring both
(AND) would systematically miss heavily compressed smooth images,
so the MVP uses OR and relies on quarantine + reporting --
never silent deletion -- to absorb the looser rule. A geometric
verification ring (SIFT + RANSAC) tightens this later.

Since 0.2.2, :func:`group_duplicates` accepts ``near_mode``:
``"or"`` (default, as above) or ``"and"`` (both hashes must be
within threshold). ``"and"`` removes the borderline single-hash
collisions seen on similar-composition photo sets -- pairs that
touch the threshold on one hash while the other disagrees
strongly -- at the cost of the recall loss described above.
Pick per dataset; :func:`vision_cleanse.core.clean` records the
mode in ``report["near_mode"]``.
"""

from __future__ import annotations


def hamming(a: int, b: int) -> int:
    """Hamming distance between two integer hashes."""
    return (a ^ b).bit_count()  # Python 3.10+; falls back below on old versions


try:
    (0).bit_count()
except AttributeError:  # pragma: no cover - Python < 3.10 fallback
    def hamming(a: int, b: int) -> int:  # type: ignore[no-redef]
        return bin(a ^ b).count("1")  # noqa: FURB161 - fallback for Python < 3.10 without int.bit_count()


class UnionFind:
    """Minimal union-find used to merge exact and near-duplicate edges."""

    def __init__(self, n: int) -> None:
        self.parent = list(range(n))

    def find(self, x: int) -> int:
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a: int, b: int) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.parent[rb] = ra

    def groups(self) -> list[list[int]]:
        buckets: dict[int, list[int]] = {}
        for i in range(len(self.parent)):
            buckets.setdefault(self.find(i), []).append(i)
        return [g for g in buckets.values() if len(g) > 1]


from functools import lru_cache
from itertools import combinations


@lru_cache(maxsize=4)
def _xor_masks(radius: int) -> tuple[int, ...]:
    """All 16-bit XOR masks with Hamming weight <= ``radius``."""
    masks: list[int] = [0]
    for weight in range(1, radius + 1):
        for bits in combinations(range(16), weight):
            m = 0
            for b in bits:
                m |= 1 << b
            masks.append(m)
    return tuple(masks)


def _query_mih_64(
    hashes: list[int],
    threshold: int,
    on_candidate,
) -> None:
    """Exact Multi-Index Hashing over 4 disjoint 16-bit chunks (zero false negatives).

    By the Pigeonhole Principle, if two 64-bit hashes differ in at most
    ``T`` bits across 4 chunks, at least one chunk differs in at most
    ``T // 4`` bits. Valid for ``0 <= T <= 11`` (radius 0..2).
    """
    radius = threshold // 4
    masks = _xor_masks(radius)
    tables: tuple[dict[int, list[int]], ...] = ({}, {}, {}, {})
    shifts = (0, 16, 32, 48)

    for a, h in enumerate(hashes):
        seen: set[int] = set()
        for t_idx, shift in enumerate(shifts):
            block = (h >> shift) & 0xFFFF
            tbl = tables[t_idx]
            for mask in masks:
                bucket = tbl.get(block ^ mask)
                if bucket:
                    for b in bucket:
                        if b not in seen:
                            seen.add(b)
                            on_candidate(a, b)
        for t_idx, shift in enumerate(shifts):
            block = (h >> shift) & 0xFFFF
            tbl = tables[t_idx]
            bucket = tbl.get(block)
            if bucket is None:
                tbl[block] = [a]
            else:
                bucket.append(a)


def _popcount_u64_lut():
    import numpy as np

    return np.array([bin(i).count("1") for i in range(256)], dtype=np.uint8)


def _near_edges_numpy(
    reps: list[int],
    records: list[dict],
    phash_threshold: int,
    dhash_threshold: int,
    use_or: bool,
    uf: UnionFind,
) -> None:
    """Vectorized NumPy Hamming check fallback for large thresholds (T > 11)."""
    import numpy as np

    lut = _popcount_u64_lut()
    m = len(reps)
    ph_arr = np.array([records[i]["phash"] & 0xFFFFFFFFFFFFFFFF for i in reps], dtype=np.uint64)
    dh_arr = np.array([records[i]["dhash"] & 0xFFFFFFFFFFFFFFFF for i in reps], dtype=np.uint64)
    ph_bytes = ph_arr.view(np.uint8).reshape(m, 8)
    dh_bytes = dh_arr.view(np.uint8).reshape(m, 8)

    for a in range(m - 1):
        dp = lut[ph_bytes[a + 1 :] ^ ph_bytes[a]].sum(axis=1) <= phash_threshold
        if use_or:
            dd = lut[dh_bytes[a + 1 :] ^ dh_bytes[a]].sum(axis=1) <= dhash_threshold
            hits = np.flatnonzero(dp | dd)
        else:
            cand = np.flatnonzero(dp)
            if cand.size == 0:
                continue
            dd = lut[dh_bytes[a + 1 + cand] ^ dh_bytes[a]].sum(axis=1) <= dhash_threshold
            hits = cand[dd]
        ra = reps[a]
        for off in hits:
            uf.union(ra, reps[a + 1 + int(off)])


def group_duplicates(
    records: list[dict],
    phash_threshold: int = 10,
    dhash_threshold: int = 10,
    near_mode: str = "or",
) -> list[dict]:
    """Group records that are exact or near duplicates.

    Each record must carry ``md5``, ``phash`` and ``dhash`` keys
    (see :mod:`vision_cleanse.extractors`). Returns a list of
    ``{"members": [...], "method": "exact" | "near"}`` dicts, where
    ``members`` are the record indices. ``method`` is ``"exact"``
    only when every member shares one MD5; otherwise ``"near"``.

    Uses O(n) content-hash bucketing for exact matches, followed by
    exact 4x16-bit Multi-Index Hashing (zero false negatives) when
    applicable, with a vectorized NumPy fallback for ``T > 11``.
    Mathematically identical to exhaustive pairwise comparison.
    """
    if near_mode not in ("or", "and"):
        raise ValueError(f"unknown near_mode: {near_mode!r} (expected 'or' or 'and')")
    n = len(records)
    uf = UnionFind(n)

    # Pass 1: O(n) exact-duplicate bucketing by content hash.
    by_md5: dict[str, int] = {}
    reps: list[int] = []
    for i, rec in enumerate(records):
        digest = rec["md5"]
        first = by_md5.get(digest)
        if first is None:
            by_md5[digest] = i
            if not rec.get("blank"):
                reps.append(i)
        else:
            uf.union(first, i)

    # Pass 2: near-duplicate check only among non-blank unique hash reps.
    m = len(reps)
    if m < 2:
        out = []
        for members in uf.groups():
            md5s = {records[i]["md5"] for i in members}
            out.append({"members": members, "method": "exact" if len(md5s) == 1 else "near"})
        return out

    use_or = near_mode == "or"
    if m < 250:
        for a in range(m):
            i = reps[a]
            pi, di = records[i]["phash"], records[i]["dhash"]
            for b in range(a + 1, m):
                j = reps[b]
                dp = hamming(pi, records[j]["phash"]) <= phash_threshold
                if use_or:
                    if dp or hamming(di, records[j]["dhash"]) <= dhash_threshold:
                        uf.union(i, j)
                else:
                    if dp and hamming(di, records[j]["dhash"]) <= dhash_threshold:
                        uf.union(i, j)
    elif use_or and phash_threshold <= 11 and dhash_threshold <= 11:
        ph_list = [records[i]["phash"] & 0xFFFFFFFFFFFFFFFF for i in reps]
        dh_list = [records[i]["dhash"] & 0xFFFFFFFFFFFFFFFF for i in reps]

        def _check_p(a: int, b: int) -> None:
            ra, rb = reps[a], reps[b]
            if uf.find(ra) != uf.find(rb) and hamming(ph_list[a], ph_list[b]) <= phash_threshold:
                uf.union(ra, rb)

        def _check_d(a: int, b: int) -> None:
            ra, rb = reps[a], reps[b]
            if uf.find(ra) != uf.find(rb) and hamming(dh_list[a], dh_list[b]) <= dhash_threshold:
                uf.union(ra, rb)

        _query_mih_64(ph_list, phash_threshold, _check_p)
        _query_mih_64(dh_list, dhash_threshold, _check_d)
    elif not use_or and min(phash_threshold, dhash_threshold) <= 11:
        ph_list = [records[i]["phash"] & 0xFFFFFFFFFFFFFFFF for i in reps]
        dh_list = [records[i]["dhash"] & 0xFFFFFFFFFFFFFFFF for i in reps]
        if phash_threshold <= dhash_threshold:
            primary, thr = ph_list, phash_threshold
        else:
            primary, thr = dh_list, dhash_threshold

        def _check_and(a: int, b: int) -> None:
            ra, rb = reps[a], reps[b]
            if uf.find(ra) != uf.find(rb):
                if (
                    hamming(ph_list[a], ph_list[b]) <= phash_threshold
                    and hamming(dh_list[a], dh_list[b]) <= dhash_threshold
                ):
                    uf.union(ra, rb)

        _query_mih_64(primary, thr, _check_and)
    else:
        _near_edges_numpy(reps, records, phash_threshold, dhash_threshold, use_or, uf)

    out = []
    for members in uf.groups():
        md5s = {records[i]["md5"] for i in members}
        out.append({"members": members, "method": "exact" if len(md5s) == 1 else "near"})
    return out
