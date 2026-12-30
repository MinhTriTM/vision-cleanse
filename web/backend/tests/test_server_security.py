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

    def test_upload_json_scan_persist_and_export_flow(self):
        import io
        import json
        from PIL import Image

        tok, _ = server._auth_repo.register(
            username="flowuser", email="flow@example.com", password="Password123!", display_name="Flow"
        )
        headers = {"Authorization": f"Bearer {tok}"}

        # 1. Create a tiny valid dataset zip with 2 identical images (train + test)
        buf = io.BytesIO()
        img_buf = io.BytesIO()
        Image.new("RGB", (64, 64), (120, 80, 40)).save(img_buf, format="PNG")
        img_bytes = img_buf.getvalue()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("ds/train/a.png", img_bytes)
            zf.writestr("ds/test/a_copy.png", img_bytes)
        r_up = self.client.post(
            "/api/upload-zip",
            headers=headers,
            files={"file": ("ds.zip", buf.getvalue(), "application/zip")},
        )
        self.assertEqual(r_up.status_code, 200)
        ds_root = r_up.json()["root"]

        # 2. Upload standalone COCO JSON
        coco_payload = json.dumps({
            "images": [{"id": 1, "file_name": "train/a.png"}, {"id": 2, "file_name": "test/a_copy.png"}],
            "annotations": [{"id": 10, "image_id": 1}, {"id": 11, "image_id": 2}],
        }).encode("utf-8")
        r_coco = self.client.post(
            "/api/upload-json",
            headers=headers,
            files={"file": ("ann.json", coco_payload, "application/json")},
        )
        self.assertEqual(r_coco.status_code, 200)
        coco_path = r_coco.json()["path"]

        # 3. Dry-run scan
        r_scan = self.client.post(
            "/api/scan",
            headers=headers,
            json={"root": ds_root, "splits": ["train", "test"], "coco_path": coco_path, "apply": False},
        )
        self.assertEqual(r_scan.status_code, 200)
        rep = r_scan.json()["report"]
        self.assertEqual(rep["duplicate_groups"], 1)
        self.assertTrue(rep.get("scan_id", "").startswith("SCN-DR-"))

        # 4. History persisted in SQLite
        r_hist = self.client.get("/api/scans/history", headers=headers)
        self.assertEqual(r_hist.status_code, 200)
        self.assertEqual(len(r_hist.json()["items"]), 1)

        # 5. Export report.json & dataset zip
        r_exp = self.client.get("/api/export/report/json", headers=headers)
        self.assertEqual(r_exp.status_code, 200)
        self.assertEqual(r_exp.json()["duplicate_groups"], 1)
        r_zip = self.client.get("/api/export/dataset-zip", headers=headers)
        self.assertEqual(r_zip.status_code, 200)
        with zipfile.ZipFile(io.BytesIO(r_zip.content)) as zf:
            names = zf.namelist()
            self.assertIn("train/a.png", names)
            self.assertFalse(any("vision_cleanse_report" in n for n in names))

    def test_presets_and_saved_datasets_persistence(self):
        tok, u1 = server._auth_repo.register(
            username="saveuser", email="save@example.com", password="Password123!", display_name="Save"
        )
        headers = {"Authorization": f"Bearer {tok}"}

        # Public presets seeded by schema
        r_pre = self.client.get("/api/presets")
        self.assertEqual(r_pre.status_code, 200)
        self.assertGreaterEqual(len(r_pre.json()["items"]), 1)

        with server._connect_db() as con:
            con.execute(
                """
                INSERT INTO datasets (id, title, author, owner_id, visibility, samples_count, format)
                VALUES ('ds-save-1', 'Leaf Disease', 'saveuser', ?, 'public', 120, 'YOLO')
                """,
                (u1.id,),
            )
            con.commit()

        self.assertEqual(self.client.post("/api/saved-datasets/ds-save-1", headers=headers).status_code, 201)
        listed = self.client.get("/api/saved-datasets", headers=headers)
        self.assertEqual(listed.status_code, 200)
        self.assertEqual([x["id"] for x in listed.json()["items"]], ["ds-save-1"])
        self.assertEqual(self.client.delete("/api/saved-datasets/ds-save-1", headers=headers).status_code, 200)
        self.assertEqual(self.client.get("/api/saved-datasets", headers=headers).json()["items"], [])

    def test_user_settings_and_keeper_overrides(self):
        import io
        from PIL import Image

        tok, _ = server._auth_repo.register(
            username="hitluser", email="hitl@example.com", password="Password123!", display_name="HITL"
        )
        headers = {"Authorization": f"Bearer {tok}"}

        # Settings roundtrip
        r_put = self.client.put(
            "/api/settings",
            headers=headers,
            json={"theme": "dark", "default_lang": "en", "default_dry_run": True},
        )
        self.assertEqual(r_put.status_code, 200)
        r_get = self.client.get("/api/settings", headers=headers)
        self.assertEqual(r_get.json(), {"theme": "dark", "default_lang": "en", "default_dry_run": True})

        # Upload 2-image zip and test HITL keeper override via API
        buf = io.BytesIO()
        img_buf = io.BytesIO()
        Image.new("RGB", (64, 64), (40, 120, 200)).save(img_buf, format="PNG")
        img_bytes = img_buf.getvalue()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("ds/train/a.png", img_bytes)
            zf.writestr("ds/test/b.png", img_bytes)
        r_up = self.client.post(
            "/api/upload-zip",
            headers=headers,
            files={"file": ("ds.zip", buf.getvalue(), "application/zip")},
        )
        ds_root = Path(r_up.json()["root"])
        train_img = str(ds_root / "train" / "a.png")
        r_scan = self.client.post(
            "/api/scan",
            headers=headers,
            json={
                "root": str(ds_root),
                "splits": ["train", "test"],
                "apply": True,
                "keeper_overrides": {"0": train_img},
            },
        )
        self.assertEqual(r_scan.status_code, 200)
        self.assertTrue((ds_root / "train" / "a.png").exists())
        self.assertFalse((ds_root / "test" / "b.png").exists())

    def test_gallery_thumb_etag_and_100k_pagination_speed(self):
        import io
        import time
        from PIL import Image

        tok, u1 = server._auth_repo.register(
            username="galuser", email="gal@example.com", password="Password123!", display_name="Gallery"
        )
        headers = {"Authorization": f"Bearer {tok}"}

        # Create a 2-image dataset, scan, verify /api/thumb + ETag 304 + /api/gallery + /api/groups
        buf = io.BytesIO()
        img_buf = io.BytesIO()
        Image.new("RGB", (640, 480), (220, 90, 30)).save(img_buf, format="JPEG")
        img_bytes = img_buf.getvalue()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("big/train/a.jpg", img_bytes)
            zf.writestr("big/val/b.jpg", img_bytes)
        r_up = self.client.post(
            "/api/upload-zip",
            headers=headers,
            files={"file": ("big.zip", buf.getvalue(), "application/zip")},
        )
        ds_root = Path(r_up.json()["root"])
        r_scan = self.client.post(
            "/api/scan",
            headers=headers,
            json={"root": str(ds_root), "splits": ["train", "val"], "apply": False},
        )
        self.assertEqual(r_scan.status_code, 200)
        scan_id = r_scan.json()["report"]["scan_id"]
        self.assertEqual(r_scan.json()["report"].get("gallery_indexed"), 2)

        r_gal = self.client.get("/api/gallery", headers=headers, params={"scan_id": scan_id})
        self.assertEqual(r_gal.status_code, 200)
        gal = r_gal.json()
        self.assertEqual(gal["counts"]["all"], 2)
        self.assertEqual(gal["counts"]["kept"], 1)
        self.assertEqual(gal["counts"]["removed"], 1)

        # Cached thumbnail + ETag 304
        first_path = gal["items"][0]["path"]
        r_th1 = self.client.get("/api/thumb", headers=headers, params={"path": first_path, "size": 256})
        self.assertEqual(r_th1.status_code, 200)
        self.assertEqual(r_th1.headers.get("content-type"), "image/jpeg")
        etag = r_th1.headers.get("etag")
        self.assertTrue(etag)
        r_th2 = self.client.get(
            "/api/thumb",
            headers={**headers, "If-None-Match": etag},
            params={"path": first_path, "size": 256},
        )
        self.assertEqual(r_th2.status_code, 304)

        # Paginated groups endpoint
        r_grp = self.client.get("/api/groups", headers=headers, params={"page": 1, "page_size": 10})
        self.assertEqual(r_grp.status_code, 200)
        self.assertEqual(r_grp.json()["total"], 1)

        # 100,000-row SQLite pagination scale benchmark (must finish cleanly and fast)
        big_scan_id = "SCN-DR-20261229-BENCH1"
        with server._connect_db() as con:
            con.execute(
                "INSERT INTO scan_history (id, user_id, dataset_name, root_path, images_found) VALUES (?, ?, 'bench100k', 'x', 100000)",
                (big_scan_id, u1.id),
            )
            batch = [
                (
                    big_scan_id,
                    f"/ds/train/img_{i:06d}.jpg",
                    f"img_{i:06d}.jpg",
                    "train" if i % 10 else "val",
                    "cat" if i % 2 else "dog",
                    "removed" if i % 5 == 0 else "kept",
                    1 if i % 200 == 0 else 0,
                    0,
                    0,
                    1280,
                    720,
                    150000,
                    i // 5 if i % 5 == 0 else None,
                    "/ds/val/keep.jpg" if i % 5 == 0 else None,
                    "duplicate_in_lower_priority_split" if i % 5 == 0 else "",
                )
                for i in range(100_000)
            ]
            con.executemany(
                """
                INSERT INTO scan_gallery_items (
                    scan_id, path, filename, split, label, status,
                    is_blank, is_tiny, has_issue, width, height, size_bytes,
                    group_id, kept_path, reason
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                batch,
            )
            con.commit()

        t0 = time.perf_counter()
        r_100k = self.client.get(
            "/api/gallery",
            headers=headers,
            params={"scan_id": big_scan_id, "category": "removed", "page": 100, "page_size": 60},
        )
        elapsed_ms = (time.perf_counter() - t0) * 1000
        self.assertEqual(r_100k.status_code, 200)
        body = r_100k.json()
        self.assertEqual(body["counts"]["all"], 100_000)
        self.assertEqual(body["counts"]["removed"], 20_000)
        self.assertEqual(body["counts"]["kept"], 80_000)
        self.assertEqual(len(body["items"]), 60)
        self.assertLess(elapsed_ms, 2000.0, f"100k gallery query too slow: {elapsed_ms:.1f} ms")

    def test_notifications_created_on_scan_and_mark_read(self):
        import io
        from PIL import Image

        tok, _ = server._auth_repo.register(
            username="ntfuser", email="ntf@example.com", password="Password123!", display_name="Notif"
        )
        headers = {"Authorization": f"Bearer {tok}"}

        buf = io.BytesIO()
        img_buf = io.BytesIO()
        Image.new("RGB", (64, 64), (10, 140, 90)).save(img_buf, format="PNG")
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("ntf_ds/train/a.png", img_buf.getvalue())
        r_up = self.client.post(
            "/api/upload-zip",
            headers=headers,
            files={"file": ("ntf.zip", buf.getvalue(), "application/zip")},
        )
        self.client.post(
            "/api/scan",
            headers=headers,
            json={"root": r_up.json()["root"], "splits": ["train"], "apply": False},
        )
        r_list = self.client.get("/api/notifications", headers=headers)
        self.assertEqual(r_list.status_code, 200)
        data = r_list.json()
        self.assertEqual(data["unread_count"], 1)
        nid = data["items"][0]["id"]
        self.assertEqual(self.client.patch(f"/api/notifications/{nid}/read", headers=headers).status_code, 200)
        self.assertEqual(self.client.get("/api/notifications", headers=headers).json()["unread_count"], 0)

    def test_load_legacy_report_indexes_gallery_and_reuses_scan_id(self):
        import json

        tok1, u1 = server._auth_repo.register(
            username="leguser1", email="leg1@example.com", password="Password123!", display_name="Legacy 1"
        )
        tok2, _ = server._auth_repo.register(
            username="leguser2", email="leg2@example.com", password="Password123!", display_name="Legacy 2"
        )
        h1 = {"Authorization": f"Bearer {tok1}"}
        h2 = {"Authorization": f"Bearer {tok2}"}

        ds_dir = self.tmp / "legacy_ds"
        train_dir = ds_dir / "train"
        train_dir.mkdir(parents=True, exist_ok=True)
        k1 = train_dir / "keep_dup.jpg"
        r1 = train_dir / "rem_dup.jpg"
        c1 = train_dir / "conf_a.jpg"
        b1 = train_dir / "blank.jpg"
        u_extra = train_dir / "clean_extra.jpg"
        bad = train_dir / "corrupt.jpg"
        for p in (k1, r1, c1, b1, u_extra, bad):
            p.write_bytes(b"fake")

        legacy_report = {
            "root": str(ds_dir),
            "lang": "vi",
            "clean": False,
            "splits_scanned": ["train"],
            "images_found": 6,
            "images_unreadable": [str(bad)],
            "duplicate_groups": 2,
            "groups_exact": 2,
            "groups_near": 0,
            "to_quarantine": 1,
            "label_conflicts": 1,
            "dry_run": True,
            "groups": [
                {
                    "group_id": 1,
                    "method": "exact",
                    "kept": [str(k1)],
                    "removed": [str(r1)],
                    "conflict": False,
                },
                {
                    "group_id": 2,
                    "method": "exact",
                    "kept": [str(c1)],
                    "removed": [],
                    "conflict": True,
                },
            ],
            "removals": [
                {"path": str(r1), "kept_path": str(k1), "reason": "exact_duplicate"}
            ],
            "kept_sample": [str(b1)],
            "health": {
                "clean": False,
                "counts": {"total": 1, "errors": 0, "warnings": 1},
                "findings": [
                    {"severity": "warning", "check": "blank", "path": str(b1), "detail": "flat"}
                ],
            },
        }
        report_file = ds_dir / "report.json"
        report_file.write_text(json.dumps(legacy_report), encoding="utf-8")
        server._register_root(ds_dir, u1.id)

        r_load1 = self.client.post("/api/report/load", headers=h1, json={"path": str(report_file)})
        self.assertEqual(r_load1.status_code, 200)
        sid1 = r_load1.json()["report"]["scan_id"]
        self.assertTrue(sid1)

        r_gal = self.client.get(f"/api/gallery?scan_id={sid1}&category=all", headers=h1)
        self.assertEqual(r_gal.status_code, 200)
        counts = r_gal.json()["counts"]
        self.assertEqual(counts["all"], 6)
        self.assertEqual(counts["kept"], 3)  # keep_dup, blank, clean_extra
        self.assertEqual(counts["removed"], 1)
        self.assertEqual(counts["conflict"], 1)
        self.assertEqual(counts["blank"], 1)
        self.assertEqual(counts["corrupt"], 1)

        # Reloading the same report.json reuses scan_id without duplicating gallery rows.
        r_load2 = self.client.post("/api/report/load", headers=h1, json={"path": str(report_file)})
        self.assertEqual(r_load2.status_code, 200)
        self.assertEqual(r_load2.json()["report"]["scan_id"], sid1)
        self.assertEqual(
            self.client.get(f"/api/gallery?scan_id={sid1}&category=all", headers=h1).json()["counts"]["all"],
            6,
        )

        # Another user cannot read user1's indexed gallery.
        self.assertEqual(self.client.get(f"/api/gallery?scan_id={sid1}", headers=h2).status_code, 403)

    def test_scan_job_queue_and_sse_events(self):
        import io
        import json
        from PIL import Image

        tok1, _ = server._auth_repo.register(
            username="jobuser1", email="job1@example.com", password="Password123!", display_name="Job 1"
        )
        tok2, _ = server._auth_repo.register(
            username="jobuser2", email="job2@example.com", password="Password123!", display_name="Job 2"
        )
        h1 = {"Authorization": f"Bearer {tok1}"}
        h2 = {"Authorization": f"Bearer {tok2}"}

        buf = io.BytesIO()
        img_buf = io.BytesIO()
        Image.new("RGB", (64, 64), (20, 90, 200)).save(img_buf, format="PNG")
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("job_ds/train/a.png", img_buf.getvalue())
            zf.writestr("job_ds/train/b.png", img_buf.getvalue())
        r_up = self.client.post(
            "/api/upload-zip",
            headers=h1,
            files={"file": ("job.zip", buf.getvalue(), "application/zip")},
        )
        root_dir = r_up.json()["root"]

        r_start = self.client.post(
            "/api/scan/jobs",
            headers=h1,
            json={"root": root_dir, "splits": ["train"], "apply": False},
        )
        self.assertEqual(r_start.status_code, 202)
        job_id = r_start.json()["job_id"]

        # Another user is forbidden from inspecting or subscribing to job1's SSE stream.
        self.assertEqual(self.client.get(f"/api/scan/jobs/{job_id}", headers=h2).status_code, 403)
        self.assertEqual(self.client.get(f"/api/scan/jobs/{job_id}/events", headers=h2).status_code, 403)

        events = []
        with self.client.stream("GET", f"/api/scan/jobs/{job_id}/events", headers=h1) as resp:
            self.assertEqual(resp.status_code, 200)
            self.assertIn("text/event-stream", resp.headers.get("content-type", ""))
            for line in resp.iter_lines():
                if line.startswith("data: "):
                    events.append(json.loads(line[6:]))

        self.assertTrue(events, "Expected SSE progress events")
        final = events[-1]
        self.assertEqual(final["status"], "done")
        self.assertEqual(final["progress"], 100)
        self.assertEqual(final["result"]["report"]["images_found"], 2)
        self.assertEqual(final["result"]["report"]["duplicate_groups"], 1)

    def test_community_posts_comments_likes_saves_stars_and_events(self):
        tok1, u1 = server._auth_repo.register(
            username="comauthor", email="com1@example.com", password="Password123!", display_name="Author"
        )
        tok2, u2 = server._auth_repo.register(
            username="comreader", email="com2@example.com", password="Password123!", display_name="Reader"
        )
        h1 = {"Authorization": f"Bearer {tok1}"}
        h2 = {"Authorization": f"Bearer {tok2}"}

        with server._connect_db() as con:
            con.execute(
                """
                INSERT INTO datasets (id, title, description, author, owner_id, visibility)
                VALUES ('ds-com-pub', 'Traffic Public', 'desc', 'comauthor', ?, 'public'),
                       ('ds-com-priv', 'Secret DS', 'priv', 'comauthor', ?, 'private')
                """,
                (u1.id, u1.id),
            )
            con.commit()

        # Dataset stars (idempotent) + events (guest view allowed on public, blocked on private)
        r_star = self.client.post("/api/datasets/ds-com-pub/star", headers=h2)
        self.assertEqual(r_star.status_code, 200)
        self.assertEqual(r_star.json()["stars_count"], 1)
        self.assertEqual(self.client.post("/api/datasets/ds-com-pub/star", headers=h2).json()["stars_count"], 1)
        feed_u2 = self.client.get("/api/community/datasets", headers=h2).json()["items"]
        self.assertTrue(next(x for x in feed_u2 if x["id"] == "ds-com-pub")["starred"])

        self.assertEqual(
            self.client.post("/api/datasets/ds-com-pub/events", json={"event_type": "view", "source": "community"}).status_code,
            201,
        )
        ev_dl = self.client.post(
            "/api/datasets/ds-com-pub/events",
            headers=h2,
            json={"event_type": "download", "source": "community"},
        )
        self.assertEqual(ev_dl.status_code, 201)
        self.assertEqual(ev_dl.json()["counts"]["views"], 1)
        self.assertEqual(ev_dl.json()["counts"]["downloads"], 1)
        self.assertEqual(
            self.client.post("/api/datasets/ds-com-priv/events", headers=h2, json={"event_type": "view"}).status_code,
            404,
        )
        self.assertEqual(self.client.delete("/api/datasets/ds-com-pub/star", headers=h2).json()["stars_count"], 0)

        # User2 cannot attach user1's private dataset to a post.
        self.assertEqual(
            self.client.post(
                "/api/posts",
                headers=h2,
                json={"title": "Bad link", "content": "Nope", "category": "discussion", "dataset_id": "ds-com-priv"},
            ).status_code,
            404,
        )

        # Create post with tags & public dataset
        r_post = self.client.post(
            "/api/posts",
            headers=h1,
            json={
                "title": "Kinh nghiệm dọn dataset YOLO",
                "content": "Luôn chạy dry-run trước khi áp dụng.",
                "category": "guide",
                "dataset_id": "ds-com-pub",
                "tags": ["YOLO", "#dedup", "yolo"],
            },
        )
        self.assertEqual(r_post.status_code, 201)
        pid = r_post.json()["id"]
        self.assertEqual(sorted(r_post.json()["tags"]), ["YOLO", "dedup"])

        # Like & save (idempotent) + saved_only filter
        self.assertEqual(self.client.post(f"/api/posts/{pid}/like", headers=h2).json()["likes_count"], 1)
        self.assertEqual(self.client.post(f"/api/posts/{pid}/like", headers=h2).json()["likes_count"], 1)
        self.assertEqual(self.client.post(f"/api/posts/{pid}/save", headers=h2).json()["saves_count"], 1)
        saved_list = self.client.get("/api/posts?saved_only=true", headers=h2).json()["items"]
        self.assertEqual([x["id"] for x in saved_list], [pid])
        self.assertEqual([x["id"] for x in self.client.get("/api/saved-posts", headers=h2).json()["items"]], [pid])

        # Comment + reply + notification for author + RBAC delete check
        r_c1 = self.client.post(f"/api/posts/{pid}/comments", headers=h2, json={"content": "Cảm ơn bạn!"})
        self.assertEqual(r_c1.status_code, 201)
        cid1 = r_c1.json()["comment"]["id"]
        self.assertEqual(r_c1.json()["comments_count"], 1)
        self.assertGreaterEqual(self.client.get("/api/notifications", headers=h1).json()["unread_count"], 1)

        r_c2 = self.client.post(
            f"/api/posts/{pid}/comments",
            headers=h1,
            json={"content": "Không có chi!", "parent_id": cid1},
        )
        self.assertEqual(r_c2.status_code, 201)
        self.assertEqual(r_c2.json()["comments_count"], 2)

        # Reader cannot edit or delete author's post (403)
        self.assertEqual(self.client.patch(f"/api/posts/{pid}", headers=h2, json={"title": "Hacked"}).status_code, 403)
        self.assertEqual(self.client.delete(f"/api/posts/{pid}", headers=h2).status_code, 403)

        # Author deletes reader's comment (allowed), updates post, then deletes post (soft delete)
        self.assertEqual(self.client.delete(f"/api/posts/{pid}/comments/{cid1}", headers=h1).json()["comments_count"], 1)
        self.assertEqual(self.client.patch(f"/api/posts/{pid}", headers=h1, json={"title": "Tiêu đề mới"}).json()["title"], "Tiêu đề mới")
        self.assertEqual(self.client.delete(f"/api/posts/{pid}", headers=h1).status_code, 200)
        self.assertEqual(self.client.get(f"/api/posts/{pid}", headers=h2).status_code, 404)

    def test_datasets_crud_follows_pinned_social_links_and_skills(self):
        tok1, u1 = server._auth_repo.register(
            username="crudu1", email="crud1@example.com", password="Password123!", display_name="User One"
        )
        tok2, u2 = server._auth_repo.register(
            username="crudu2", email="crud2@example.com", password="Password123!", display_name="User Two"
        )
        h1 = {"Authorization": f"Bearer {tok1}"}
        h2 = {"Authorization": f"Bearer {tok2}"}

        # Dataset CRUD (owner only, updates user_profiles.datasets_count)
        r_ds = self.client.post(
            "/api/datasets",
            headers=h1,
            json={
                "title": "Helmet Safety VN",
                "description": "Ảnh giao thông đô thị",
                "format": "YOLO",
                "visibility": "public",
                "samples_count": 500,
                "tags": ["helmet", "#YOLO", "helmet"],
            },
        )
        self.assertEqual(r_ds.status_code, 201)
        ds_id = r_ds.json()["id"]
        self.assertEqual(sorted(r_ds.json()["tags"]), ["YOLO", "helmet"])
        self.assertEqual(self.client.get(f"/api/profiles/{u1.id}").json()["datasets_count"], 1)

        # Cross-user update/delete blocked (403)
        self.assertEqual(self.client.put(f"/api/datasets/{ds_id}", headers=h2, json={"title": "Bad"}).status_code, 403)
        self.assertEqual(self.client.delete(f"/api/datasets/{ds_id}", headers=h2).status_code, 403)

        r_upd = self.client.put(
            f"/api/datasets/{ds_id}",
            headers=h1,
            json={"title": "Helmet Safety v2", "tags": ["safety"]},
        )
        self.assertEqual(r_upd.status_code, 200)
        self.assertEqual(r_upd.json()["title"], "Helmet Safety v2")
        self.assertEqual(r_upd.json()["tags"], ["safety"])

        # Follow / unfollow (self-follow 400, idempotent counters, notification)
        self.assertEqual(self.client.post(f"/api/profiles/{u1.id}/follow", headers=h1).status_code, 400)
        self.assertEqual(self.client.post(f"/api/profiles/{u1.id}/follow", headers=h2).json()["followers_count"], 1)
        self.assertEqual(self.client.post(f"/api/profiles/{u1.id}/follow", headers=h2).json()["followers_count"], 1)
        p1 = self.client.get(f"/api/profiles/{u1.id}", headers=h2).json()
        self.assertTrue(p1["is_following"])
        self.assertEqual(p1["followers_count"], 1)
        self.assertEqual(self.client.get(f"/api/profiles/{u2.id}").json()["following_count"], 1)
        self.assertEqual([x["id"] for x in self.client.get(f"/api/profiles/{u1.id}/followers").json()["items"]], [u2.id])
        self.assertEqual([x["id"] for x in self.client.get(f"/api/profiles/{u2.id}/following").json()["items"]], [u1.id])
        self.assertEqual(self.client.delete(f"/api/profiles/{u1.id}/follow", headers=h2).json()["followers_count"], 0)

        # Pinned items CRUD + cross-user RBAC
        self.assertEqual(
            self.client.post(f"/api/profiles/{u1.id}/pinned", headers=h2, json={"title": "Hack"}).status_code,
            403,
        )
        r_pin = self.client.post(
            f"/api/profiles/{u1.id}/pinned",
            headers=h1,
            json={"title": "vision-cleanse", "description": "Core tool", "tag_label": "Python", "dataset_id": ds_id},
        )
        self.assertEqual(r_pin.status_code, 201)
        pin_id = r_pin.json()["id"]
        self.assertEqual(
            self.client.put(f"/api/profiles/{u1.id}/pinned/{pin_id}", headers=h1, json={"title": "vc-updated"}).json()["title"],
            "vc-updated",
        )
        self.assertEqual(self.client.delete(f"/api/profiles/{u1.id}/pinned/{pin_id}", headers=h1).status_code, 200)

        # Social links CRUD + XSS javascript: URL rejected (400)
        self.assertEqual(
            self.client.post(
                f"/api/profiles/{u1.id}/social-links",
                headers=h1,
                json={"platform": "website", "label": "Bad", "url": "javascript:alert(1)"},
            ).status_code,
            400,
        )
        r_lnk = self.client.post(
            f"/api/profiles/{u1.id}/social-links",
            headers=h1,
            json={"platform": "github", "label": "GitHub", "url": "https://github.com/example"},
        )
        self.assertEqual(r_lnk.status_code, 201)
        lnk_id = r_lnk.json()["id"]
        self.assertEqual(self.client.delete(f"/api/profiles/{u1.id}/social-links/{lnk_id}", headers=h2).status_code, 403)
        self.assertEqual(self.client.delete(f"/api/profiles/{u1.id}/social-links/{lnk_id}", headers=h1).status_code, 200)

        # Skills CRUD (idempotent + RBAC)
        self.assertEqual(self.client.post(f"/api/profiles/{u1.id}/skills", headers=h1, json={"skill": "YOLOv8"}).status_code, 201)
        self.assertEqual(self.client.post(f"/api/profiles/{u1.id}/skills", headers=h1, json={"skill": "YOLOv8"}).status_code, 201)
        self.assertEqual(self.client.get(f"/api/profiles/{u1.id}").json()["skills"], ["YOLOv8"])
        self.assertEqual(self.client.delete(f"/api/profiles/{u1.id}/skills/YOLOv8", headers=h2).status_code, 403)
        self.assertEqual(self.client.delete(f"/api/profiles/{u1.id}/skills/YOLOv8", headers=h1).status_code, 200)

        # Delete dataset decrements user_profiles.datasets_count
        self.assertEqual(self.client.delete(f"/api/datasets/{ds_id}", headers=h1).status_code, 200)
        self.assertEqual(self.client.get(f"/api/profiles/{u1.id}").json()["datasets_count"], 0)


if __name__ == "__main__":
    unittest.main()
