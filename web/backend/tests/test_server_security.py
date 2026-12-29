"""Security and regression tests for FastAPI backend, auth, profile, and ID generator (Phase 2)."""

from __future__ import annotations

import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path

from fastapi import HTTPException
from fastapi.testclient import TestClient

from web.backend import server
from web.backend.domain.id_generator import is_valid_id, parse_id
from web.backend.domain.profile import ProfileConflictError, ProfileUpdate
from web.backend.infrastructure.sqlite_auth_repo import SqliteAuthRepository
from web.backend.infrastructure.sqlite_profile_repo import SqliteProfileRepository


class TestBackendSecurityAndDb(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.db_path = self.tmp / "test.db"
        self.orig_db = server.DB_PATH
        self.orig_auth = server._auth_repo
        self.orig_prof_repo = server._profile_repo
        self.orig_prof_svc = server._profile_service
        server.DB_PATH = self.db_path
        server._profile_repo = SqliteProfileRepository(self.db_path)
        server._auth_repo = SqliteAuthRepository(self.db_path)
        from web.backend.application.profile_service import ProfileService
        server._profile_service = ProfileService(server._profile_repo)
        self.addCleanup(self._restore_server)
        self.client = TestClient(server.app)

    def _restore_server(self):
        server.DB_PATH = self.orig_db
        server._auth_repo = self.orig_auth
        server._profile_repo = self.orig_prof_repo
        server._profile_service = self.orig_prof_svc
        with server._session_lock:
            server._user_roots.clear()
            server._user_state.clear()

    def test_search_hides_private_datasets_and_escapes_wildcards(self):
        _, u1 = server._auth_repo.register(
            username="alice", email="alice@example.com", password="Password123!", display_name="Alice"
        )
        with server._connect_db() as con:
            con.execute(
                """
                INSERT INTO datasets (id, title, description, author, owner_id, visibility)
                VALUES ('ds-priv', 'Secret Dataset', 'private', 'alice', ?, 'private'),
                       ('ds-pub',  'Public Traffic', 'public',  'alice', ?, 'public')
                """,
                (u1.id, u1.id),
            )
            con.commit()

        # Anonymous search must NOT see private dataset
        r_anon = self.client.get("/api/search", params={"q": "Secret"})
        self.assertEqual(r_anon.status_code, 200)
        self.assertEqual(r_anon.json()["datasets"], [])

        # Wildcard '%' must not match everything
        r_wild = self.client.get("/api/search", params={"q": "%"})
        self.assertEqual(r_wild.status_code, 200)
        self.assertEqual(r_wild.json()["datasets"], [])

        # Public dataset IS visible
        r_pub = self.client.get("/api/search", params={"q": "Traffic"})
        self.assertEqual(len(r_pub.json()["datasets"]), 1)

    def test_protected_endpoints_require_auth(self):
        self.assertEqual(self.client.post("/api/report/load", json={"path": "x.json"}).status_code, 401)
        self.assertEqual(self.client.post("/api/quarantine/manifest", json={"manifest_path": "m.json"}).status_code, 401)
        self.assertEqual(self.client.get("/api/charts").status_code, 401)
        self.assertEqual(self.client.get("/api/image", params={"path": "a.jpg"}).status_code, 401)

    def test_community_does_not_leak_source_path(self):
        _, u1 = server._auth_repo.register(
            username="bob", email="bob@example.com", password="Password123!", display_name="Bob"
        )
        with server._connect_db() as con:
            con.execute(
                """
                INSERT INTO datasets (id, title, author, owner_id, visibility, source_path)
                VALUES ('ds-c1', 'Road Sign', 'bob', ?, 'public', 'C:\\secret\\local\\path')
                """,
                (u1.id,),
            )
            con.commit()
        r = self.client.get("/api/community/datasets")
        self.assertEqual(r.status_code, 200)
        item = r.json()["items"][0]
        self.assertNotIn("source_path", item)
        self.assertNotIn("path", item)

    def test_profile_email_conflict_and_no_silent_wipe(self):
        _, u1 = server._auth_repo.register(
            username="userone", email="one@example.com", password="Password123!", display_name="One"
        )
        _, u2 = server._auth_repo.register(
            username="usertwo", email="two@example.com", password="Password123!", display_name="Two"
        )
        # Empty email keeps existing email
        updated = server._profile_repo.update_profile(
            u1.id, ProfileUpdate(display_name="One Updated", bio="hi", location="HN", email="")
        )
        self.assertEqual(updated.email, "one@example.com")

        # Duplicate email raises ProfileConflictError (not unhandled IntegrityError)
        with self.assertRaises(ProfileConflictError):
            server._profile_repo.update_profile(
                u2.id, ProfileUpdate(display_name="Two", bio="", location="", email="one@example.com")
            )

        # Public GET profile hides email from unauthenticated viewers
        r = self.client.get(f"/api/profiles/{u1.id}")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["email"], "")

    def test_safe_extract_zip_blocks_drive_letter_and_symlink(self):
        bad_zip = self.tmp / "bad.zip"
        with zipfile.ZipFile(bad_zip, "w") as zf:
            zf.writestr("C:/Windows/evil.txt", "boom")
        with self.assertRaises(HTTPException) as ctx:
            server._safe_extract_zip(bad_zip, self.tmp / "out1")
        self.assertEqual(ctx.exception.status_code, 400)

        sym_zip = self.tmp / "sym.zip"
        with zipfile.ZipFile(sym_zip, "w") as zf:
            info = zipfile.ZipInfo("link.txt")
            info.external_attr = (0o120777 << 16)
            zf.writestr(info, "/etc/passwd")
        with self.assertRaises(HTTPException) as ctx:
            server._safe_extract_zip(sym_zip, self.tmp / "out2")
        self.assertEqual(ctx.exception.status_code, 400)

    def test_id_generator_date_validation_and_aud_se(self):
        self.assertIsNone(parse_id("DS-YL-20260230-A7F3K2"))
        self.assertIsNone(parse_id("DS-YL-20269999-A7F3K2"))
        self.assertTrue(is_valid_id("AUD-SE-20261229-3Q9V5X", expected_prefix="AUD"))

    def test_per_user_state_isolation(self):
        dir_a = self.tmp / "alice_ds"
        dir_a.mkdir()
        server._register_root(dir_a, "alice-id")
        with self.assertRaises(HTTPException) as ctx:
            server._assert_path_in_scope(dir_a, user_id="bob-id")
        self.assertEqual(ctx.exception.status_code, 403)
        self.assertEqual(server._assert_path_in_scope(dir_a, user_id="alice-id"), dir_a.resolve())


if __name__ == "__main__":
    unittest.main()
