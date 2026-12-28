"""FastAPI server for VisionCleanse Web UI (React + TypeScript + Tailwind).

Run:
    python web/backend/server.py
or:
    uvicorn web.backend.server:app --reload --port 8000

Security notes:
- Image serving (/api/image) is restricted to files inside the active dataset
  root, report_dir, or quarantine_dir registered during a scan/load session.
- Dry-run is always the default; apply=True explicitly moves duplicates to
  quarantine (never hard-deletes).
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import threading
import time
import uuid
import zipfile
from collections import defaultdict, deque
from dataclasses import asdict
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
SRC_DIR = REPO_ROOT / "src"
for _p in (str(REPO_ROOT), str(SRC_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from vision_cleanse.core import clean  # noqa: E402
from vision_cleanse.i18n import t  # noqa: E402
from web.backend.application.profile_service import (  # noqa: E402
    ProfileNotFoundError,
    ProfileService,
)
from web.backend.domain.profile import ProfileValidationError  # noqa: E402
from web.backend.infrastructure.sqlite_auth_repo import (  # noqa: E402
    AuthConflictError,
    AuthError,
    AuthValidationError,
    SqliteAuthRepository,
)
from web.backend.infrastructure.sqlite_profile_repo import SqliteProfileRepository  # noqa: E402

DB_PATH = Path(
    os.environ.get(
        "VISION_CLEANSE_DB_PATH",
        str(Path(__file__).resolve().parent / "data" / "vision_cleanse.db"),
    )
)
_profile_repo = SqliteProfileRepository(DB_PATH)
_profile_service = ProfileService(_profile_repo)
_auth_repo = SqliteAuthRepository(DB_PATH)

app = FastAPI(title="VisionCleanse API", version="0.3.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ------------------------------------------------------------------
# Rate Limiting (sliding-window per client IP & route bucket, CWE-770)
# ------------------------------------------------------------------
class _SlidingWindowRateLimiter:
    """Thread-safe in-memory rate limiter with zero external dependencies."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)

    def check(self, key: tuple[str, str], limit: int, window_sec: float) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - window_sec
        with self._lock:
            bucket = self._hits[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                retry_after = max(1, int(window_sec - (now - bucket[0])) + 1)
                return False, retry_after
            bucket.append(now)
            return True, 0


_rate_limiter = _SlidingWindowRateLimiter()

# Route-specific limits: (max_requests, window_seconds)
_ROUTE_LIMITS: dict[str, tuple[int, float]] = {
    "/api/auth/login": (5, 60.0),
    "/api/auth/register": (5, 60.0),
    "/api/upload-zip": (5, 60.0),
    "/api/scan": (10, 60.0),
    "/api/quarantine/restore": (5, 60.0),
    "/api/report/load": (20, 60.0),
    "/api/quarantine/manifest": (20, 60.0),
}
_DEFAULT_LIMIT: tuple[int, float] = (120, 60.0)


@app.middleware("http")
async def rate_limit_middleware(request: Request, call_next):
    path = request.url.path
    if path.startswith("/api/"):
        client_ip = request.client.host if request.client else "unknown"
        bucket_name = path if path in _ROUTE_LIMITS else "default"
        limit, window_sec = _ROUTE_LIMITS.get(path, _DEFAULT_LIMIT)
        allowed, retry_after = _rate_limiter.check((client_ip, bucket_name), limit, window_sec)
        if not allowed:
            return JSONResponse(
                status_code=429,
                content={"detail": f"Quá nhiều yêu cầu. Vui lòng thử lại sau {retry_after} giây."},
                headers={"Retry-After": str(retry_after)},
            )
    return await call_next(request)


# ------------------------------------------------------------------
# Path Scope Restriction (Anti-Path-Traversal, CWE-22)
# ------------------------------------------------------------------
UPLOAD_BASE_DIR = Path(tempfile.gettempdir()) / "vision_cleanse_uploads"


def _load_trusted_bases() -> tuple[Path, ...]:
    bases = [REPO_ROOT.resolve(), UPLOAD_BASE_DIR.resolve()]
    extra = os.environ.get("VISION_CLEANSE_ALLOWED_ROOTS", "")
    for item in extra.split(os.pathsep):
        raw = item.strip()
        if raw:
            try:
                bases.append(Path(raw).resolve())
            except OSError:
                continue
    return tuple(bases)


TRUSTED_BASES: tuple[Path, ...] = _load_trusted_bases()

# In-memory session state tracking allowed roots for safe local image serving.
_state: dict[str, Any] = {
    "allowed_roots": set(),
    "report": None,
    "report_dir": None,
    "quarantine_dir": None,
    "manifest_path": None,
}

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff"}


def _register_root(path: str | Path | None) -> None:
    if not path:
        return
    try:
        resolved = Path(path).resolve()
        if resolved.exists():
            _state["allowed_roots"].add(resolved)
    except OSError:
        pass


def _is_within_any(resolved: Path, roots: tuple[Path, ...] | set[Path]) -> bool:
    for root in roots:
        try:
            resolved.relative_to(root)
            return True
        except ValueError:
            continue
    return False


def _assert_path_in_scope(raw_path: str | Path, *, label: str = "đường dẫn") -> Path:
    """Resolve path and enforce it stays inside TRUSTED_BASES or session allowed_roots."""
    text = str(raw_path)
    if "\x00" in text:
        raise HTTPException(status_code=400, detail=f"{label} chứa ký tự không hợp lệ.")
    try:
        resolved = Path(text).resolve()
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"{label} không hợp lệ: {exc}") from exc
    if _is_within_any(resolved, TRUSTED_BASES) or _is_within_any(resolved, _state["allowed_roots"]):
        return resolved
    raise HTTPException(
        status_code=403,
        detail=(
            f"Từ chối truy cập {label} nằm ngoài phạm vi được phép. "
            "Hãy tải lên file .zip hoặc cấu hình VISION_CLEANSE_ALLOWED_ROOTS."
        ),
    )


