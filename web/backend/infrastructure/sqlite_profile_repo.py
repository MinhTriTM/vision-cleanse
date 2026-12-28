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
        con.execute("PRAGMA foreign_keys = ON;")
        return con

    def _init_schema(self) -> None:
        with self._lock:
            with contextlib.closing(self._connect()) as con:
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
                    SELECT platform, label, url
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
                SocialLink(platform=r["platform"], label=r["label"], url=r["url"])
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
                    "SELECT id FROM users WHERE id = ? AND status = 'active'",
                    (user_id,),
                ).fetchone()
                if existing is None:
                    return None

                con.execute(
                    """
                    UPDATE users
                    SET display_name = ?, bio = ?, email = ?, updated_at = datetime('now')
                    WHERE id = ?
                    """,
                    (update.display_name, update.bio, update.email or None, user_id),
                )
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
