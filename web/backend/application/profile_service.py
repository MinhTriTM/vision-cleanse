"""Application layer: ports and use cases for Profile management.

Depends only on Domain models; communicates with storage via Protocol.
"""

from __future__ import annotations

from typing import Protocol

from web.backend.domain.profile import ProfileUpdate, UserProfileRecord


class ProfileNotFoundError(LookupError):
    """Raised when the requested user profile does not exist."""


class ProfileRepository(Protocol):
    """Abstract storage port for user profiles."""

    def get_profile(self, user_id: str) -> UserProfileRecord | None: ...

    def update_profile(self, user_id: str, update: ProfileUpdate) -> UserProfileRecord | None: ...


class ProfileService:
    """Application service orchestrating Profile read/update use cases."""

    def __init__(self, repo: ProfileRepository) -> None:
        self._repo = repo

    def get_profile(self, user_id: str) -> UserProfileRecord:
        normalized_id = user_id.strip()
        if not normalized_id:
            raise ProfileNotFoundError("user_id không hợp lệ.")
        profile = self._repo.get_profile(normalized_id)
        if profile is None:
            raise ProfileNotFoundError(f"Không tìm thấy hồ sơ cho user '{normalized_id}'.")
        return profile

    def update_profile(
        self,
        user_id: str,
        *,
        display_name: str,
        bio: str,
        location: str,
        email: str,
        avatar_url: str | None = None,
    ) -> UserProfileRecord:
        normalized_id = user_id.strip()
        if not normalized_id:
            raise ProfileNotFoundError("user_id không hợp lệ.")
        update = ProfileUpdate(
            display_name=display_name,
            bio=bio,
            location=location,
            email=email,
            avatar_url=avatar_url,
        )
        updated = self._repo.update_profile(normalized_id, update)
        if updated is None:
            raise ProfileNotFoundError(f"Không tìm thấy hồ sơ cho user '{normalized_id}'.")
        return updated