def _is_allowed_path(target: Path) -> bool:
    try:
        resolved = target.resolve()
    except OSError:
        return False
    if _is_within_any(resolved, TRUSTED_BASES) or _is_within_any(resolved, _state["allowed_roots"]):
        return True
    # Also allow files explicitly referenced inside the currently loaded report
    report = _state.get("report")
    if isinstance(report, dict):
        for g in report.get("groups", []):
            for p in (*g.get("kept", []), *g.get("removed", [])):
                try:
                    if Path(p).resolve() == resolved:
                        return True
                except OSError:
                    continue
    return False


class ScanRequest(BaseModel):
    root: str = Field(..., min_length=1)
    splits: list[str] = Field(default_factory=lambda: ["train", "val", "test"])
    phash_threshold: int = Field(default=10, ge=0, le=32)
    dhash_threshold: int = Field(default=10, ge=0, le=32)
    hash_algo: str = Field(default="md5", pattern="^(md5|sha256)$")
    near_mode: str = Field(default="or", pattern="^(or|and)$")
    apply: bool = False
    quarantine_dir: str | None = None
    report_dir: str | None = None
    coco_path: str | None = None
    lang: str = Field(default="vi", pattern="^(vi|en|zh)$")
    min_size: int = Field(default=32, ge=1, le=4096)
    yolo: bool = False
    charts: bool = False


class LoadReportRequest(BaseModel):
    path: str = Field(..., min_length=1)


class ManifestRequest(BaseModel):
    manifest_path: str = Field(..., min_length=1)


class UpdateProfileRequest(BaseModel):
    display_name: str = Field(..., min_length=1, max_length=80)
    bio: str = Field(default="", max_length=300)
    location: str = Field(default="", max_length=120)
    email: str = Field(default="", max_length=160)
    avatar_url: str | None = Field(default=None, max_length=255)


class RegisterRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=32)
    email: str = Field(..., min_length=5, max_length=160)
    password: str = Field(..., min_length=8, max_length=128)
    display_name: str = Field(default="", max_length=80)


class LoginRequest(BaseModel):
    identifier: str = Field(..., min_length=1, max_length=160)
    password: str = Field(..., min_length=1, max_length=128)


def _extract_bearer(request: Request) -> str:
    header = request.headers.get("Authorization", "")
    if header.lower().startswith("bearer "):
        return header[7:].strip()
    return ""


def _require_auth(request: Request):
    user = _auth_repo.get_user_by_token(_extract_bearer(request))
    if user is None:
        raise HTTPException(
            status_code=401,
            detail="Vui lòng đăng nhập để thực hiện thao tác thêm/sửa/xóa.",
        )
    return user


def _decorate_health(report: dict, lang: str = "vi") -> dict:
    """Add human-readable check labels without mutating report.json keys."""
    health = report.get("health") or {}
    findings = health.get("findings") or []
    enriched = []
    for f in findings:
        check_key = "check_" + str(f.get("check", ""))
        label = t(check_key, lang)
        if label == check_key:
            label = str(f.get("check", ""))
        enriched.append({**f, "check_label": label})
    return {**report, "health": {**health, "findings": enriched}}


MAX_ZIP_BYTES = 500 * 1024 * 1024  # 500 MB safety limit for local uploads


