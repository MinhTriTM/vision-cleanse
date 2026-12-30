"""Unit & integration tests for ProfileService and SqliteProfileRepository.

Follows AAA (Arrange-Act-Assert) and MethodName_StateUnderTest_ExpectedBehavior naming.
"""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from web.backend.application.profile_service import ProfileNotFoundError, ProfileService
from web.backend.domain.profile import ProfileValidationError
from web.backend.infrastructure.sqlite_auth_repo import SqliteAuthRepository
from web.backend.infrastructure.sqlite_profile_repo import SqliteProfileRepository


class ProfileServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self._db_path = Path(self._tmp.name) / "test_vc.db"
        self._repo = SqliteProfileRepository(self._db_path)
        self._service = ProfileService(self._repo)
        self._auth = SqliteAuthRepository(self._db_path)
        _token, user = self._auth.register(
            username="tester",
            email="tester@example.com",
            password="StrongPassword123",
            display_name="Tester",
        )
        self._user_id = user.id

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_GetProfile_ExistingRegisteredUser_ReturnsCleanEmptyProfile(self) -> None:
        # Act
        profile = self._service.get_profile(self._user_id)

        # Assert
        self.assertEqual(profile.user_id, self._user_id)
        self.assertEqual(profile.pinned_items, [])
        self.assertEqual(profile.achievements, [])
        self.assertEqual(profile.activity_summaries, [])

    def test_GetProfile_UnknownUser_RaisesNotFound(self) -> None:
        # Act & Assert
        with self.assertRaises(ProfileNotFoundError):
            self._service.get_profile("does-not-exist")

    def test_UpdateProfile_ValidPayload_PersistsAcrossRepositoryInstances(self) -> None:
        # Arrange
        new_name = "Le Tuan Kiet"
        new_bio = "Computer Vision & Dataset Curation"
        new_loc = "Cao Lanh, Dong Thap"
        new_email = "kiet@visioncleanse.local"

        # Act
        updated = self._service.update_profile(
            self._user_id,
            display_name=new_name,
            bio=new_bio,
            location=new_loc,
            email=new_email,
        )

        # Assert (reload from a brand-new repository instance to prove DB persistence)
        reloaded = ProfileService(SqliteProfileRepository(self._db_path)).get_profile(self._user_id)
        self.assertEqual(updated.display_name, new_name)
        self.assertEqual(reloaded.display_name, new_name)
        self.assertEqual(reloaded.bio, new_bio)
        self.assertEqual(reloaded.location, new_loc)
        self.assertEqual(reloaded.email, new_email)

    def test_UpdateProfile_InvalidEmail_RaisesValidationError(self) -> None:
        # Act & Assert
        with self.assertRaises(ProfileValidationError):
            self._service.update_profile(
                self._user_id,
                display_name="Valid Name",
                bio="",
                location="",
                email="not-an-email",
            )


if __name__ == "__main__":
    unittest.main()
