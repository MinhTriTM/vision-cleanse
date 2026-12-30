"""Lightweight SQLite incremental feature cache for VisionCleanse (0.4.0).

Caches extracted hashes and image metadata keyed by
``(resolved_path, hash_algo, size_bytes, mtime_ns)`` so repeated scans
skip image decoding entirely on unchanged files. Always closes SQLite
connections via ``contextlib.closing`` (safe on Windows).
"""

from __future__ import annotations

import contextlib
import sqlite3
from pathlib import Path


class FeatureCache:
    """Thread-safe-friendly batch SQLite feature cache."""

    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with contextlib.closing(self._connect()) as con:
            con.execute(
                """
                CREATE TABLE IF NOT EXISTS image_features (
                    path       TEXT NOT NULL,
                    hash_algo  TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL,
                    mtime_ns   INTEGER NOT NULL,
                    md5        TEXT NOT NULL,
                    phash      TEXT NOT NULL,
                    dhash      TEXT NOT NULL,
                    width      INTEGER NOT NULL,
                    height     INTEGER NOT NULL,
                    blank      INTEGER NOT NULL,
                    PRIMARY KEY (path, hash_algo)
                )
                """
            )
            con.commit()

    def _connect(self) -> sqlite3.Connection:
        con = sqlite3.connect(str(self.path), timeout=10.0)
        con.execute("PRAGMA journal_mode = WAL;")
        return con

    def load_all(self, hash_algo: str) -> dict[str, tuple[int, int, dict]]:
        """Load cached entries for ``hash_algo`` into a dict keyed by resolved path."""
        out: dict[str, tuple[int, int, dict]] = {}
        with contextlib.closing(self._connect()) as con:
            rows = con.execute(
                """
                SELECT path, size_bytes, mtime_ns, md5, phash, dhash, width, height, blank
                FROM image_features
                WHERE hash_algo = ?
                """,
                (hash_algo,),
            ).fetchall()
        for p, size, mtime_ns, md5, ph_hex, dh_hex, w, h, blank in rows:
            out[p] = (
                int(size),
                int(mtime_ns),
                {
                    "md5": md5,
                    "phash": int(ph_hex, 16),
                    "dhash": int(dh_hex, 16),
                    "width": int(w),
                    "height": int(h),
                    "size": int(size),
                    "blank": bool(blank),
                },
            )
        return out

    def put_many(self, hash_algo: str, entries: list[tuple[str, int, int, dict]]) -> None:
        """Batch-upsert newly computed feature dicts."""
        if not entries:
            return
        rows = [
            (
                p,
                hash_algo,
                size,
                mtime_ns,
                feats["md5"],
                f"{int(feats['phash']) & 0xFFFFFFFFFFFFFFFF:016x}",
                f"{int(feats['dhash']) & 0xFFFFFFFFFFFFFFFF:016x}",
                int(feats["width"]),
                int(feats["height"]),
                1 if feats.get("blank") else 0,
            )
            for p, size, mtime_ns, feats in entries
        ]
        with contextlib.closing(self._connect()) as con:
            con.executemany(
                """
                INSERT INTO image_features (
                    path, hash_algo, size_bytes, mtime_ns,
                    md5, phash, dhash, width, height, blank
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(path, hash_algo) DO UPDATE SET
                    size_bytes = excluded.size_bytes,
                    mtime_ns   = excluded.mtime_ns,
                    md5        = excluded.md5,
                    phash      = excluded.phash,
                    dhash      = excluded.dhash,
                    width      = excluded.width,
                    height     = excluded.height,
                    blank      = excluded.blank
                """,
                rows,
            )
            con.commit()
