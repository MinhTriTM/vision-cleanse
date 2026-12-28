"""Unit tests for SqliteAuthRepository (register, login, anti-enumeration, logout)."""

from __future__ import annotations

import contextlib
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from web.backend.infrastructure.sqlite_auth_repo import (
    AuthConflictError,
    AuthError,
    AuthValidationError,
    SqliteAuthRepository,
)


class AuthRepositoryTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self._db_path = Path(self._tmp.name) / "auth_test.db"
        self._repo = SqliteAuthRepository(self._db_path)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_Register_ValidUser_CreatesSessionAndReturnsSafeUser(self) -> None:
        token, user = self._repo.register(
            username="kiet_cv",
            email="kiet@example.com",
            password="StrongPassword123",
            display_name="Le Tuan Kiet",
        )
        self.assertTrue(len(token) > 20)
        self.assertEqual(user.username, "kiet_cv")
        self.assertEqual(user.role, "user")
        resolved = self._repo.get_user_by_token(token)
        self.assertIsNotNone(resolved)
        self.assertEqual(resolved.id, user.id)

    def test_Register_DuplicateEmail_RaisesConflict(self) -> None:
        self._repo.register(
            username="user_one",
            email="dup@example.com",
            password="StrongPassword123",
            display_name="One",
        )
        with self.assertRaises(AuthConflictError):
            self._repo.register(
                username="user_two",
                email="dup@example.com",
                password="StrongPassword123",
                display_name="Two",
            )

    def test_Register_ShortPassword_RaisesValidationError(self) -> None:
        with self.assertRaises(AuthValidationError):
            self._repo.register(
                username="short_pw",
                email="s@example.com",
                password="123",
                display_name="Short",
            )

    def test_Login_WrongPasswordVsUnknownUser_ReturnsIdenticalGenericError(self) -> None:
        self._repo.register(
            username="real_user",
            email="real@example.com",
            password="CorrectPassword99",
            display_name="Real",
        )
        with self.assertRaises(AuthError) as wrong_pw:
            self._repo.login(identifier="real@example.com", password="WrongPassword!")
        with self.assertRaises(AuthError) as unknown_user:
            self._repo.login(identifier="nobody@example.com", password="WrongPassword!")
        self.assertEqual(str(wrong_pw.exception), str(unknown_user.exception))

    def test_Logout_ValidToken_RevokesSession(self) -> None:
        token, _user = self._repo.register(
            username="logout_user",
            email="out@example.com",
            password="StrongPassword123",
            display_name="Out",
        )
        self.assertIsNotNone(self._repo.get_user_by_token(token))
        self._repo.logout(token)
        self.assertIsNone(self._repo.get_user_by_token(token))


if __name__ == "__main__":
    unittest.main()