def _safe_extract_zip(zip_path: Path, dest_dir: Path) -> int:
    """Extract zip safely preventing Zip-Slip path traversal."""
    dest_resolved = dest_dir.resolve()
    count = 0
    with zipfile.ZipFile(zip_path, "r") as zf:
        for member in zf.infolist():
            member_path = (dest_dir / member.filename).resolve()
            try:
                member_path.relative_to(dest_resolved)
            except ValueError as exc:
                raise HTTPException(
                    status_code=400,
                    detail=f"File zip chứa đường dẫn không an toàn: {member.filename}",
                ) from exc
            if member.is_dir():
                member_path.mkdir(parents=True, exist_ok=True)
            else:
                member_path.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(member, "r") as src, open(member_path, "wb") as dst:
                    shutil.copyfileobj(src, dst)
                count += 1
    return count


@app.post("/api/upload-zip")
async def api_upload_zip(request: Request, file: UploadFile = File(...)) -> dict[str, Any]:
    """Accept a .zip dataset upload, extract safely, and return its root path."""
    _require_auth(request)
    filename = file.filename or "dataset.zip"
    if not filename.lower().endswith(".zip"):
        raise HTTPException(status_code=400, detail="Chỉ hỗ trợ tải lên file .zip.")

    UPLOAD_BASE_DIR.mkdir(parents=True, exist_ok=True)
    session_dir = UPLOAD_BASE_DIR / uuid.uuid4().hex
    extract_dir = session_dir / "extracted"
    zip_path = session_dir / "upload.zip"
    extract_dir.mkdir(parents=True, exist_ok=True)

    total = 0
    try:
        with open(zip_path, "wb") as out:
            while chunk := await file.read(1024 * 1024):
                total += len(chunk)
                if total > MAX_ZIP_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail="File zip vượt quá giới hạn 500 MB.",
                    )
                out.write(chunk)
        file_count = _safe_extract_zip(zip_path, extract_dir)
    except zipfile.BadZipFile as exc:
        shutil.rmtree(session_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail="File zip bị hỏng hoặc không hợp lệ.") from exc
    except HTTPException:
        shutil.rmtree(session_dir, ignore_errors=True)
        raise
    finally:
        zip_path.unlink(missing_ok=True)

    # Unwrap single top-level folder so dataset/train/... points straight to dataset
    children = [c for c in extract_dir.iterdir() if c.name != "__MACOSX"]
    dataset_root = children[0] if len(children) == 1 and children[0].is_dir() else extract_dir
    _register_root(dataset_root)

    return {
        "root": str(dataset_root),
        "filename": filename,
        "files_extracted": file_count,
    }


@app.get("/api/health")
def api_health() -> dict[str, Any]:
    return {
        "ok": True,
        "version": "0.3.0",
        "has_report": _state["report"] is not None,
    }


@app.get("/api/search")
def api_search(
    q: str = Query(default="", max_length=120),
    limit: int = Query(default=6, ge=1, le=20),
) -> dict[str, Any]:
    """Search ONLY public datasets and active users (parameterized queries)."""
    import contextlib
    import sqlite3

    keyword = q.strip()
    if not keyword:
        return {"datasets": [], "users": []}

    like = f"%{keyword}%"
    with contextlib.closing(sqlite3.connect(str(DB_PATH), timeout=10.0)) as con:
        con.row_factory = sqlite3.Row
        ds_rows = con.execute(
            """
            SELECT id, title, format, author, version
            FROM datasets
            WHERE title LIKE ? OR description LIKE ? OR author LIKE ?
            ORDER BY updated_at DESC
            LIMIT ?
            """,
            (like, like, like, limit),
        ).fetchall()
        user_rows = con.execute(
            """
            SELECT id, username, display_name, role
            FROM users
            WHERE status = 'active' AND (username LIKE ? OR display_name LIKE ?)
            ORDER BY username ASC
            LIMIT ?
            """,
            (like, like, limit),
        ).fetchall()

    return {
        "datasets": [
            {
                "id": r["id"],
                "title": r["title"],
                "format": r["format"],
                "author": r["author"],
                "version": r["version"],
            }
            for r in ds_rows
        ],
        "users": [
            {
                "id": r["id"],
                "username": r["username"],
                "display_name": r["display_name"],
                "role": r["role"],
            }
            for r in user_rows
        ],
    }


