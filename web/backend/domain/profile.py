"""Domain layer for VisionCleanse Profile management.

Zero dependencies on Application, Infrastructure (SQLite), or FastAPI.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_AVATAR_RE = re.compile(r"^/(?:api/)?avatars/[A-Za-z0-9._-]+$")


class ProfileValidationError(ValueError):
    """Raised when a profile update violates domain invariants."""


class ProfileConflictError(Exception):
    """Raised when a profile update conflicts with an existing unique field."""


@dataclass(frozen=True)
class ProfileUpdate:
    """Validated value object for updating editable profile fields."""

    display_name: str
    bio: str
    location: str
    email: str
    avatar_url: str | None = None

    def __post_init__(self) -> None:
        name = self.display_name.strip()
        if not name or len(name) > 80:
            raise ProfileValidationError("Tên hiển thị phải từ 1 đến 80 ký tự.")
        if len(self.bio.strip()) > 300:
            raise ProfileValidationError("Giới thiệu ngắn không được vượt quá 300 ký tự.")
        if len(self.location.strip()) > 120:
            raise ProfileValidationError("Địa điểm không được vượt quá 120 ký tự.")
        email = self.email.strip().lower()
        if email and (not _EMAIL_RE.match(email) or len(email) > 160):
            raise ProfileValidationError("Email không đúng định dạng.")
        avatar = self.avatar_url.strip() if isinstance(self.avatar_url, str) else None
        if avatar:
            if not _AVATAR_RE.match(avatar) or ".." in avatar or len(avatar) > 255:
                raise ProfileValidationError("Đường dẫn ảnh đại diện không hợp lệ.")
        object.__setattr__(self, "display_name", name)
        object.__setattr__(self, "bio", self.bio.strip())
        object.__setattr__(self, "location", self.location.strip())
        object.__setattr__(self, "email", email)
        object.__setattr__(self, "avatar_url", avatar or None)


@dataclass
class PinnedItem:
    id: str
    title: str
    description: str
    visibility: str
    forked_from: str | None
    tag_label: str
    dot_color: str


@dataclass
class SocialLink:
    platform: str
    label: str
    url: str
    id: str = ""


@dataclass
class AchievementItem:
    id: str
    title: str
    description: str
    icon_name: str
    badge_color: str
    level_count: int


@dataclass
class ActivitySummary:
    year: int
    scans_total: int
    dedup_total: int
    reviews_total: int
    posts_total: int


@dataclass
class UserProfileRecord:
    user_id: str
    username: str
    display_name: str
    email: str
    bio: str
    location: str
    followers_count: int
    following_count: int
    datasets_count: int
    posts_count: int
    avatar_url: str = ""
    pinned_items: list[PinnedItem] = field(default_factory=list)
    social_links: list[SocialLink] = field(default_factory=list)
    achievements: list[AchievementItem] = field(default_factory=list)
    skills: list[str] = field(default_factory=list)
    activity_summaries: list[ActivitySummary] = field(default_factory=list)
