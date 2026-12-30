"""SQLite repository implementing ProfileRepository using parameterized queries."""

from __future__ import annotations

import contextlib
import sqlite3
import threading
from pathlib import Path

from web.backend.domain.profile import (
    AchievementItem,
    ActivitySummary,
    PinnedItem,
    ProfileConflictError,
    ProfileUpdate,
    SocialLink,
    UserProfileRecord,
)

SCHEMA_ORDER = (
    "schema_users.sql",
    "schema_datasets.sql",
    "schema_rbac.sql",
    "schema_posts.sql",
    "schema_profile.sql",
)


class SqliteProfileRepository:
    """Thread-safe SQLite adapter backed by the 5 schema_*.sql files."""

    def __init__(self, db_path: str | Path, schema_dir: str | Path | None = None) -> None:
        self._db_path = Path(db_path)
        self._schema_dir = Path(schema_dir) if schema_dir else Path(__file__).resolve().parent.parent
        self._lock = threading.Lock()
        self._db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        con = sqlite3.connect(str(self._db_path), timeout=10.0)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA journal_mode = WAL;")
        con.execute("PRAGMA foreign_keys = ON;")
        return con

    def _migrate_existing_columns(self, con: sqlite3.Connection) -> None:
        """Idempotently add newly introduced columns to pre-existing SQLite tables."""
        migrations: dict[str, list[tuple[str, str]]] = {
            "user_settings": [
                ("default_splits", "TEXT NOT NULL DEFAULT 'train,val,test'"),
                ("default_hash_algo", "TEXT NOT NULL DEFAULT 'md5'"),
                ("default_min_size", "INTEGER NOT NULL DEFAULT 32"),
                ("default_yolo", "INTEGER NOT NULL DEFAULT 0"),
                ("default_charts", "INTEGER NOT NULL DEFAULT 0"),
            ],
            "datasets": [
                ("owner_id", "TEXT"),
                ("source_type", "TEXT NOT NULL DEFAULT 'device_zip'"),
                ("visibility", "TEXT NOT NULL DEFAULT 'private'"),
                ("views_count", "INTEGER NOT NULL DEFAULT 0"),
                ("usage_count", "INTEGER NOT NULL DEFAULT 0"),
            ],
            "scan_history": [
                ("dataset_id", "TEXT"),
                ("quarantine_dir", "TEXT"),
                ("manifest_path", "TEXT"),
                ("html_report_path", "TEXT"),
                ("splits", "TEXT NOT NULL DEFAULT 'train,val,test'"),
                ("phash_threshold", "INTEGER NOT NULL DEFAULT 10"),
                ("dhash_threshold", "INTEGER NOT NULL DEFAULT 10"),
                ("hash_algo", "TEXT NOT NULL DEFAULT 'md5'"),
                ("near_mode", "TEXT NOT NULL DEFAULT 'or'"),
                ("min_size", "INTEGER NOT NULL DEFAULT 32"),
                ("yolo_enabled", "INTEGER NOT NULL DEFAULT 0"),
                ("charts_enabled", "INTEGER NOT NULL DEFAULT 0"),
                ("lang", "TEXT NOT NULL DEFAULT 'vi'"),
                ("is_clean", "INTEGER NOT NULL DEFAULT 1"),
                ("images_unreadable_count", "INTEGER NOT NULL DEFAULT 0"),
                ("groups_exact", "INTEGER NOT NULL DEFAULT 0"),
                ("groups_near", "INTEGER NOT NULL DEFAULT 0"),
                ("to_quarantine", "INTEGER NOT NULL DEFAULT 0"),
                ("health_errors", "INTEGER NOT NULL DEFAULT 0"),
                ("health_warnings", "INTEGER NOT NULL DEFAULT 0"),
            ],
        }
        existing_tables = {
            r[0]
            for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        for table, cols in migrations.items():
            if table not in existing_tables:
                continue
            current_cols = {r[1] for r in con.execute(f"PRAGMA table_info({table})").fetchall()}
            for col_name, col_def in cols:
                if col_name not in current_cols:
                    con.execute(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_def}")

    def _init_schema(self) -> None:
        with self._lock:
            with contextlib.closing(self._connect()) as con:
                self._migrate_existing_columns(con)
                for filename in SCHEMA_ORDER:
                    sql_path = self._schema_dir / filename
                    if sql_path.is_file():
                        con.executescript(sql_path.read_text(encoding="utf-8"))
                con.commit()

    def get_profile(self, user_id: str) -> UserProfileRecord | None:
        with self._lock:
            with contextlib.closing(self._connect()) as con:
                row = con.execute(
                    """
                    SELECT u.id, u.username, u.display_name, COALESCE(u.email, '') AS email,
                           COALESCE(u.avatar_url, '') AS avatar_url,
                           COALESCE(u.bio, '') AS bio,
                           COALESCE(p.location, '') AS location,
                           COALESCE(p.followers_count, 0) AS followers_count,
                           COALESCE(p.following_count, 0) AS following_count,
                           COALESCE(p.datasets_count, 0) AS datasets_count,
                           COALESCE(p.posts_count, 0) AS posts_count
                    FROM users u
                    LEFT JOIN user_profiles p ON p.user_id = u.id
                    WHERE u.id = ? AND u.status = 'active'
                    """,
                    (user_id,),
                ).fetchone()
                if row is None:
                    return None

                pinned_rows = con.execute(
                    """
                    SELECT id, title, description, visibility, forked_from, tag_label, dot_color
                    FROM user_pinned_items
                    WHERE user_id = ?
                    ORDER BY sort_order ASC, created_at ASC
                    """,
                    (user_id,),
                ).fetchall()

                social_rows = con.execute(
                    """
                    SELECT id, platform, label, url
                    FROM user_social_links
                    WHERE user_id = ?
                    ORDER BY sort_order ASC
                    """,
                    (user_id,),
                ).fetchall()

                ach_rows = con.execute(
                    """
                    SELECT a.id, a.title, a.description, a.icon_name, a.badge_color, ua.level_count
                    FROM user_achievements ua
                    JOIN achievements a ON a.id = ua.achievement_id
                    WHERE ua.user_id = ?
                    ORDER BY ua.unlocked_at ASC
                    """,
                    (user_id,),
                ).fetchall()

                skill_rows = con.execute(
                    "SELECT skill FROM user_skills WHERE user_id = ? ORDER BY skill ASC",
                    (user_id,),
                ).fetchall()

                summary_rows = con.execute(
                    """
                    SELECT year, scans_total, dedup_total, reviews_total, posts_total
                    FROM user_activity_summary
                    WHERE user_id = ?
                    ORDER BY year DESC
                    """,
                    (user_id,),
                ).fetchall()

        return UserProfileRecord(
            user_id=row["id"],
            username=row["username"],
            display_name=row["display_name"],
            email=row["email"],
            bio=row["bio"],
            location=row["location"],
            followers_count=int(row["followers_count"]),
            following_count=int(row["following_count"]),
            datasets_count=int(row["datasets_count"]),
            posts_count=int(row["posts_count"]),
            avatar_url=row["avatar_url"],
            pinned_items=[
                PinnedItem(
                    id=r["id"],
                    title=r["title"],
                    description=r["description"],
                    visibility=r["visibility"],
                    forked_from=r["forked_from"],
                    tag_label=r["tag_label"],
                    dot_color=r["dot_color"],
                )
                for r in pinned_rows
            ],
            social_links=[
                SocialLink(id=r["id"], platform=r["platform"], label=r["label"], url=r["url"])
                for r in social_rows
            ],
            achievements=[
                AchievementItem(
                    id=r["id"],
                    title=r["title"],
                    description=r["description"],
                    icon_name=r["icon_name"],
                    badge_color=r["badge_color"],
                    level_count=int(r["level_count"]),
                )
                for r in ach_rows
            ],
            skills=[r["skill"] for r in skill_rows],
            activity_summaries=[
                ActivitySummary(
                    year=int(r["year"]),
                    scans_total=int(r["scans_total"]),
                    dedup_total=int(r["dedup_total"]),
                    reviews_total=int(r["reviews_total"]),
                    posts_total=int(r["posts_total"]),
                )
                for r in summary_rows
            ],
        )

    def update_profile(self, user_id: str, update: ProfileUpdate) -> UserProfileRecord | None:
        with self._lock:
            with contextlib.closing(self._connect()) as con:
                existing = con.execute(
                    "SELECT id, COALESCE(email, '') AS email FROM users WHERE id = ? AND status = 'active'",
                    (user_id,),
                ).fetchone()
                if existing is None:
                    return None

                # Never silently wipe an existing email to NULL on empty string
                next_email = update.email if update.email else (existing["email"] or None)
                try:
                    if update.avatar_url is not None:
                        con.execute(
                            """
                            UPDATE users
                            SET display_name = ?, bio = ?, email = ?, avatar_url = ?, updated_at = datetime('now')
                            WHERE id = ?
                            """,
                            (update.display_name, update.bio, next_email, update.avatar_url, user_id),
                        )
                    else:
                        con.execute(
                            """
                            UPDATE users
                            SET display_name = ?, bio = ?, email = ?, updated_at = datetime('now')
                            WHERE id = ?
                            """,
                            (update.display_name, update.bio, next_email, user_id),
                        )
                except sqlite3.IntegrityError as exc:
                    raise ProfileConflictError("Email này đã được sử dụng bởi tài khoản khác.") from exc
                con.execute(
                    """
                    INSERT INTO user_profiles (user_id, full_name, location, updated_at)
                    VALUES (?, ?, ?, datetime('now'))
                    ON CONFLICT(user_id) DO UPDATE SET
                        full_name = excluded.full_name,
                        location = excluded.location,
                        updated_at = datetime('now')
                    """,
                    (user_id, update.display_name, update.location),
                )
                con.commit()
        return self.get_profile(user_id)