@app.get("/api/community/datasets")
def api_community_datasets(
    cursor: str | None = Query(default=None),
    limit: int = Query(default=9, ge=1, le=30),
    q: str = Query(default="", max_length=120),
    fmt: str = Query(default="all", alias="format", max_length=32),
) -> dict[str, Any]:
    """Keyset/cursor-paginated public dataset listing for infinite scroll."""
    import contextlib
    import sqlite3

    where_clauses: list[str] = ["d.visibility = 'public'"]
    params: list[Any] = []

    if cursor and "|" in cursor:
        cur_updated, cur_id = cursor.split("|", 1)
        where_clauses.append("(d.updated_at < ? OR (d.updated_at = ? AND d.id < ?))")
        params.extend([cur_updated, cur_updated, cur_id])

    if fmt and fmt.lower() != "all":
        where_clauses.append("LOWER(d.format) = LOWER(?)")
        params.append(fmt.strip())

    if q.strip():
        like = f"%{q.strip()}%"
        where_clauses.append("(d.title LIKE ? OR d.description LIKE ? OR d.author LIKE ?)")
        params.extend([like, like, like])

    sql = f"""
        SELECT d.id, d.title, d.description, d.thumbnail_url, d.thumbnail_gradient,
               d.samples_count, d.size_bytes, d.format, d.author, d.version,
               d.updated_at, d.license, d.is_labeled, d.missing_rate, d.quality_score,
               d.downloads_count, d.stars_count, d.notebooks_count,
               d.source_path, d.report_path,
               COALESCE(GROUP_CONCAT(t.tag, ','), '') AS tags_csv
        FROM datasets d
        LEFT JOIN dataset_tags t ON t.dataset_id = d.id
        WHERE {' AND '.join(where_clauses)}
        GROUP BY d.id
        ORDER BY d.updated_at DESC, d.id DESC
        LIMIT ?
    """
    params.append(limit + 1)

    with contextlib.closing(sqlite3.connect(str(DB_PATH), timeout=10.0)) as con:
        con.row_factory = sqlite3.Row
        rows = con.execute(sql, params).fetchall()

    has_more = len(rows) > limit
    page_rows = rows[:limit]
    items = [
        {
            "id": r["id"],
            "title": r["title"],
            "description": r["description"],
            "thumbnailUrl": r["thumbnail_url"] or undefined_none(),
            "thumbnailGradient": r["thumbnail_gradient"] or "from-orange-500 via-orange-400 to-amber-200",
            "samplesCount": f"{int(r['samples_count']):,}".replace(",", ".") + " ảnh",
            "sizeLabel": _format_bytes(int(r["size_bytes"])),
            "format": r["format"],
            "tags": [t for t in str(r["tags_csv"]).split(",") if t],
            "author": r["author"],
            "updatedAt": r["updated_at"][:10],
            "version": r["version"],
            "license": r["license"],
            "labeled": bool(r["is_labeled"]),
            "missingRate": f"{float(r['missing_rate'] or 0):.1f}%",
            "qualityScore": r["quality_score"],
            "downloads": int(r["downloads_count"]),
            "stars": int(r["stars_count"]),
            "notebooks": int(r["notebooks_count"]),
            "source_path": r["source_path"],
            "path": r["source_path"],
            "reportPath": r["report_path"],
            "visibility": "public",
        }
        for r in page_rows
    ]
    next_cursor = (
        f"{page_rows[-1]['updated_at']}|{page_rows[-1]['id']}"
        if has_more and page_rows
        else None
    )
    return {"items": items, "next_cursor": next_cursor, "has_more": has_more}


def undefined_none() -> None:
    return None


class DatasetVisibilityRequest(BaseModel):
    visibility: Literal["private", "public"]


@app.get("/api/datasets/mine")
def api_my_datasets(request: Request) -> dict[str, Any]:
    """Return datasets owned by the authenticated user."""
    import contextlib
    import sqlite3

    user = _require_auth(request)
    sql = """
        SELECT d.id, d.title, d.description, d.thumbnail_url, d.thumbnail_gradient,
               d.samples_count, d.size_bytes, d.format, d.author, d.version,
               d.updated_at, d.license, d.is_labeled, d.missing_rate, d.quality_score,
               d.downloads_count, d.stars_count, d.notebooks_count,
               d.source_path, d.report_path, d.visibility,
               CASE WHEN d.owner_id = ? THEN 'owner' ELSE COALESCE(da.access_level, 'viewer') END AS access_level,
               COALESCE(GROUP_CONCAT(t.tag, ','), '') AS tags_csv
        FROM datasets d
        LEFT JOIN dataset_tags t ON t.dataset_id = d.id
        LEFT JOIN dataset_access da ON da.dataset_id = d.id AND da.user_id = ?
        WHERE d.owner_id = ? OR da.user_id IS NOT NULL
        GROUP BY d.id
        ORDER BY d.updated_at DESC, d.id DESC
    """
    with contextlib.closing(sqlite3.connect(str(DB_PATH), timeout=10.0)) as con:
        con.row_factory = sqlite3.Row
        rows = con.execute(sql, (user.id, user.id, user.id)).fetchall()

    items = [
        {
            "id": r["id"],
            "title": r["title"],
            "description": r["description"],
            "thumbnailUrl": r["thumbnail_url"] or undefined_none(),
            "thumbnailGradient": r["thumbnail_gradient"] or "from-orange-500 via-orange-400 to-amber-200",
            "samplesCount": f"{int(r['samples_count']):,}".replace(",", ".") + " ảnh",
            "sizeLabel": _format_bytes(int(r["size_bytes"])),
            "format": r["format"],
            "tags": [t for t in str(r["tags_csv"]).split(",") if t],
            "author": r["author"],
            "updatedAt": str(r["updated_at"])[:10],
            "version": r["version"],
            "license": r["license"],
            "labeled": bool(r["is_labeled"]),
            "missingRate": f"{float(r['missing_rate'] or 0):.1f}%",
            "qualityScore": r["quality_score"],
            "downloads": int(r["downloads_count"]),
            "stars": int(r["stars_count"]),
            "notebooks": int(r["notebooks_count"]),
            "path": r["source_path"],
            "reportPath": r["report_path"],
            "visibility": r["visibility"] if r["visibility"] in ("private", "public") else "private",
            "accessLevel": r["access_level"],
        }
        for r in rows
    ]
    return {"items": items}


@app.patch("/api/datasets/{dataset_id}/visibility")
def api_update_dataset_visibility(
    dataset_id: str,
    req: DatasetVisibilityRequest,
    request: Request,
) -> dict[str, Any]:
    """Toggle a personal dataset between private and public (owner or admin only)."""
    import contextlib
    import sqlite3

    user = _require_auth(request)
    with contextlib.closing(sqlite3.connect(str(DB_PATH), timeout=10.0)) as con:
        con.row_factory = sqlite3.Row
        row = con.execute(
            "SELECT id, owner_id FROM datasets WHERE id = ?",
            (dataset_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy dataset.")
        if row["owner_id"] != user.id and user.role != "admin":
            raise HTTPException(
                status_code=403,
                detail="Bạn chỉ có thể thay đổi quyền hiển thị dataset của chính mình.",
            )
        con.execute(
            "UPDATE datasets SET visibility = ?, updated_at = datetime('now') WHERE id = ?",
            (req.visibility, dataset_id),
        )
        con.commit()
    return {"id": dataset_id, "visibility": req.visibility}


class ShareDatasetRequest(BaseModel):
    identifier: str = Field(..., min_length=1, max_length=160)
    access_level: Literal["viewer", "editor"] = "viewer"


@app.get("/api/datasets/{dataset_id}/shares")
def api_list_dataset_shares(dataset_id: str, request: Request) -> dict[str, Any]:
    """List accounts that a dataset is shared with (owner or admin only)."""
    import contextlib
    import sqlite3

    user = _require_auth(request)
    with contextlib.closing(sqlite3.connect(str(DB_PATH), timeout=10.0)) as con:
        con.row_factory = sqlite3.Row
        ds = con.execute("SELECT id, owner_id FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
        if ds is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy dataset.")
        if ds["owner_id"] != user.id and user.role != "admin":
            raise HTTPException(status_code=403, detail="Bạn không có quyền xem danh sách chia sẻ của dataset này.")
        rows = con.execute(
            """
            SELECT da.user_id, u.username, u.display_name, da.access_level, da.granted_at
            FROM dataset_access da
            JOIN users u ON u.id = da.user_id
            WHERE da.dataset_id = ? AND u.status = 'active'
            ORDER BY da.granted_at DESC
            """,
            (dataset_id,),
        ).fetchall()
    return {
        "items": [
            {
                "user_id": r["user_id"],
                "username": r["username"],
                "display_name": r["display_name"],
                "access_level": r["access_level"],
                "granted_at": r["granted_at"],
            }
            for r in rows
        ]
    }


@app.post("/api/datasets/{dataset_id}/shares", status_code=201)
def api_share_dataset(
    dataset_id: str,
    req: ShareDatasetRequest,
    request: Request,
) -> dict[str, Any]:
    """Share a dataset with another active account by username or email."""
    import contextlib
    import json
    import secrets as _secrets
    import sqlite3

    user = _require_auth(request)
    ident = req.identifier.strip().lower()
    with contextlib.closing(sqlite3.connect(str(DB_PATH), timeout=10.0)) as con:
        con.row_factory = sqlite3.Row
        ds = con.execute("SELECT id, owner_id FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
        if ds is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy dataset.")
        if ds["owner_id"] != user.id and user.role != "admin":
            raise HTTPException(status_code=403, detail="Chỉ chủ sở hữu mới có thể chia sẻ dataset này.")

        target = con.execute(
            """
            SELECT id, username, display_name
            FROM users
            WHERE (LOWER(username) = ? OR LOWER(email) = ?) AND status = 'active'
            """,
            (ident, ident),
        ).fetchone()
        if target is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy tài khoản người nhận.")
        if target["id"] == ds["owner_id"]:
            raise HTTPException(status_code=400, detail="Không thể chia sẻ dataset cho chính chủ sở hữu.")

        con.execute(
            """
            INSERT INTO dataset_access (dataset_id, user_id, access_level, granted_by, granted_at)
            VALUES (?, ?, ?, ?, datetime('now'))
            ON CONFLICT(dataset_id, user_id) DO UPDATE SET
                access_level = excluded.access_level,
                granted_by = excluded.granted_by,
                granted_at = datetime('now')
            """,
            (dataset_id, target["id"], req.access_level, user.id),
        )
        con.execute(
            """
            INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json)
            VALUES (?, ?, 'dataset:share', 'dataset', ?, ?)
            """,
            (
                f"aud-{_secrets.token_hex(6)}",
                user.id,
                dataset_id,
                json.dumps({"target_user_id": target["id"], "access_level": req.access_level}),
            ),
        )
        con.commit()
    return {
        "user_id": target["id"],
        "username": target["username"],
        "display_name": target["display_name"],
        "access_level": req.access_level,
    }


@app.delete("/api/datasets/{dataset_id}/shares/{target_user_id}")
def api_revoke_dataset_share(
    dataset_id: str,
    target_user_id: str,
    request: Request,
) -> dict[str, Any]:
    """Revoke shared access to a dataset from an account."""
    import contextlib
    import json
    import secrets as _secrets
    import sqlite3

    user = _require_auth(request)
    with contextlib.closing(sqlite3.connect(str(DB_PATH), timeout=10.0)) as con:
        con.row_factory = sqlite3.Row
        ds = con.execute("SELECT id, owner_id FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
        if ds is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy dataset.")
        if ds["owner_id"] != user.id and user.role != "admin":
            raise HTTPException(status_code=403, detail="Chỉ chủ sở hữu mới có thể thu hồi quyền chia sẻ.")

        con.execute(
            "DELETE FROM dataset_access WHERE dataset_id = ? AND user_id = ?",
            (dataset_id, target_user_id),
        )
        con.execute(
            """
            INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json)
            VALUES (?, ?, 'dataset:unshare', 'dataset', ?, ?)
            """,
            (
                f"aud-{_secrets.token_hex(6)}",
                user.id,
                dataset_id,
                json.dumps({"target_user_id": target_user_id}),
            ),
        )
        con.commit()
    return {"ok": True}


def _format_bytes(num_bytes: int) -> str:
    if num_bytes >= 1024**3:
        return f"{num_bytes / (1024**3):.1f} GB"
    if num_bytes >= 1024**2:
        return f"{num_bytes / (1024**2):.0f} MB"
    if num_bytes >= 1024:
        return f"{num_bytes / 1024:.0f} KB"
    return f"{num_bytes} B"


@app.post("/api/auth/register", status_code=201)
def api_auth_register(req: RegisterRequest) -> dict[str, Any]:
    try:
        token, user = _auth_repo.register(
            username=req.username,
            email=req.email,
            password=req.password,
            display_name=req.display_name,
        )
    except AuthValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except AuthConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"token": token, "user": asdict(user)}


@app.post("/api/auth/login")
def api_auth_login(req: LoginRequest) -> dict[str, Any]:
    try:
        token, user = _auth_repo.login(identifier=req.identifier, password=req.password)
    except AuthError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    return {"token": token, "user": asdict(user)}


@app.post("/api/auth/logout")
def api_auth_logout(request: Request) -> dict[str, Any]:
    _auth_repo.logout(_extract_bearer(request))
    return {"ok": True}


@app.get("/api/auth/me")
def api_auth_me(request: Request) -> dict[str, Any]:
    user = _auth_repo.get_user_by_token(_extract_bearer(request))
    if user is None:
        raise HTTPException(status_code=401, detail="Phiên đăng nhập không hợp lệ hoặc đã hết hạn.")
    return asdict(user)


@app.get("/api/profiles/{user_id}")
def api_get_profile(user_id: str) -> dict[str, Any]:
    try:
        profile = _profile_service.get_profile(user_id)
    except ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return asdict(profile)


@app.put("/api/profiles/{user_id}")
def api_update_profile(user_id: str, req: UpdateProfileRequest, request: Request) -> dict[str, Any]:
    current_user = _require_auth(request)
    if current_user.id != user_id and current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Bạn chỉ có thể chỉnh sửa hồ sơ của chính mình.")
    try:
        updated = _profile_service.update_profile(
            user_id,
            display_name=req.display_name,
            bio=req.bio,
            location=req.location,
            email=req.email,
            avatar_url=req.avatar_url,
        )
    except ProfileValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return asdict(updated)


AVATARS_DIR = DB_PATH.parent / "avatars"
AVATARS_DIR.mkdir(parents=True, exist_ok=True)
MAX_AVATAR_BYTES = 2 * 1024 * 1024  # 2 MB


def _detect_image_ext(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    return None


@app.post("/api/profiles/{user_id}/avatar")
async def api_upload_avatar(user_id: str, file: UploadFile, request: Request) -> dict[str, str]:
    current_user = _require_auth(request)
    if current_user.id != user_id and current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Bạn chỉ có thể đổi ảnh đại diện của chính mình.")
    data = await file.read(MAX_AVATAR_BYTES + 1)
    if len(data) > MAX_AVATAR_BYTES:
        raise HTTPException(status_code=413, detail="Ảnh đại diện tối đa 2 MB.")
    ext = _detect_image_ext(data)
    if ext is None:
        raise HTTPException(status_code=400, detail="Chỉ hỗ trợ ảnh PNG, JPG hoặc WebP hợp lệ.")
    safe_uid = "".join(c for c in user_id if c.isalnum() or c in "_-")[:32] or "user"
    import secrets as _secrets
    filename = f"avt_{safe_uid}_{_secrets.token_hex(6)}{ext}"
    dest = (AVATARS_DIR / filename).resolve()
    if AVATARS_DIR.resolve() not in dest.parents:
        raise HTTPException(status_code=400, detail="Tên tệp không hợp lệ.")
    dest.write_bytes(data)
    avatar_url = f"/api/avatars/{filename}"
    existing = _profile_service.get_profile(user_id)
    _profile_service.update_profile(
        user_id,
        display_name=existing.display_name,
        bio=existing.bio,
        location=existing.location,
        email=existing.email,
        avatar_url=avatar_url,
    )
    return {"avatar_url": avatar_url}


@app.get("/api/avatars/{filename}")
def api_get_avatar(filename: str) -> FileResponse:
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Tên tệp không hợp lệ.")
    target = (AVATARS_DIR / filename).resolve()
    if AVATARS_DIR.resolve() not in target.parents or not target.is_file():
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh đại diện.")
    return FileResponse(str(target))


@app.post("/api/scan")
def api_scan(req: ScanRequest, request: Request) -> dict[str, Any]:
    _require_auth(request)
    root_path = _assert_path_in_scope(req.root, label="thư mục dataset")
    if not root_path.is_dir():
        raise HTTPException(status_code=400, detail=f"Thư mục dataset không tồn tại: {req.root}")
    if not req.splits:
        raise HTTPException(status_code=400, detail="Cần chọn ít nhất một split (train/val/test).")

    report_dir_path = (
        _assert_path_in_scope(req.report_dir, label="thư mục báo cáo")
        if req.report_dir
        else root_path / "vision_cleanse_report"
    )
    report_dir = str(report_dir_path)
    charts_dir = str(report_dir_path / "charts") if req.charts else None
    coco = (
        str(_assert_path_in_scope(req.coco_path.strip(), label="file COCO JSON"))
        if req.coco_path and req.coco_path.strip()
        else None
    )
    qdir = (
        str(_assert_path_in_scope(req.quarantine_dir.strip(), label="thư mục quarantine"))
        if req.quarantine_dir and req.quarantine_dir.strip()
        else None
    )

    try:
        report = clean(
            root=str(root_path),
            splits=tuple(req.splits),
            phash_threshold=req.phash_threshold,
            dhash_threshold=req.dhash_threshold,
            hash_algo=req.hash_algo,
            near_mode=req.near_mode,
            dry_run=not req.apply,
            quarantine_dir=qdir,
            report_dir=report_dir,
            coco_path=coco,
            lang=req.lang,
            min_size=req.min_size,
            yolo=True if req.yolo else None,
            charts_dir=charts_dir,
        )
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    _register_root(root_path)
    _register_root(report_dir)
    if "quarantine_dir" in report:
        _register_root(report["quarantine_dir"])
        _state["quarantine_dir"] = report["quarantine_dir"]
    if "manifest" in report:
        _state["manifest_path"] = report["manifest"]

    decorated = _decorate_health(report, req.lang)
    _state["report"] = decorated
    _state["report_dir"] = report_dir

    charts_list = _list_charts(Path(report_dir) / "charts")
    return {
        "report": decorated,
        "report_dir": report_dir,
        "charts": charts_list,
    }


@app.post("/api/report/load")
def api_load_report(req: LoadReportRequest) -> dict[str, Any]:
    path = _assert_path_in_scope(req.path, label="file báo cáo")
    if path.suffix.lower() != ".json":
        raise HTTPException(status_code=400, detail="Chỉ cho phép mở file .json.")
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"Không tìm thấy file báo cáo: {req.path}")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"File JSON không hợp lệ: {exc}") from exc

    _register_root(path.parent)
    if isinstance(data, dict) and data.get("quarantine_dir"):
        _register_root(data["quarantine_dir"])
        _state["quarantine_dir"] = data["quarantine_dir"]
    if isinstance(data, dict) and data.get("manifest"):
        _state["manifest_path"] = data["manifest"]

    decorated = _decorate_health(data, "vi") if isinstance(data, dict) else data
    _state["report"] = decorated
    _state["report_dir"] = str(path.parent)
    charts_list = _list_charts(path.parent / "charts")
    return {
        "report": decorated,
        "report_dir": str(path.parent),
        "charts": charts_list,
    }


def _list_charts(charts_dir: Path) -> list[str]:
    if not charts_dir.is_dir():
        return []
    return sorted(p.name for p in charts_dir.glob("*.png") if p.is_file())


@app.get("/api/charts")
def api_charts(report_dir: str | None = Query(default=None)) -> dict[str, Any]:
    target = (
        _assert_path_in_scope(report_dir, label="thư mục báo cáo")
        if report_dir
        else (Path(_state["report_dir"]) if _state["report_dir"] else None)
    )
    if not target:
        return {"dir": None, "files": []}
    charts_dir = target / "charts"
    return {"dir": str(charts_dir), "files": _list_charts(charts_dir)}


@app.get("/api/chart/{filename}")
def api_get_chart(filename: str, report_dir: str | None = Query(default=None)) -> FileResponse:
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Tên file không hợp lệ.")
    base = (
        _assert_path_in_scope(report_dir, label="thư mục báo cáo")
        if report_dir
        else (Path(_state["report_dir"]) if _state["report_dir"] else None)
    )
    if not base:
        raise HTTPException(status_code=404, detail="Chưa có report_dir.")
    target = (base / "charts" / filename).resolve()
    try:
        target.relative_to((base / "charts").resolve())
    except ValueError as exc:
        raise HTTPException(status_code=403, detail="Truy cập bị từ chối.") from exc
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Không tìm thấy biểu đồ.")
    return FileResponse(target)


@app.get("/api/image")
def api_get_image(path: str = Query(..., min_length=1)) -> FileResponse:
    target = Path(path)
    if target.suffix.lower() not in IMAGE_EXTS:
        raise HTTPException(status_code=400, detail="Định dạng file không phải ảnh.")
    if not _is_allowed_path(target):
        raise HTTPException(status_code=403, detail="Đường dẫn ảnh nằm ngoài phạm vi phiên quét.")
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")
    return FileResponse(target)


@app.post("/api/quarantine/manifest")
def api_quarantine_manifest(req: ManifestRequest) -> dict[str, Any]:
    path = _assert_path_in_scope(req.manifest_path, label="manifest.json")
    if path.suffix.lower() != ".json":
        raise HTTPException(status_code=400, detail="Chỉ cho phép đọc file .json.")
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"Không tìm thấy manifest.json: {req.manifest_path}")
    try:
        entries = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(entries, list):
            raise ValueError("manifest.json phải là mảng JSON.")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Lỗi đọc manifest.json: {exc}") from exc
    _register_root(path.parent)
    _state["manifest_path"] = str(path)
    _state["quarantine_dir"] = str(path.parent)
    return {"manifest_path": str(path), "entries": entries}


@app.post("/api/quarantine/restore")
def api_quarantine_restore(req: ManifestRequest, request: Request) -> dict[str, Any]:
    _require_auth(request)
    path = _assert_path_in_scope(req.manifest_path, label="manifest.json")
    if path.suffix.lower() != ".json":
        raise HTTPException(status_code=400, detail="Chỉ cho phép đọc file .json.")
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"Không tìm thấy manifest.json: {req.manifest_path}")
    try:
        entries = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(entries, list):
            raise ValueError("manifest.json phải là mảng JSON.")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Lỗi đọc manifest.json: {exc}") from exc

    restored = 0
    errors: list[str] = []
    for entry in entries:
        moved_items = entry.get("moved")
        if isinstance(moved_items, list) and moved_items:
            pairs = [(m.get("to"), m.get("from")) for m in moved_items if isinstance(m, dict)]
        else:
            pairs = [(entry.get("quarantined_to"), entry.get("image"))]
        for src_s, dst_s in pairs:
            if not src_s or not dst_s:
                continue
            try:
                src = _assert_path_in_scope(src_s, label="file nguồn quarantine")
                dst = _assert_path_in_scope(dst_s, label="file đích khôi phục")
            except HTTPException as exc:
                errors.append(f"{src_s} -> {dst_s}: {exc.detail}")
                continue
            if not src.is_file():
                continue
            try:
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(src), str(dst))
                restored += 1
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{src_s} -> {dst_s}: {exc}")

    return {"restored": restored, "errors": errors}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)
