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

import contextlib
import json
import os
import secrets
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
import uuid
import zipfile
import zlib
from collections import defaultdict, deque
from dataclasses import asdict
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, File, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
SRC_DIR = REPO_ROOT / "src"
for _p in (str(REPO_ROOT), str(SRC_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from vision_cleanse.core import clean  # noqa: E402
from vision_cleanse.extractors import IMAGE_EXTENSIONS  # noqa: E402
from vision_cleanse.i18n import t  # noqa: E402
from web.backend.application.profile_service import (  # noqa: E402
    ProfileNotFoundError,
    ProfileService,
)
from web.backend.domain.id_generator import generate_id  # noqa: E402
from web.backend.domain.profile import ProfileConflictError, ProfileValidationError  # noqa: E402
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
def _connect_db() -> sqlite3.Connection:
    con = sqlite3.connect(str(DB_PATH), timeout=10.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode = WAL;")
    con.execute("PRAGMA foreign_keys = ON;")
    return con


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


class _SlidingWindowRateLimiter:
    """Thread-safe in-memory rate limiter with stale-key eviction."""

    def __init__(self, max_keys: int = 10_000) -> None:
        self._lock = threading.Lock()
        self._max_keys = max_keys
        self._hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)
        self._last_prune = time.monotonic()

    def check(self, key: tuple[str, str], limit: int, window_sec: float) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - window_sec
        with self._lock:
            if now - self._last_prune > 60.0 or len(self._hits) > self._max_keys:
                stale = [k for k, q in self._hits.items() if not q or q[-1] <= now - 300.0]
                for k in stale:
                    del self._hits[k]
                self._last_prune = now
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
    "/api/search": (60, 60.0),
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
UPLOAD_TTL_SECONDS = 24 * 3600  # auto-clean extracted uploads older than 24 hours


def _load_trusted_bases() -> tuple[Path, ...]:
    bases: list[Path] = []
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

# Lock-protected per-user session state (prevents cross-user leakage).
_session_lock = threading.Lock()
_user_roots: dict[str, set[Path]] = defaultdict(set)
_user_state: dict[str, dict[str, Any]] = {}

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff"}
SESSION_COOKIE_NAME = "vc_session"


def _cleanup_expired_uploads() -> int:
    """Remove upload session directories older than UPLOAD_TTL_SECONDS."""
    if not UPLOAD_BASE_DIR.is_dir():
        return 0
    cutoff = time.time() - UPLOAD_TTL_SECONDS
    removed = 0
    for child in list(UPLOAD_BASE_DIR.iterdir()):
        try:
            if child.stat().st_mtime < cutoff:
                shutil.rmtree(child, ignore_errors=True)
                removed += 1
        except OSError:
            continue
    return removed


_cleanup_expired_uploads()


def _register_root(path: str | Path | None, user_id: str) -> None:
    if not path or not user_id:
        return
    try:
        resolved = Path(path).resolve()
        if resolved.exists():
            with _session_lock:
                _user_roots[user_id].add(resolved)
    except OSError:
        pass


def _get_user_state(user_id: str) -> dict[str, Any]:
    with _session_lock:
        return dict(_user_state.get(user_id) or {})


def _update_user_state(user_id: str, **updates: Any) -> None:
    with _session_lock:
        cur = _user_state.setdefault(user_id, {})
        cur.update(updates)


def _is_within_any(resolved: Path, roots: tuple[Path, ...] | set[Path]) -> bool:
    for root in roots:
        try:
            resolved.relative_to(root)
            return True
        except ValueError:
            continue
    return False


def _user_allowed_roots(user_id: str | None) -> tuple[set[Path], dict[str, Any]]:
    if not user_id:
        return set(), {}
    with _session_lock:
        return set(_user_roots.get(user_id, set())), dict(_user_state.get(user_id) or {})


def _assert_path_in_scope(
    raw_path: str | Path,
    *,
    label: str = "đường dẫn",
    user_id: str | None = None,
    is_admin: bool = False,
) -> Path:
    """Resolve path and enforce it stays inside TRUSTED_BASES or user's own session roots."""
    text = str(raw_path)
    if "\x00" in text:
        raise HTTPException(status_code=400, detail=f"{label} chứa ký tự không hợp lệ.")
    try:
        resolved = Path(text).resolve()
    except OSError as exc:
        raise HTTPException(status_code=400, detail=f"{label} không hợp lệ: {exc}") from exc
    if _is_within_any(resolved, TRUSTED_BASES):
        return resolved
    own_roots, _ = _user_allowed_roots(user_id)
    if _is_within_any(resolved, own_roots):
        return resolved
    if is_admin:
        with _session_lock:
            all_roots = set().union(*_user_roots.values()) if _user_roots else set()
        if _is_within_any(resolved, all_roots):
            return resolved
    raise HTTPException(
        status_code=403,
        detail=(
            f"Từ chối truy cập {label} nằm ngoài phạm vi được phép. "
            "Hãy tải lên file .zip hoặc cấu hình VISION_CLEANSE_ALLOWED_ROOTS."
        ),
    )


def _is_allowed_path(target: Path, user_id: str, is_admin: bool = False) -> bool:
    try:
        resolved = target.resolve()
    except OSError:
        return False
    if _is_within_any(resolved, TRUSTED_BASES):
        return True
    own_roots, state = _user_allowed_roots(user_id)
    if _is_within_any(resolved, own_roots):
        return True
    report = state.get("report")
    if isinstance(report, dict):
        for g in report.get("groups", []):
            for p in (*g.get("kept", []), *g.get("removed", [])):
                try:
                    if Path(p).resolve() == resolved:
                        return True
                except OSError:
                    continue
    if is_admin:
        with _session_lock:
            all_roots = set().union(*_user_roots.values()) if _user_roots else set()
        return _is_within_any(resolved, all_roots)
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
    keeper_overrides: dict[int, str] | None = None
    skip_removals: list[str] | None = None


class UserSettingsRequest(BaseModel):
    theme: Literal["light", "dark"] = "light"
    default_lang: Literal["vi", "en", "zh"] = "vi"
    default_dry_run: bool = True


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


def _extract_token(request: Request) -> str:
    header = request.headers.get("Authorization", "")
    if header.lower().startswith("bearer "):
        tok = header[7:].strip()
        if tok:
            return tok
    return request.cookies.get(SESSION_COOKIE_NAME, "").strip()


def _optional_auth(request: Request):
    tok = _extract_token(request)
    if not tok:
        return None
    return _auth_repo.get_user_by_token(tok)


def _require_auth(request: Request):
    user = _optional_auth(request)
    if user is None:
        raise HTTPException(
            status_code=401,
            detail="Vui lòng đăng nhập để thực hiện thao tác thêm/sửa/xóa.",
        )
    return user


def _set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=7 * 24 * 3600,
        httponly=True,
        samesite="lax",
        path="/api",
    )


def _clear_session_cookie(response: Response) -> None:
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/api")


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


MAX_ZIP_BYTES = 500 * 1024 * 1024  # 500 MB compressed upload cap
MAX_ZIP_FILES = 10_000
MAX_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024  # 2 GB uncompressed cap
MAX_SINGLE_FILE_BYTES = 50 * 1024 * 1024  # 50 MB per extracted file
MAX_ZIP_RATIO = 100


def _safe_extract_zip(zip_path: Path, dest_dir: Path) -> int:
    """Extract zip safely preventing Zip-Slip, symlinks, and Zip-Bomb DoS."""
    dest_resolved = dest_dir.resolve()
    count = 0
    total_written = 0
    with zipfile.ZipFile(zip_path, "r") as zf:
        infos = zf.infolist()
        if len(infos) > MAX_ZIP_FILES:
            raise HTTPException(
                status_code=400,
                detail=f"File zip chứa quá nhiều tệp (tối đa {MAX_ZIP_FILES} tệp).",
            )
        for member in infos:
            name = member.filename
            if "\x00" in name or name.startswith(("/", "\\")) or (len(name) >= 2 and name[1] == ":"):
                raise HTTPException(
                    status_code=400,
                    detail=f"File zip chứa đường dẫn không an toàn: {name}",
                )
            # Reject symlinks / special POSIX file types inside zip
            mode = (member.external_attr >> 16) & 0o170000
            if mode == 0o120000:
                raise HTTPException(
                    status_code=400,
                    detail=f"File zip chứa liên kết tượng trưng (symlink) không được phép: {name}",
                )
            if member.compress_size > 0 and member.file_size / member.compress_size > MAX_ZIP_RATIO:
                raise HTTPException(
                    status_code=400,
                    detail="Phát hiện tỉ lệ nén bất thường (nghi ngờ Zip-Bomb).",
                )
            member_path = (dest_dir / name).resolve()
            try:
                member_path.relative_to(dest_resolved)
            except ValueError as exc:
                raise HTTPException(
                    status_code=400,
                    detail=f"File zip chứa đường dẫn không an toàn: {name}",
                ) from exc
            if member.is_dir():
                member_path.mkdir(parents=True, exist_ok=True)
            else:
                member_path.parent.mkdir(parents=True, exist_ok=True)
                file_written = 0
                with zf.open(member, "r") as src, open(member_path, "wb") as dst:
                    while True:
                        chunk = src.read(1024 * 1024)
                        if not chunk:
                            break
                        file_written += len(chunk)
                        total_written += len(chunk)
                        if file_written > MAX_SINGLE_FILE_BYTES:
                            raise HTTPException(
                                status_code=413,
                                detail="Có tệp trong zip vượt quá giới hạn 50 MB sau giải nén.",
                            )
                        if total_written > MAX_UNCOMPRESSED_BYTES:
                            raise HTTPException(
                                status_code=413,
                                detail="Tổng dung lượng giải nén vượt quá giới hạn 2 GB.",
                            )
                        dst.write(chunk)
                count += 1
    return count


@app.post("/api/upload-zip")
async def api_upload_zip(request: Request, file: UploadFile = File(...)) -> dict[str, Any]:
    """Accept a .zip dataset upload, extract safely, and return its root path."""
    user = _require_auth(request)
    _cleanup_expired_uploads()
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
        file_count = await run_in_threadpool(_safe_extract_zip, zip_path, extract_dir)
    except (zipfile.BadZipFile, zlib.error, RuntimeError) as exc:
        shutil.rmtree(session_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail="File zip bị hỏng, có mật khẩu hoặc không hợp lệ.") from exc
    except HTTPException:
        shutil.rmtree(session_dir, ignore_errors=True)
        raise
    except Exception as exc:  # noqa: BLE001
        shutil.rmtree(session_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail="Không thể giải nén file zip.") from exc
    finally:
        zip_path.unlink(missing_ok=True)

    # Unwrap single top-level folder so dataset/train/... points straight to dataset
    children = [c for c in extract_dir.iterdir() if c.name != "__MACOSX"]
    dataset_root = children[0] if len(children) == 1 and children[0].is_dir() else extract_dir
    _register_root(session_dir, user.id)
    _register_root(dataset_root, user.id)

    return {
        "root": str(dataset_root),
        "filename": filename,
        "files_extracted": file_count,
    }


MAX_JSON_BYTES = 50 * 1024 * 1024  # 50 MB cap for standalone COCO JSON


@app.post("/api/upload-json")
async def api_upload_json(request: Request, file: UploadFile = File(...)) -> dict[str, Any]:
    """Accept a standalone COCO .json annotation file safely."""
    user = _require_auth(request)
    _cleanup_expired_uploads()
    filename = Path(file.filename or "annotations.json").name
    if not filename.lower().endswith(".json"):
        raise HTTPException(status_code=400, detail="Chỉ hỗ trợ tệp nhãn định dạng .json.")

    UPLOAD_BASE_DIR.mkdir(parents=True, exist_ok=True)
    session_dir = UPLOAD_BASE_DIR / f"coco_{uuid.uuid4().hex}"
    session_dir.mkdir(parents=True, exist_ok=True)
    dest = session_dir / "annotations.json"

    total = 0
    chunks: list[bytes] = []
    try:
        while chunk := await file.read(1024 * 1024):
            total += len(chunk)
            if total > MAX_JSON_BYTES:
                raise HTTPException(status_code=413, detail="Tệp JSON vượt quá giới hạn 50 MB.")
            chunks.append(chunk)
        raw_bytes = b"".join(chunks)
        parsed = json.loads(raw_bytes.decode("utf-8-sig"))
        if not isinstance(parsed, dict) or not isinstance(parsed.get("images"), list):
            raise HTTPException(
                status_code=400,
                detail="Tệp JSON không đúng cấu trúc COCO (thiếu mảng 'images').",
            )
        dest.write_bytes(raw_bytes)
    except HTTPException:
        shutil.rmtree(session_dir, ignore_errors=True)
        raise
    except Exception as exc:  # noqa: BLE001
        shutil.rmtree(session_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail="Không thể đọc tệp COCO JSON.") from exc

    _register_root(session_dir, user.id)
    return {
        "path": str(dest),
        "filename": filename,
        "images_count": len(parsed.get("images", [])),
    }


def _persist_scan_history(
    *,
    user_id: str,
    root_path: Path,
    report_dir: str,
    req: ScanRequest,
    report: dict[str, Any],
) -> str:
    """Persist scan run, health findings, diagnostics, and quarantine entries to SQLite."""
    scan_id = generate_id("SCN", "AP" if req.apply else "DR")
    health = report.get("health") or {}
    counts = health.get("counts") or {}
    diag = health.get("label_diagnostics")
    with contextlib.closing(_connect_db()) as con:
        con.execute(
            """
            INSERT INTO scan_history (
                id, user_id, dataset_name, root_path, report_path,
                quarantine_dir, manifest_path, html_report_path,
                splits, phash_threshold, dhash_threshold, hash_algo, near_mode,
                min_size, yolo_enabled, charts_enabled, lang,
                images_found, images_unreadable_count, duplicate_groups,
                groups_exact, groups_near, to_quarantine, label_conflicts,
                health_errors, health_warnings, is_clean, dry_run
            ) VALUES (
                ?, ?, ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?, ?, ?,
                ?, ?, ?, ?,
                ?, ?, ?,
                ?, ?, ?, ?,
                ?, ?, ?, ?
            )
            """,
            (
                scan_id,
                user_id,
                root_path.name,
                str(root_path),
                report_dir,
                report.get("quarantine_dir"),
                report.get("manifest"),
                report.get("html_report"),
                ",".join(req.splits),
                req.phash_threshold,
                req.dhash_threshold,
                req.hash_algo,
                req.near_mode,
                req.min_size,
                1 if req.yolo else 0,
                1 if req.charts else 0,
                req.lang,
                int(report.get("images_found", 0)),
                len(report.get("images_unreadable") or []),
                int(report.get("duplicate_groups", 0)),
                int(report.get("groups_exact", 0)),
                int(report.get("groups_near", 0)),
                int(report.get("to_quarantine", 0)),
                int(report.get("label_conflicts", 0)),
                int(counts.get("errors", 0)),
                int(counts.get("warnings", 0)),
                1 if health.get("clean") else 0,
                0 if req.apply else 1,
            ),
        )
        for idx, f in enumerate((health.get("findings") or [])[:500]):
            con.execute(
                """
                INSERT INTO scan_health_findings (id, scan_id, severity, check_code, check_label, file_path, detail)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    f"{scan_id}-F{idx:04d}",
                    scan_id,
                    str(f.get("severity", "info")),
                    str(f.get("check", "")),
                    str(f.get("check_label", "")),
                    str(f.get("path", "")),
                    str(f.get("detail", "")),
                ),
            )
        if isinstance(diag, dict):
            con.execute(
                """
                INSERT INTO scan_label_diagnostics (
                    scan_id, label_files, lines_scanned, malformed_lines,
                    empty_label_files, empty_label_rate, unknown_class_ids_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    scan_id,
                    int(diag.get("label_files", 0)),
                    int(diag.get("lines_scanned", 0)),
                    int(diag.get("malformed_lines", 0)),
                    int(diag.get("empty_label_files", 0)),
                    diag.get("empty_label_rate"),
                    json.dumps(diag.get("unknown_class_ids") or []),
                ),
            )
        if req.apply and report.get("manifest"):
            manifest_file = Path(report["manifest"])
            if manifest_file.is_file():
                try:
                    entries = json.loads(manifest_file.read_text(encoding="utf-8-sig"))
                    if isinstance(entries, list):
                        for e in entries[-2000:]:
                            if not isinstance(e, dict):
                                continue
                            qid = generate_id("QRN", "EX" if "exact" in str(e.get("reason", "")) else "NR")
                            con.execute(
                                """
                                INSERT INTO quarantine_entries (
                                    id, scan_id, user_id, original_path, quarantined_path,
                                    kept_path, reason, status
                                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'quarantined')
                                """,
                                (
                                    qid,
                                    scan_id,
                                    user_id,
                                    str(e.get("image", "")),
                                    str(e.get("quarantined_to", "")),
                                    str(e.get("kept_path", "")),
                                    str(e.get("reason", "")),
                                ),
                            )
                except (OSError, json.JSONDecodeError):
                    pass
            con.execute(
                """
                INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json)
                VALUES (?, ?, 'quarantine:apply', 'scan', ?, ?)
                """,
                (
                    generate_id("AUD", "QR"),
                    user_id,
                    scan_id,
                    json.dumps({"to_quarantine": int(report.get("to_quarantine", 0))}),
                ),
            )
        con.commit()
    return scan_id


@app.get("/api/health")
def api_health() -> dict[str, Any]:
    return {
        "ok": True,
        "version": "0.3.0",
    }


@app.get("/api/search")
def api_search(
    request: Request,
    q: str = Query(default="", max_length=120),
    limit: int = Query(default=6, ge=1, le=20),
) -> dict[str, Any]:
    """Search ONLY public datasets (plus user's own/shared when signed in) and active users."""
    keyword = q.strip()
    if not keyword:
        return {"datasets": [], "users": []}

    user = _optional_auth(request)
    like = f"%{_escape_like(keyword)}%"
    with contextlib.closing(_connect_db()) as con:
        if user is not None:
            ds_rows = con.execute(
                """
                SELECT DISTINCT d.id, d.title, d.format, d.author, d.version, d.visibility
                FROM datasets d
                LEFT JOIN dataset_access da ON da.dataset_id = d.id AND da.user_id = ?
                WHERE (d.visibility = 'public' OR d.owner_id = ? OR da.user_id IS NOT NULL)
                  AND (d.title LIKE ? ESCAPE '\\' OR d.description LIKE ? ESCAPE '\\' OR d.author LIKE ? ESCAPE '\\')
                ORDER BY d.updated_at DESC
                LIMIT ?
                """,
                (user.id, user.id, like, like, like, limit),
            ).fetchall()
        else:
            ds_rows = con.execute(
                """
                SELECT id, title, format, author, version, visibility
                FROM datasets
                WHERE visibility = 'public'
                  AND (title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR author LIKE ? ESCAPE '\\')
                ORDER BY updated_at DESC
                LIMIT ?
                """,
                (like, like, like, limit),
            ).fetchall()
        user_rows = con.execute(
            """
            SELECT id, username, display_name, role
            FROM users
            WHERE status = 'active'
              AND (username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\')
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
                "visibility": r["visibility"],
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
    request: Request,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=9, ge=1, le=30),
    q: str = Query(default="", max_length=120),
    fmt: str = Query(default="all", alias="format", max_length=32),
) -> dict[str, Any]:
    """Keyset/cursor-paginated public dataset listing for infinite scroll."""
    viewer = _optional_auth(request)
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
        like = f"%{_escape_like(q.strip())}%"
        where_clauses.append(
            "(d.title LIKE ? ESCAPE '\\' OR d.description LIKE ? ESCAPE '\\' OR d.author LIKE ? ESCAPE '\\')"
        )
        params.extend([like, like, like])

    sql = f"""
        SELECT d.id, d.title, d.description, d.thumbnail_url, d.thumbnail_gradient,
               d.samples_count, d.size_bytes, d.format, d.author, d.version,
               d.updated_at, d.license, d.is_labeled, d.missing_rate, d.quality_score,
               d.downloads_count, d.stars_count, d.notebooks_count,
               COALESCE(GROUP_CONCAT(t.tag, '||'), '') AS tags_joined
        FROM datasets d
        LEFT JOIN dataset_tags t ON t.dataset_id = d.id
        WHERE {' AND '.join(where_clauses)}
        GROUP BY d.id
        ORDER BY d.updated_at DESC, d.id DESC
        LIMIT ?
    """
    params.append(limit + 1)

    with contextlib.closing(_connect_db()) as con:
        rows = con.execute(sql, params).fetchall()
        has_more = len(rows) > limit
        page_rows = rows[:limit]
        starred_ids: set[str] = set()
        if viewer is not None and page_rows:
            ids = [r["id"] for r in page_rows]
            ph = ",".join("?" for _ in ids)
            srows = con.execute(
                f"SELECT dataset_id FROM dataset_stars WHERE user_id = ? AND dataset_id IN ({ph})",
                [viewer.id, *ids],
            ).fetchall()
            starred_ids = {str(sr["dataset_id"]) for sr in srows}

    items = [
        {
            "id": r["id"],
            "title": r["title"],
            "description": r["description"],
            "thumbnailUrl": r["thumbnail_url"] or None,
            "thumbnailGradient": r["thumbnail_gradient"] or "from-orange-500 via-orange-400 to-amber-200",
            "samplesCount": f"{int(r['samples_count']):,}".replace(",", ".") + " ảnh",
            "sizeLabel": _format_bytes(int(r["size_bytes"])),
            "format": r["format"],
            "tags": [t for t in str(r["tags_joined"]).split("||") if t],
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
            "starred": str(r["id"]) in starred_ids,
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


class DatasetEventRequest(BaseModel):
    event_type: Literal["view", "download", "use"]
    source: Literal["home", "search", "community", "direct"] = "community"


def _can_view_dataset(con: sqlite3.Connection, dataset_id: str, user: Any | None) -> bool:
    ds = con.execute(
        "SELECT id, owner_id, visibility FROM datasets WHERE id = ?",
        (dataset_id,),
    ).fetchone()
    if ds is None:
        return False
    if ds["visibility"] == "public":
        return True
    if user is None:
        return False
    if ds["owner_id"] == user.id or user.role == "admin":
        return True
    shared = con.execute(
        "SELECT 1 FROM dataset_access WHERE dataset_id = ? AND user_id = ?",
        (dataset_id, user.id),
    ).fetchone()
    return shared is not None


@app.post("/api/datasets/{dataset_id}/star")
def api_star_dataset(dataset_id: str, request: Request) -> dict[str, Any]:
    """Star a visible dataset idempotently and update stars_count atomically."""
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        if not _can_view_dataset(con, dataset_id, user):
            raise HTTPException(status_code=404, detail="Không tìm thấy dataset hoặc không có quyền truy cập.")
        cur = con.execute(
            """
            INSERT INTO dataset_stars (user_id, dataset_id, starred_at)
            VALUES (?, ?, datetime('now'))
            ON CONFLICT(user_id, dataset_id) DO NOTHING
            """,
            (user.id, dataset_id),
        )
        if cur.rowcount > 0:
            con.execute(
                "UPDATE datasets SET stars_count = stars_count + 1 WHERE id = ?",
                (dataset_id,),
            )
        stars = int(
            con.execute("SELECT stars_count FROM datasets WHERE id = ?", (dataset_id,)).fetchone()[0]
        )
        con.commit()
    return {"ok": True, "id": dataset_id, "starred": True, "stars_count": stars}


@app.delete("/api/datasets/{dataset_id}/star")
def api_unstar_dataset(dataset_id: str, request: Request) -> dict[str, Any]:
    """Remove a star from a dataset idempotently and decrement stars_count safely."""
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        ds = con.execute("SELECT id FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
        if ds is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy dataset.")
        cur = con.execute(
            "DELETE FROM dataset_stars WHERE user_id = ? AND dataset_id = ?",
            (user.id, dataset_id),
        )
        if cur.rowcount > 0:
            con.execute(
                "UPDATE datasets SET stars_count = MAX(0, stars_count - 1) WHERE id = ?",
                (dataset_id,),
            )
        stars = int(
            con.execute("SELECT stars_count FROM datasets WHERE id = ?", (dataset_id,)).fetchone()[0]
        )
        con.commit()
    return {"ok": True, "id": dataset_id, "starred": False, "stars_count": stars}


@app.post("/api/datasets/{dataset_id}/events", status_code=201)
def api_record_dataset_event(
    dataset_id: str,
    req: DatasetEventRequest,
    request: Request,
) -> dict[str, Any]:
    """Record a view/download/use event in dataset_events and update counters atomically."""
    viewer = _optional_auth(request)
    with contextlib.closing(_connect_db()) as con:
        if not _can_view_dataset(con, dataset_id, viewer):
            raise HTTPException(status_code=404, detail="Không tìm thấy dataset hoặc không có quyền truy cập.")
        ev_id = f"evt-{secrets.token_hex(6)}"
        con.execute(
            """
            INSERT INTO dataset_events (id, dataset_id, user_id, event_type, source)
            VALUES (?, ?, ?, ?, ?)
            """,
            (ev_id, dataset_id, viewer.id if viewer is not None else None, req.event_type, req.source),
        )
        if req.event_type == "view":
            con.execute("UPDATE datasets SET views_count = views_count + 1 WHERE id = ?", (dataset_id,))
        elif req.event_type == "download":
            con.execute("UPDATE datasets SET downloads_count = downloads_count + 1 WHERE id = ?", (dataset_id,))
        else:
            con.execute("UPDATE datasets SET usage_count = usage_count + 1 WHERE id = ?", (dataset_id,))
        row = con.execute(
            "SELECT views_count, downloads_count, usage_count FROM datasets WHERE id = ?",
            (dataset_id,),
        ).fetchone()
        con.commit()
    return {
        "ok": True,
        "id": ev_id,
        "event_type": req.event_type,
        "counts": {
            "views": int(row["views_count"]),
            "downloads": int(row["downloads_count"]),
            "usage": int(row["usage_count"]),
        },
    }


class PostCreateRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=200)
    content: str = Field(..., min_length=1, max_length=10000)
    category: Literal["discussion", "showcase", "preset", "question", "guide"] = "discussion"
    visibility: Literal["public", "unlisted", "private"] = "public"
    dataset_id: str | None = Field(default=None, max_length=64)
    tags: list[str] = Field(default_factory=list, max_length=5)


class PostUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=3, max_length=200)
    content: str | None = Field(default=None, min_length=1, max_length=10000)
    category: Literal["discussion", "showcase", "preset", "question", "guide"] | None = None
    visibility: Literal["public", "unlisted", "private"] | None = None
    tags: list[str] | None = Field(default=None, max_length=5)


class PostCommentCreateRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=4000)
    parent_id: str | None = Field(default=None, max_length=64)


def _normalize_tags(raw_tags: list[str]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for t in raw_tags:
        clean_t = str(t).strip().lstrip("#")[:32]
        if not clean_t:
            continue
        low = clean_t.lower()
        if low in seen:
            continue
        seen.add(low)
        out.append(clean_t)
        if len(out) >= 5:
            break
    return out


def _serialize_posts(con: sqlite3.Connection, rows: list[sqlite3.Row], viewer: Any | None) -> list[dict[str, Any]]:
    if not rows:
        return []
    pids = [str(r["id"]) for r in rows]
    ph = ",".join("?" for _ in pids)

    tags_map: dict[str, list[str]] = defaultdict(list)
    for tr in con.execute(
        f"SELECT post_id, tag FROM post_tags WHERE post_id IN ({ph}) ORDER BY tag ASC",
        pids,
    ).fetchall():
        tags_map[str(tr["post_id"])].append(str(tr["tag"]))

    liked_ids: set[str] = set()
    saved_ids: set[str] = set()
    if viewer is not None:
        liked_ids = {
            str(lr["post_id"])
            for lr in con.execute(
                f"SELECT post_id FROM post_likes WHERE user_id = ? AND post_id IN ({ph})",
                [viewer.id, *pids],
            ).fetchall()
        }
        saved_ids = {
            str(sr["post_id"])
            for sr in con.execute(
                f"SELECT post_id FROM saved_posts WHERE user_id = ? AND post_id IN ({ph})",
                [viewer.id, *pids],
            ).fetchall()
        }

    items: list[dict[str, Any]] = []
    for r in rows:
        pid = str(r["id"])
        items.append({
            "id": pid,
            "title": str(r["title"]),
            "content": str(r["content"]),
            "category": str(r["category"]),
            "visibility": str(r["visibility"]),
            "dataset": (
                {
                    "id": str(r["dataset_id"]),
                    "title": str(r["dataset_title"]),
                    "format": str(r["dataset_format"]),
                }
                if r["dataset_id"] and r["dataset_title"]
                else None
            ),
            "author": {
                "id": str(r["author_id"]),
                "username": str(r["author_username"]),
                "display_name": str(r["author_display_name"]),
                "avatar_url": r["author_avatar_url"] or None,
            },
            "tags": tags_map.get(pid, []),
            "views_count": int(r["views_count"]),
            "likes_count": int(r["likes_count"]),
            "comments_count": int(r["comments_count"]),
            "saves_count": int(r["saves_count"]),
            "liked": pid in liked_ids,
            "saved": pid in saved_ids,
            "is_owner": viewer is not None and (str(r["author_id"]) == viewer.id or viewer.role == "admin"),
            "created_at": str(r["created_at"]),
            "updated_at": str(r["updated_at"]),
        })
    return items


def _fetch_post_row(con: sqlite3.Connection, post_id: str) -> sqlite3.Row | None:
    return con.execute(
        """
        SELECT p.id, p.author_id, p.dataset_id, p.title, p.content, p.category,
               p.visibility, p.status, p.views_count, p.likes_count, p.comments_count,
               p.saves_count, p.created_at, p.updated_at,
               u.username AS author_username, u.display_name AS author_display_name,
               u.avatar_url AS author_avatar_url,
               d.title AS dataset_title, d.format AS dataset_format
        FROM posts p
        JOIN users u ON u.id = p.author_id
        LEFT JOIN datasets d ON d.id = p.dataset_id
        WHERE p.id = ? AND p.status != 'deleted'
        """,
        (post_id,),
    ).fetchone()


def _can_view_post(row: sqlite3.Row, viewer: Any | None) -> bool:
    if row["status"] == "published" and row["visibility"] in ("public", "unlisted"):
        return True
    if viewer is None:
        return False
    return str(row["author_id"]) == viewer.id or viewer.role == "admin"


@app.get("/api/posts")
def api_list_posts(
    request: Request,
    cursor: str | None = Query(default=None),
    limit: int = Query(default=10, ge=1, le=30),
    category: str = Query(default="all", max_length=24),
    q: str = Query(default="", max_length=120),
    saved_only: bool = Query(default=False),
    author_id: str | None = Query(default=None, max_length=64),
) -> dict[str, Any]:
    """Keyset-paginated community posts feed (public or own/saved)."""
    viewer = _require_auth(request) if saved_only else _optional_auth(request)
    where_clauses: list[str] = ["p.status = 'published'"]
    params: list[Any] = []
    join_saved = ""

    if saved_only:
        join_saved = "JOIN saved_posts sp ON sp.post_id = p.id AND sp.user_id = ?"
        params.append(viewer.id)
        where_clauses.append("(p.visibility = 'public' OR p.author_id = ?)")
        params.append(viewer.id)
    elif viewer is not None and viewer.role == "admin":
        pass
    elif viewer is not None:
        where_clauses.append("(p.visibility = 'public' OR p.author_id = ?)")
        params.append(viewer.id)
    else:
        where_clauses.append("p.visibility = 'public'")

    if category and category != "all":
        if category not in ("discussion", "showcase", "preset", "question", "guide"):
            raise HTTPException(status_code=400, detail="Chuyên mục bài viết không hợp lệ.")
        where_clauses.append("p.category = ?")
        params.append(category)

    if author_id:
        where_clauses.append("p.author_id = ?")
        params.append(author_id)

    if q.strip():
        like = f"%{_escape_like(q.strip())}%"
        where_clauses.append(
            "(p.title LIKE ? ESCAPE '\\' OR p.content LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM post_tags pt WHERE pt.post_id = p.id AND pt.tag LIKE ? ESCAPE '\\'))"
        )
        params.extend([like, like, like, like])

    if cursor and "|" in cursor:
        cur_created, cur_id = cursor.split("|", 1)
        where_clauses.append("(p.created_at < ? OR (p.created_at = ? AND p.id < ?))")
        params.extend([cur_created, cur_created, cur_id])

    sql = f"""
        SELECT p.id, p.author_id, p.dataset_id, p.title, p.content, p.category,
               p.visibility, p.status, p.views_count, p.likes_count, p.comments_count,
               p.saves_count, p.created_at, p.updated_at,
               u.username AS author_username, u.display_name AS author_display_name,
               u.avatar_url AS author_avatar_url,
               d.title AS dataset_title, d.format AS dataset_format
        FROM posts p
        JOIN users u ON u.id = p.author_id
        LEFT JOIN datasets d ON d.id = p.dataset_id
        {join_saved}
        WHERE {' AND '.join(where_clauses)}
        ORDER BY p.created_at DESC, p.id DESC
        LIMIT ?
    """
    params.append(limit + 1)

    with contextlib.closing(_connect_db()) as con:
        rows = con.execute(sql, params).fetchall()
        has_more = len(rows) > limit
        page_rows = rows[:limit]
        items = _serialize_posts(con, page_rows, viewer)

    next_cursor = (
        f"{page_rows[-1]['created_at']}|{page_rows[-1]['id']}"
        if has_more and page_rows
        else None
    )
    return {"items": items, "next_cursor": next_cursor, "has_more": has_more}


@app.get("/api/saved-posts")
def api_list_saved_posts(
    request: Request,
    limit: int = Query(default=20, ge=1, le=50),
) -> dict[str, Any]:
    """Return posts bookmarked by the authenticated user."""
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        rows = con.execute(
            """
            SELECT p.id, p.author_id, p.dataset_id, p.title, p.content, p.category,
                   p.visibility, p.status, p.views_count, p.likes_count, p.comments_count,
                   p.saves_count, p.created_at, p.updated_at,
                   u.username AS author_username, u.display_name AS author_display_name,
                   u.avatar_url AS author_avatar_url,
                   d.title AS dataset_title, d.format AS dataset_format
            FROM saved_posts sp
            JOIN posts p ON p.id = sp.post_id
            JOIN users u ON u.id = p.author_id
            LEFT JOIN datasets d ON d.id = p.dataset_id
            WHERE sp.user_id = ? AND p.status = 'published'
              AND (p.visibility = 'public' OR p.author_id = ?)
            ORDER BY sp.saved_at DESC
            LIMIT ?
            """,
            (user.id, user.id, limit),
        ).fetchall()
        items = _serialize_posts(con, rows, user)
    return {"items": items}


@app.post("/api/posts", status_code=201)
def api_create_post(req: PostCreateRequest, request: Request) -> dict[str, Any]:
    """Create a new community post with optional tags and dataset link."""
    user = _require_auth(request)
    title = req.title.strip()
    content = req.content.strip()
    if len(title) < 3 or not content:
        raise HTTPException(status_code=400, detail="Tiêu đề tối thiểu 3 ký tự và nội dung không được để trống.")
    tags = _normalize_tags(req.tags)
    dataset_id = req.dataset_id.strip() if req.dataset_id and req.dataset_id.strip() else None
    post_id = f"pst-{secrets.token_hex(6)}"

    with contextlib.closing(_connect_db()) as con:
        if dataset_id is not None and not _can_view_dataset(con, dataset_id, user):
            raise HTTPException(status_code=404, detail="Không tìm thấy dataset đính kèm hoặc không có quyền truy cập.")
        con.execute(
            """
            INSERT INTO posts (id, author_id, dataset_id, title, content, category, visibility, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'published')
            """,
            (post_id, user.id, dataset_id, title, content, req.category, req.visibility),
        )
        for tg in tags:
            con.execute(
                "INSERT INTO post_tags (post_id, tag) VALUES (?, ?) ON CONFLICT DO NOTHING",
                (post_id, tg),
            )
        con.commit()
        row = _fetch_post_row(con, post_id)
        item = _serialize_posts(con, [row], user)[0] if row is not None else {}
    return item


def _fetch_post_comments(con: sqlite3.Connection, post_id: str, post_author_id: str, viewer: Any | None) -> list[dict[str, Any]]:
    rows = con.execute(
        """
        SELECT c.id, c.post_id, c.author_id, c.parent_id, c.content, c.created_at, c.updated_at,
               u.username, u.display_name, u.avatar_url
        FROM post_comments c
        JOIN users u ON u.id = c.author_id
        WHERE c.post_id = ? AND c.status = 'visible'
        ORDER BY c.created_at ASC, c.rowid ASC
        """,
        (post_id,),
    ).fetchall()
    return [
        {
            "id": str(r["id"]),
            "post_id": str(r["post_id"]),
            "parent_id": str(r["parent_id"]) if r["parent_id"] else None,
            "content": str(r["content"]),
            "author": {
                "id": str(r["author_id"]),
                "username": str(r["username"]),
                "display_name": str(r["display_name"]),
                "avatar_url": r["avatar_url"] or None,
            },
            "can_delete": viewer is not None and (
                str(r["author_id"]) == viewer.id
                or post_author_id == viewer.id
                or viewer.role == "admin"
            ),
            "created_at": str(r["created_at"]),
            "updated_at": str(r["updated_at"]),
        }
        for r in rows
    ]


@app.get("/api/posts/{post_id}")
def api_get_post(
    post_id: str,
    request: Request,
    increment_view: bool = Query(default=True),
) -> dict[str, Any]:
    """Return a single post along with its visible comments."""
    viewer = _optional_auth(request)
    with contextlib.closing(_connect_db()) as con:
        row = _fetch_post_row(con, post_id)
        if row is None or not _can_view_post(row, viewer):
            raise HTTPException(status_code=404, detail="Không tìm thấy bài viết.")
        if increment_view:
            con.execute("UPDATE posts SET views_count = views_count + 1 WHERE id = ?", (post_id,))
            con.commit()
            row = _fetch_post_row(con, post_id)
        post = _serialize_posts(con, [row], viewer)[0]
        post["comments"] = _fetch_post_comments(con, post_id, str(row["author_id"]), viewer)
    return post


@app.patch("/api/posts/{post_id}")
def api_update_post(post_id: str, req: PostUpdateRequest, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        row = _fetch_post_row(con, post_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy bài viết.")
        if str(row["author_id"]) != user.id and user.role != "admin":
            raise HTTPException(status_code=403, detail="Bạn chỉ có thể chỉnh sửa bài viết của chính mình.")
        title = req.title.strip() if req.title is not None else str(row["title"])
        content = req.content.strip() if req.content is not None else str(row["content"])
        if len(title) < 3 or not content:
            raise HTTPException(status_code=400, detail="Tiêu đề tối thiểu 3 ký tự và nội dung không được để trống.")
        category = req.category if req.category is not None else str(row["category"])
        visibility = req.visibility if req.visibility is not None else str(row["visibility"])
        con.execute(
            """
            UPDATE posts
            SET title = ?, content = ?, category = ?, visibility = ?, updated_at = datetime('now')
            WHERE id = ?
            """,
            (title, content, category, visibility, post_id),
        )
        if req.tags is not None:
            con.execute("DELETE FROM post_tags WHERE post_id = ?", (post_id,))
            for tg in _normalize_tags(req.tags):
                con.execute(
                    "INSERT INTO post_tags (post_id, tag) VALUES (?, ?) ON CONFLICT DO NOTHING",
                    (post_id, tg),
                )
        con.commit()
        updated = _fetch_post_row(con, post_id)
        return _serialize_posts(con, [updated], user)[0]


@app.delete("/api/posts/{post_id}")
def api_delete_post(post_id: str, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        row = _fetch_post_row(con, post_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy bài viết.")
        if str(row["author_id"]) != user.id and user.role != "admin":
            raise HTTPException(status_code=403, detail="Bạn chỉ có thể xóa bài viết của chính mình.")
        con.execute("UPDATE posts SET status = 'deleted', updated_at = datetime('now') WHERE id = ?", (post_id,))
        con.commit()
    return {"ok": True, "id": post_id}


@app.post("/api/posts/{post_id}/like")
def api_like_post(post_id: str, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        row = _fetch_post_row(con, post_id)
        if row is None or not _can_view_post(row, user):
            raise HTTPException(status_code=404, detail="Không tìm thấy bài viết.")
        cur = con.execute(
            "INSERT INTO post_likes (user_id, post_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
            (user.id, post_id),
        )
        if cur.rowcount > 0:
            con.execute("UPDATE posts SET likes_count = likes_count + 1 WHERE id = ?", (post_id,))
        likes = int(con.execute("SELECT likes_count FROM posts WHERE id = ?", (post_id,)).fetchone()[0])
        con.commit()
    return {"ok": True, "id": post_id, "liked": True, "likes_count": likes}


@app.delete("/api/posts/{post_id}/like")
def api_unlike_post(post_id: str, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        row = _fetch_post_row(con, post_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy bài viết.")
        cur = con.execute(
            "DELETE FROM post_likes WHERE user_id = ? AND post_id = ?",
            (user.id, post_id),
        )
        if cur.rowcount > 0:
            con.execute("UPDATE posts SET likes_count = MAX(0, likes_count - 1) WHERE id = ?", (post_id,))
        likes = int(con.execute("SELECT likes_count FROM posts WHERE id = ?", (post_id,)).fetchone()[0])
        con.commit()
    return {"ok": True, "id": post_id, "liked": False, "likes_count": likes}


@app.post("/api/posts/{post_id}/save")
def api_save_post(post_id: str, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        row = _fetch_post_row(con, post_id)
        if row is None or not _can_view_post(row, user):
            raise HTTPException(status_code=404, detail="Không tìm thấy bài viết.")
        cur = con.execute(
            "INSERT INTO saved_posts (user_id, post_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
            (user.id, post_id),
        )
        if cur.rowcount > 0:
            con.execute("UPDATE posts SET saves_count = saves_count + 1 WHERE id = ?", (post_id,))
        saves = int(con.execute("SELECT saves_count FROM posts WHERE id = ?", (post_id,)).fetchone()[0])
        con.commit()
    return {"ok": True, "id": post_id, "saved": True, "saves_count": saves}


@app.delete("/api/posts/{post_id}/save")
def api_unsave_post(post_id: str, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        row = _fetch_post_row(con, post_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy bài viết.")
        cur = con.execute(
            "DELETE FROM saved_posts WHERE user_id = ? AND post_id = ?",
            (user.id, post_id),
        )
        if cur.rowcount > 0:
            con.execute("UPDATE posts SET saves_count = MAX(0, saves_count - 1) WHERE id = ?", (post_id,))
        saves = int(con.execute("SELECT saves_count FROM posts WHERE id = ?", (post_id,)).fetchone()[0])
        con.commit()
    return {"ok": True, "id": post_id, "saved": False, "saves_count": saves}


@app.get("/api/posts/{post_id}/comments")
def api_list_post_comments(post_id: str, request: Request) -> dict[str, Any]:
    viewer = _optional_auth(request)
    with contextlib.closing(_connect_db()) as con:
        row = _fetch_post_row(con, post_id)
        if row is None or not _can_view_post(row, viewer):
            raise HTTPException(status_code=404, detail="Không tìm thấy bài viết.")
        comments = _fetch_post_comments(con, post_id, str(row["author_id"]), viewer)
    return {"items": comments}


@app.post("/api/posts/{post_id}/comments", status_code=201)
def api_create_post_comment(
    post_id: str,
    req: PostCommentCreateRequest,
    request: Request,
) -> dict[str, Any]:
    user = _require_auth(request)
    content = req.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="Nội dung bình luận không được để trống.")
    parent_id = req.parent_id.strip() if req.parent_id and req.parent_id.strip() else None
    comment_id = f"cmt-{secrets.token_hex(6)}"

    with contextlib.closing(_connect_db()) as con:
        row = _fetch_post_row(con, post_id)
        if row is None or not _can_view_post(row, user):
            raise HTTPException(status_code=404, detail="Không tìm thấy bài viết.")
        if parent_id is not None:
            prow = con.execute(
                "SELECT id FROM post_comments WHERE id = ? AND post_id = ? AND status = 'visible'",
                (parent_id, post_id),
            ).fetchone()
            if prow is None:
                raise HTTPException(status_code=404, detail="Không tìm thấy bình luận gốc để trả lời.")
        con.execute(
            """
            INSERT INTO post_comments (id, post_id, author_id, parent_id, content, status)
            VALUES (?, ?, ?, ?, ?, 'visible')
            """,
            (comment_id, post_id, user.id, parent_id, content),
        )
        con.execute("UPDATE posts SET comments_count = comments_count + 1 WHERE id = ?", (post_id,))
        comments_count = int(
            con.execute("SELECT comments_count FROM posts WHERE id = ?", (post_id,)).fetchone()[0]
        )
        c_row = con.execute(
            """
            SELECT c.id, c.post_id, c.author_id, c.parent_id, c.content, c.created_at, c.updated_at,
                   u.username, u.display_name, u.avatar_url
            FROM post_comments c
            JOIN users u ON u.id = c.author_id
            WHERE c.id = ?
            """,
            (comment_id,),
        ).fetchone()
        post_author_id = str(row["author_id"])
        post_title = str(row["title"])
        con.commit()

    if post_author_id != user.id:
        _create_notification(
            user_id=post_author_id,
            ntype="community",
            title=f"@{user.username} đã bình luận bài viết của bạn",
            body=post_title[:120],
            target_type="post",
            target_id=post_id,
        )

    return {
        "comment": {
            "id": str(c_row["id"]),
            "post_id": str(c_row["post_id"]),
            "parent_id": str(c_row["parent_id"]) if c_row["parent_id"] else None,
            "content": str(c_row["content"]),
            "author": {
                "id": str(c_row["author_id"]),
                "username": str(c_row["username"]),
                "display_name": str(c_row["display_name"]),
                "avatar_url": c_row["avatar_url"] or None,
            },
            "can_delete": True,
            "created_at": str(c_row["created_at"]),
            "updated_at": str(c_row["updated_at"]),
        },
        "comments_count": comments_count,
    }


@app.delete("/api/posts/{post_id}/comments/{comment_id}")
def api_delete_post_comment(post_id: str, comment_id: str, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        post = _fetch_post_row(con, post_id)
        if post is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy bài viết.")
        c_row = con.execute(
            "SELECT id, author_id FROM post_comments WHERE id = ? AND post_id = ? AND status = 'visible'",
            (comment_id, post_id),
        ).fetchone()
        if c_row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy bình luận.")
        if (
            str(c_row["author_id"]) != user.id
            and str(post["author_id"]) != user.id
            and user.role != "admin"
        ):
            raise HTTPException(status_code=403, detail="Bạn không có quyền xóa bình luận này.")
        con.execute(
            "UPDATE post_comments SET status = 'deleted', updated_at = datetime('now') WHERE id = ?",
            (comment_id,),
        )
        con.execute("UPDATE posts SET comments_count = MAX(0, comments_count - 1) WHERE id = ?", (post_id,))
        comments_count = int(
            con.execute("SELECT comments_count FROM posts WHERE id = ?", (post_id,)).fetchone()[0]
        )
        con.commit()
    return {"ok": True, "id": comment_id, "comments_count": comments_count}


@app.get("/api/settings")
def api_get_settings(request: Request) -> dict[str, Any]:
    """Return persisted preferences for the authenticated user."""
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        row = con.execute(
            "SELECT theme, default_lang, default_dry_run FROM user_settings WHERE user_id = ?",
            (user.id,),
        ).fetchone()
    if row is None:
        return {"theme": "light", "default_lang": "vi", "default_dry_run": True}
    return {
        "theme": row["theme"] if row["theme"] in ("light", "dark") else "light",
        "default_lang": row["default_lang"] if row["default_lang"] in ("vi", "en", "zh") else "vi",
        "default_dry_run": bool(row["default_dry_run"]),
    }


@app.put("/api/settings")
def api_update_settings(req: UserSettingsRequest, request: Request) -> dict[str, Any]:
    """Persist user preferences (theme, default_lang, default_dry_run) to SQLite."""
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        con.execute(
            """
            INSERT INTO user_settings (user_id, theme, default_lang, default_dry_run, updated_at)
            VALUES (?, ?, ?, ?, datetime('now'))
            ON CONFLICT(user_id) DO UPDATE SET
                theme = excluded.theme,
                default_lang = excluded.default_lang,
                default_dry_run = excluded.default_dry_run,
                updated_at = datetime('now')
            """,
            (user.id, req.theme, req.default_lang, 1 if req.default_dry_run else 0),
        )
        con.commit()
    return {
        "theme": req.theme,
        "default_lang": req.default_lang,
        "default_dry_run": req.default_dry_run,
    }


@app.get("/api/presets")
def api_list_cleaning_presets() -> dict[str, Any]:
    """Return public cleaning presets stored in SQLite."""
    with contextlib.closing(_connect_db()) as con:
        rows = con.execute(
            """
            SELECT id, title, tag, phash_threshold, dhash_threshold,
                   near_mode, hash_algo, min_size, yolo_enabled, charts_enabled
            FROM cleaning_presets
            WHERE is_public = 1
            ORDER BY sort_order ASC, created_at ASC
            """
        ).fetchall()
    return {
        "items": [
            {
                "id": r["id"],
                "title": r["title"],
                "tag": r["tag"],
                "phash_threshold": int(r["phash_threshold"]),
                "dhash_threshold": int(r["dhash_threshold"]),
                "near_mode": r["near_mode"],
                "hash_algo": r["hash_algo"],
                "min_size": int(r["min_size"]),
                "yolo": bool(r["yolo_enabled"]),
                "charts": bool(r["charts_enabled"]),
            }
            for r in rows
        ]
    }


@app.get("/api/saved-datasets")
def api_list_saved_datasets(request: Request) -> dict[str, Any]:
    """Return datasets bookmarked by the authenticated user."""
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        rows = con.execute(
            """
            SELECT d.id, d.title, d.format, d.author, d.version,
                   d.samples_count, d.report_path, s.saved_at
            FROM saved_datasets s
            JOIN datasets d ON d.id = s.dataset_id
            LEFT JOIN dataset_access da ON da.dataset_id = d.id AND da.user_id = ?
            WHERE s.user_id = ?
              AND (d.visibility = 'public' OR d.owner_id = ? OR da.user_id IS NOT NULL)
            ORDER BY s.saved_at DESC
            """,
            (user.id, user.id, user.id),
        ).fetchall()
    return {
        "items": [
            {
                "id": r["id"],
                "title": r["title"],
                "subtitle": f"{r['format']} · {int(r['samples_count']):,} ảnh · {r['author']}".replace(",", "."),
                "reportPath": r["report_path"],
                "savedAt": r["saved_at"],
            }
            for r in rows
        ]
    }


@app.post("/api/saved-datasets/{dataset_id}", status_code=201)
def api_save_dataset(dataset_id: str, request: Request) -> dict[str, Any]:
    """Bookmark an accessible dataset in SQLite."""
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        ds = con.execute(
            """
            SELECT d.id
            FROM datasets d
            LEFT JOIN dataset_access da ON da.dataset_id = d.id AND da.user_id = ?
            WHERE d.id = ?
              AND (d.visibility = 'public' OR d.owner_id = ? OR da.user_id IS NOT NULL)
            """,
            (user.id, dataset_id, user.id),
        ).fetchone()
        if ds is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy dataset hoặc không có quyền truy cập.")
        con.execute(
            """
            INSERT INTO saved_datasets (user_id, dataset_id, saved_at)
            VALUES (?, ?, datetime('now'))
            ON CONFLICT(user_id, dataset_id) DO NOTHING
            """,
            (user.id, dataset_id),
        )
        con.commit()
    return {"ok": True, "id": dataset_id}


@app.delete("/api/saved-datasets/{dataset_id}")
def api_unsave_dataset(dataset_id: str, request: Request) -> dict[str, Any]:
    """Remove a dataset bookmark for the authenticated user."""
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        con.execute(
            "DELETE FROM saved_datasets WHERE user_id = ? AND dataset_id = ?",
            (user.id, dataset_id),
        )
        con.commit()
    return {"ok": True, "id": dataset_id}


def _create_notification(
    *,
    user_id: str,
    ntype: str,
    title: str,
    body: str = "",
    target_type: str | None = None,
    target_id: str | None = None,
) -> None:
    """Persist a user notification safely (best-effort helper)."""
    try:
        with contextlib.closing(_connect_db()) as con:
            con.execute(
                """
                INSERT INTO notifications (id, user_id, type, title, body, target_type, target_id, is_read)
                VALUES (?, ?, ?, ?, ?, ?, ?, 0)
                """,
                (f"ntf-{secrets.token_hex(6)}", user_id, ntype, title, body, target_type, target_id),
            )
            con.commit()
    except Exception:  # noqa: BLE001
        pass


@app.get("/api/notifications")
def api_list_notifications(
    request: Request,
    limit: int = Query(default=20, ge=1, le=50),
) -> dict[str, Any]:
    """Return latest notifications and unread count for the authenticated user."""
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        rows = con.execute(
            """
            SELECT id, type, title, body, target_type, target_id, is_read, created_at
            FROM notifications
            WHERE user_id = ?
            ORDER BY created_at DESC, rowid DESC
            LIMIT ?
            """,
            (user.id, limit),
        ).fetchall()
        unread = int(
            con.execute(
                "SELECT COUNT(*) FROM notifications WHERE user_id = ? AND is_read = 0",
                (user.id,),
            ).fetchone()[0]
        )
    return {
        "items": [
            {
                "id": r["id"],
                "type": r["type"],
                "title": r["title"],
                "body": r["body"],
                "target_type": r["target_type"],
                "target_id": r["target_id"],
                "is_read": bool(r["is_read"]),
                "created_at": r["created_at"],
            }
            for r in rows
        ],
        "unread_count": unread,
    }


@app.patch("/api/notifications/{notif_id}/read")
def api_mark_notification_read(notif_id: str, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        cur = con.execute(
            "UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?",
            (notif_id, user.id),
        )
        con.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Không tìm thấy thông báo.")
    return {"ok": True, "id": notif_id}


@app.post("/api/notifications/read-all")
def api_mark_all_notifications_read(request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        con.execute("UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0", (user.id,))
        con.commit()
    return {"ok": True}


class DatasetVisibilityRequest(BaseModel):
    visibility: Literal["private", "public"]


@app.get("/api/datasets/mine")
def api_my_datasets(request: Request) -> dict[str, Any]:
    """Return datasets owned by or shared with the authenticated user."""
    user = _require_auth(request)
    sql = """
        SELECT d.id, d.title, d.description, d.thumbnail_url, d.thumbnail_gradient,
               d.samples_count, d.size_bytes, d.format, d.author, d.version,
               d.updated_at, d.license, d.is_labeled, d.missing_rate, d.quality_score,
               d.downloads_count, d.stars_count, d.notebooks_count,
               d.source_path, d.report_path, d.visibility,
               CASE WHEN d.owner_id = ? THEN 'owner' ELSE COALESCE(da.access_level, 'viewer') END AS access_level,
               COALESCE(GROUP_CONCAT(t.tag, '||'), '') AS tags_joined
        FROM datasets d
        LEFT JOIN dataset_tags t ON t.dataset_id = d.id
        LEFT JOIN dataset_access da ON da.dataset_id = d.id AND da.user_id = ?
        WHERE d.owner_id = ? OR da.user_id IS NOT NULL
        GROUP BY d.id
        ORDER BY d.updated_at DESC, d.id DESC
    """
    with contextlib.closing(_connect_db()) as con:
        rows = con.execute(sql, (user.id, user.id, user.id)).fetchall()

    items = [
        {
            "id": r["id"],
            "title": r["title"],
            "description": r["description"],
            "thumbnailUrl": r["thumbnail_url"] or None,
            "thumbnailGradient": r["thumbnail_gradient"] or "from-orange-500 via-orange-400 to-amber-200",
            "samplesCount": f"{int(r['samples_count']):,}".replace(",", ".") + " ảnh",
            "sizeLabel": _format_bytes(int(r["size_bytes"])),
            "format": r["format"],
            "tags": [t for t in str(r["tags_joined"]).split("||") if t],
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
            "reportPath": r["report_path"],
            "visibility": r["visibility"] if r["visibility"] in ("private", "public") else "private",
            "accessLevel": r["access_level"],
        }
        for r in rows
    ]
    return {"items": items}


class DatasetCreateRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=160)
    description: str = Field(default="", max_length=1000)
    format: Literal["YOLO", "COCO", "Classification", "CSV", "Parquet", "JSON"] = "YOLO"
    version: str = Field(default="v1.0", max_length=32)
    license: str = Field(default="Nội bộ", max_length=64)
    visibility: Literal["private", "public"] = "private"
    samples_count: int = Field(default=0, ge=0, le=100_000_000)
    size_bytes: int = Field(default=0, ge=0)
    is_labeled: bool = False
    tags: list[str] = Field(default_factory=list, max_length=5)


class DatasetUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=1000)
    format: Literal["YOLO", "COCO", "Classification", "CSV", "Parquet", "JSON"] | None = None
    version: str | None = Field(default=None, max_length=32)
    license: str | None = Field(default=None, max_length=64)
    visibility: Literal["private", "public"] | None = None
    samples_count: int | None = Field(default=None, ge=0, le=100_000_000)
    size_bytes: int | None = Field(default=None, ge=0)
    is_labeled: bool | None = None
    tags: list[str] | None = Field(default=None, max_length=5)


def _ensure_user_profile_row(con: sqlite3.Connection, user_id: str) -> None:
    con.execute(
        "INSERT INTO user_profiles (user_id) VALUES (?) ON CONFLICT(user_id) DO NOTHING",
        (user_id,),
    )


def _format_dataset_row(r: sqlite3.Row, access_level: str) -> dict[str, Any]:
    return {
        "id": r["id"],
        "title": r["title"],
        "description": r["description"],
        "thumbnailUrl": r["thumbnail_url"] or None,
        "thumbnailGradient": r["thumbnail_gradient"] or "from-orange-500 via-orange-400 to-amber-200",
        "samplesCount": f"{int(r['samples_count']):,}".replace(",", ".") + " ảnh",
        "sizeLabel": _format_bytes(int(r["size_bytes"])),
        "format": r["format"],
        "tags": [tg for tg in str(r["tags_joined"]).split("||") if tg],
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
        "reportPath": r["report_path"],
        "visibility": r["visibility"] if r["visibility"] in ("private", "public") else "private",
        "accessLevel": access_level,
    }


def _fetch_dataset_with_tags(con: sqlite3.Connection, dataset_id: str) -> sqlite3.Row | None:
    return con.execute(
        """
        SELECT d.id, d.owner_id, d.title, d.description, d.thumbnail_url, d.thumbnail_gradient,
               d.samples_count, d.size_bytes, d.format, d.author, d.version,
               d.updated_at, d.license, d.is_labeled, d.missing_rate, d.quality_score,
               d.downloads_count, d.stars_count, d.notebooks_count,
               d.report_path, d.visibility,
               COALESCE(GROUP_CONCAT(t.tag, '||'), '') AS tags_joined
        FROM datasets d
        LEFT JOIN dataset_tags t ON t.dataset_id = d.id
        WHERE d.id = ?
        GROUP BY d.id
        """,
        (dataset_id,),
    ).fetchone()


@app.post("/api/datasets", status_code=201)
def api_create_dataset(req: DatasetCreateRequest, request: Request) -> dict[str, Any]:
    """Create a dataset metadata record owned by the current user."""
    user = _require_auth(request)
    title = req.title.strip()
    if len(title) < 2:
        raise HTTPException(status_code=400, detail="Tên dataset tối thiểu 2 ký tự.")
    fmt_tag_map = {
        "YOLO": "YL",
        "COCO": "CC",
        "Classification": "CL",
        "CSV": "CS",
        "Parquet": "CS",
        "JSON": "CS",
    }
    ds_id = generate_id("DS", fmt_tag_map.get(req.format, "YL"))
    tags = _normalize_tags(req.tags)
    with contextlib.closing(_connect_db()) as con:
        con.execute(
            """
            INSERT INTO datasets (
                id, owner_id, title, description, format, version, license,
                author, visibility, samples_count, size_bytes, is_labeled, source_type
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'device_zip')
            """,
            (
                ds_id,
                user.id,
                title,
                req.description.strip(),
                req.format,
                req.version.strip() or "v1.0",
                req.license.strip() or "Nội bộ",
                user.username,
                req.visibility,
                req.samples_count,
                req.size_bytes,
                1 if req.is_labeled else 0,
            ),
        )
        for tg in tags:
            con.execute(
                "INSERT INTO dataset_tags (dataset_id, tag) VALUES (?, ?) ON CONFLICT DO NOTHING",
                (ds_id, tg),
            )
        _ensure_user_profile_row(con, user.id)
        con.execute(
            "UPDATE user_profiles SET datasets_count = datasets_count + 1, updated_at = datetime('now') WHERE user_id = ?",
            (user.id,),
        )
        con.execute(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?, ?, 'dataset:create', 'dataset', ?, ?)",
            (f"aud-{secrets.token_hex(6)}", user.id, ds_id, json.dumps({"title": title, "visibility": req.visibility})),
        )
        con.commit()
        row = _fetch_dataset_with_tags(con, ds_id)
    return _format_dataset_row(row, "owner")


@app.put("/api/datasets/{dataset_id}")
def api_update_dataset(dataset_id: str, req: DatasetUpdateRequest, request: Request) -> dict[str, Any]:
    """Update metadata and tags for a dataset (owner or admin only)."""
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        row = _fetch_dataset_with_tags(con, dataset_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy dataset.")
        if row["owner_id"] != user.id and user.role != "admin":
            raise HTTPException(status_code=403, detail="Bạn chỉ có thể chỉnh sửa dataset của chính mình.")
        title = req.title.strip() if req.title is not None else str(row["title"])
        if len(title) < 2:
            raise HTTPException(status_code=400, detail="Tên dataset tối thiểu 2 ký tự.")
        con.execute(
            """
            UPDATE datasets
            SET title = ?, description = ?, format = ?, version = ?, license = ?,
                visibility = ?, samples_count = ?, size_bytes = ?, is_labeled = ?,
                updated_at = datetime('now')
            WHERE id = ?
            """,
            (
                title,
                req.description.strip() if req.description is not None else str(row["description"]),
                req.format if req.format is not None else str(row["format"]),
                (req.version.strip() or "v1.0") if req.version is not None else str(row["version"]),
                (req.license.strip() or "Nội bộ") if req.license is not None else str(row["license"]),
                req.visibility if req.visibility is not None else str(row["visibility"]),
                req.samples_count if req.samples_count is not None else int(row["samples_count"]),
                req.size_bytes if req.size_bytes is not None else int(row["size_bytes"]),
                (1 if req.is_labeled else 0) if req.is_labeled is not None else int(row["is_labeled"]),
                dataset_id,
            ),
        )
        if req.tags is not None:
            con.execute("DELETE FROM dataset_tags WHERE dataset_id = ?", (dataset_id,))
            for tg in _normalize_tags(req.tags):
                con.execute(
                    "INSERT INTO dataset_tags (dataset_id, tag) VALUES (?, ?) ON CONFLICT DO NOTHING",
                    (dataset_id, tg),
                )
        con.execute(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?, ?, 'dataset:update', 'dataset', ?, ?)",
            (f"aud-{secrets.token_hex(6)}", user.id, dataset_id, json.dumps({"title": title})),
        )
        con.commit()
        updated = _fetch_dataset_with_tags(con, dataset_id)
        access = "owner" if updated["owner_id"] == user.id else "editor"
    return _format_dataset_row(updated, access)


@app.delete("/api/datasets/{dataset_id}")
def api_delete_dataset(dataset_id: str, request: Request) -> dict[str, Any]:
    """Delete a dataset metadata record (owner or admin only)."""
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        row = con.execute("SELECT id, owner_id FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy dataset.")
        if row["owner_id"] != user.id and user.role != "admin":
            raise HTTPException(status_code=403, detail="Bạn chỉ có thể xóa dataset của chính mình.")
        owner_id = row["owner_id"]
        con.execute("DELETE FROM datasets WHERE id = ?", (dataset_id,))
        if owner_id:
            con.execute(
                "UPDATE user_profiles SET datasets_count = MAX(0, datasets_count - 1), updated_at = datetime('now') WHERE user_id = ?",
                (owner_id,),
            )
        con.execute(
            "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json) VALUES (?, ?, 'dataset:delete', 'dataset', ?, '{}')",
            (f"aud-{secrets.token_hex(6)}", user.id, dataset_id),
        )
        con.commit()
    return {"ok": True, "id": dataset_id}


@app.patch("/api/datasets/{dataset_id}/visibility")
def api_update_dataset_visibility(
    dataset_id: str,
    req: DatasetVisibilityRequest,
    request: Request,
) -> dict[str, Any]:
    """Toggle a personal dataset between private and public (owner or admin only)."""
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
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
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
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
    user = _require_auth(request)
    ident = req.identifier.strip().lower()
    with contextlib.closing(_connect_db()) as con:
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
                f"aud-{secrets.token_hex(6)}",
                user.id,
                dataset_id,
                json.dumps({"target_user_id": target["id"], "access_level": req.access_level}),
            ),
        )
        con.commit()
    _create_notification(
        user_id=target["id"],
        ntype="community",
        title="Bạn được chia sẻ một dataset",
        body=f"@{user.username} đã cấp quyền {req.access_level} cho bạn.",
        target_type="dataset",
        target_id=dataset_id,
    )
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
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        ds = con.execute("SELECT id, owner_id FROM datasets WHERE id = ?", (dataset_id,)).fetchone()
        if ds is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy dataset.")
        if ds["owner_id"] != user.id and user.role != "admin":
            raise HTTPException(status_code=403, detail="Chỉ chủ sở hữu mới có thể thu hồi quyền chia sẻ.")

        cur = con.execute(
            "DELETE FROM dataset_access WHERE dataset_id = ? AND user_id = ?",
            (dataset_id, target_user_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Người dùng này không có trong danh sách chia sẻ.")
        con.execute(
            """
            INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json)
            VALUES (?, ?, 'dataset:unshare', 'dataset', ?, ?)
            """,
            (
                f"aud-{secrets.token_hex(6)}",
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
def api_auth_register(req: RegisterRequest, response: Response) -> dict[str, Any]:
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
    _set_session_cookie(response, token)
    return {"token": token, "user": asdict(user)}


@app.post("/api/auth/login")
def api_auth_login(req: LoginRequest, response: Response) -> dict[str, Any]:
    try:
        token, user = _auth_repo.login(identifier=req.identifier, password=req.password)
    except AuthError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    _set_session_cookie(response, token)
    return {"token": token, "user": asdict(user)}


@app.post("/api/auth/logout")
def api_auth_logout(request: Request, response: Response) -> dict[str, Any]:
    _auth_repo.logout(_extract_token(request))
    _clear_session_cookie(response)
    return {"ok": True}


@app.get("/api/auth/me")
def api_auth_me(request: Request) -> dict[str, Any]:
    user = _optional_auth(request)
    if user is None:
        raise HTTPException(status_code=401, detail="Phiên đăng nhập không hợp lệ hoặc đã hết hạn.")
    return asdict(user)


@app.get("/api/profiles/{user_id}")
def api_get_profile(user_id: str, request: Request) -> dict[str, Any]:
    viewer = _optional_auth(request)
    try:
        profile = _profile_service.get_profile(user_id)
    except ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    payload = asdict(profile)
    # Hide personal email from non-owners
    if viewer is None or (viewer.id != user_id and viewer.role != "admin"):
        payload["email"] = ""
    is_following = False
    if viewer is not None and viewer.id != user_id:
        with contextlib.closing(_connect_db()) as con:
            is_following = (
                con.execute(
                    "SELECT 1 FROM user_follows WHERE follower_id = ? AND followee_id = ?",
                    (viewer.id, user_id),
                ).fetchone()
                is not None
            )
    payload["is_following"] = is_following
    return payload


def _validate_http_url(raw_url: str, *, field_label: str = "URL") -> str:
    url = raw_url.strip()
    if not (url.startswith("https://") or url.startswith("http://")) or len(url) > 300:
        raise HTTPException(
            status_code=400,
            detail=f"{field_label} phải bắt đầu bằng http:// hoặc https:// (tối đa 300 ký tự).",
        )
    return url


def _assert_profile_owner(user: Any, user_id: str) -> None:
    if user.id != user_id and user.role != "admin":
        raise HTTPException(status_code=403, detail="Bạn chỉ có thể chỉnh sửa hồ sơ của chính mình.")


@app.post("/api/profiles/{target_user_id}/follow")
def api_follow_user(target_user_id: str, request: Request) -> dict[str, Any]:
    viewer = _require_auth(request)
    if viewer.id == target_user_id:
        raise HTTPException(status_code=400, detail="Không thể tự theo dõi chính mình.")
    with contextlib.closing(_connect_db()) as con:
        target = con.execute(
            "SELECT id, username FROM users WHERE id = ? AND status = 'active'",
            (target_user_id,),
        ).fetchone()
        if target is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy người dùng.")
        cur = con.execute(
            "INSERT INTO user_follows (follower_id, followee_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
            (viewer.id, target_user_id),
        )
        inserted = cur.rowcount > 0
        if inserted:
            _ensure_user_profile_row(con, viewer.id)
            _ensure_user_profile_row(con, target_user_id)
            con.execute(
                "UPDATE user_profiles SET following_count = following_count + 1, updated_at = datetime('now') WHERE user_id = ?",
                (viewer.id,),
            )
            con.execute(
                "UPDATE user_profiles SET followers_count = followers_count + 1, updated_at = datetime('now') WHERE user_id = ?",
                (target_user_id,),
            )
        cnt_row = con.execute(
            "SELECT COALESCE(followers_count, 0) AS fc FROM user_profiles WHERE user_id = ?",
            (target_user_id,),
        ).fetchone()
        followers_count = int(cnt_row["fc"]) if cnt_row is not None else 0
        con.commit()
    if inserted:
        _create_notification(
            user_id=target_user_id,
            ntype="community",
            title=f"@{viewer.username} đã theo dõi bạn",
            body=f"{viewer.display_name} bắt đầu theo dõi hồ sơ của bạn.",
            target_type="profile",
            target_id=viewer.id,
        )
    return {"ok": True, "is_following": True, "followers_count": followers_count}


@app.delete("/api/profiles/{target_user_id}/follow")
def api_unfollow_user(target_user_id: str, request: Request) -> dict[str, Any]:
    viewer = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        cur = con.execute(
            "DELETE FROM user_follows WHERE follower_id = ? AND followee_id = ?",
            (viewer.id, target_user_id),
        )
        if cur.rowcount > 0:
            con.execute(
                "UPDATE user_profiles SET following_count = MAX(0, following_count - 1), updated_at = datetime('now') WHERE user_id = ?",
                (viewer.id,),
            )
            con.execute(
                "UPDATE user_profiles SET followers_count = MAX(0, followers_count - 1), updated_at = datetime('now') WHERE user_id = ?",
                (target_user_id,),
            )
        cnt_row = con.execute(
            "SELECT COALESCE(followers_count, 0) AS fc FROM user_profiles WHERE user_id = ?",
            (target_user_id,),
        ).fetchone()
        followers_count = int(cnt_row["fc"]) if cnt_row is not None else 0
        con.commit()
    return {"ok": True, "is_following": False, "followers_count": followers_count}


@app.get("/api/profiles/{user_id}/followers")
def api_list_followers(user_id: str, limit: int = Query(default=30, ge=1, le=100)) -> dict[str, Any]:
    with contextlib.closing(_connect_db()) as con:
        rows = con.execute(
            """
            SELECT u.id, u.username, u.display_name, u.avatar_url, f.created_at
            FROM user_follows f
            JOIN users u ON u.id = f.follower_id
            WHERE f.followee_id = ? AND u.status = 'active'
            ORDER BY f.created_at DESC
            LIMIT ?
            """,
            (user_id, limit),
        ).fetchall()
    return {
        "items": [
            {
                "id": str(r["id"]),
                "username": str(r["username"]),
                "display_name": str(r["display_name"]),
                "avatar_url": r["avatar_url"] or None,
                "created_at": str(r["created_at"]),
            }
            for r in rows
        ]
    }


@app.get("/api/profiles/{user_id}/following")
def api_list_following(user_id: str, limit: int = Query(default=30, ge=1, le=100)) -> dict[str, Any]:
    with contextlib.closing(_connect_db()) as con:
        rows = con.execute(
            """
            SELECT u.id, u.username, u.display_name, u.avatar_url, f.created_at
            FROM user_follows f
            JOIN users u ON u.id = f.followee_id
            WHERE f.follower_id = ? AND u.status = 'active'
            ORDER BY f.created_at DESC
            LIMIT ?
            """,
            (user_id, limit),
        ).fetchall()
    return {
        "items": [
            {
                "id": str(r["id"]),
                "username": str(r["username"]),
                "display_name": str(r["display_name"]),
                "avatar_url": r["avatar_url"] or None,
                "created_at": str(r["created_at"]),
            }
            for r in rows
        ]
    }


_SAFE_DOT_COLORS = {
    "bg-orange-500",
    "bg-amber-500",
    "bg-emerald-500",
    "bg-sky-500",
    "bg-rose-500",
    "bg-slate-500",
}


class PinnedItemRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)
    description: str = Field(default="", max_length=400)
    visibility: Literal["Public", "Internal", "Private"] = "Public"
    forked_from: str | None = Field(default=None, max_length=120)
    tag_label: str = Field(default="YOLO", max_length=40)
    dot_color: str = Field(default="bg-orange-500", max_length=32)
    target_url: str | None = Field(default=None, max_length=300)
    dataset_id: str | None = Field(default=None, max_length=64)


class SocialLinkCreateRequest(BaseModel):
    platform: Literal["github", "orcid", "facebook", "linkedin", "scholar", "kaggle", "website"] = "website"
    label: str = Field(..., min_length=1, max_length=80)
    url: str = Field(..., min_length=8, max_length=300)


class SkillCreateRequest(BaseModel):
    skill: str = Field(..., min_length=1, max_length=40)


@app.post("/api/profiles/{user_id}/pinned", status_code=201)
def api_add_pinned_item(user_id: str, req: PinnedItemRequest, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    _assert_profile_owner(user, user_id)
    title = req.title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="Tên mục ghim không được để trống.")
    dot_color = req.dot_color if req.dot_color in _SAFE_DOT_COLORS else "bg-orange-500"
    target_url = _validate_http_url(req.target_url, field_label="Đường dẫn") if req.target_url and req.target_url.strip() else None
    item_id = f"pin-{secrets.token_hex(6)}"
    with contextlib.closing(_connect_db()) as con:
        cnt = int(con.execute("SELECT COUNT(*) FROM user_pinned_items WHERE user_id = ?", (user_id,)).fetchone()[0])
        if cnt >= 6:
            raise HTTPException(status_code=400, detail="Chỉ có thể ghim tối đa 6 mục trên hồ sơ.")
        if req.dataset_id and req.dataset_id.strip() and not _can_view_dataset(con, req.dataset_id.strip(), user):
            raise HTTPException(status_code=404, detail="Không tìm thấy dataset để ghim.")
        con.execute(
            """
            INSERT INTO user_pinned_items (
                id, user_id, dataset_id, title, description, visibility,
                forked_from, tag_label, dot_color, target_url, sort_order
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item_id,
                user_id,
                req.dataset_id.strip() if req.dataset_id and req.dataset_id.strip() else None,
                title,
                req.description.strip(),
                req.visibility,
                req.forked_from.strip() if req.forked_from and req.forked_from.strip() else None,
                req.tag_label.strip() or "YOLO",
                dot_color,
                target_url,
                cnt,
            ),
        )
        con.commit()
    return {
        "id": item_id,
        "title": title,
        "description": req.description.strip(),
        "visibility": req.visibility,
        "forked_from": req.forked_from.strip() if req.forked_from and req.forked_from.strip() else None,
        "tag_label": req.tag_label.strip() or "YOLO",
        "dot_color": dot_color,
    }


@app.put("/api/profiles/{user_id}/pinned/{item_id}")
def api_update_pinned_item(user_id: str, item_id: str, req: PinnedItemRequest, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    _assert_profile_owner(user, user_id)
    title = req.title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="Tên mục ghim không được để trống.")
    dot_color = req.dot_color if req.dot_color in _SAFE_DOT_COLORS else "bg-orange-500"
    target_url = _validate_http_url(req.target_url, field_label="Đường dẫn") if req.target_url and req.target_url.strip() else None
    with contextlib.closing(_connect_db()) as con:
        cur = con.execute(
            """
            UPDATE user_pinned_items
            SET title = ?, description = ?, visibility = ?, forked_from = ?,
                tag_label = ?, dot_color = ?, target_url = ?
            WHERE id = ? AND user_id = ?
            """,
            (
                title,
                req.description.strip(),
                req.visibility,
                req.forked_from.strip() if req.forked_from and req.forked_from.strip() else None,
                req.tag_label.strip() or "YOLO",
                dot_color,
                target_url,
                item_id,
                user_id,
            ),
        )
        con.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Không tìm thấy mục đã ghim.")
    return {
        "id": item_id,
        "title": title,
        "description": req.description.strip(),
        "visibility": req.visibility,
        "forked_from": req.forked_from.strip() if req.forked_from and req.forked_from.strip() else None,
        "tag_label": req.tag_label.strip() or "YOLO",
        "dot_color": dot_color,
    }


@app.delete("/api/profiles/{user_id}/pinned/{item_id}")
def api_delete_pinned_item(user_id: str, item_id: str, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    _assert_profile_owner(user, user_id)
    with contextlib.closing(_connect_db()) as con:
        cur = con.execute(
            "DELETE FROM user_pinned_items WHERE id = ? AND user_id = ?",
            (item_id, user_id),
        )
        con.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Không tìm thấy mục đã ghim.")
    return {"ok": True, "id": item_id}


@app.post("/api/profiles/{user_id}/social-links", status_code=201)
def api_add_social_link(user_id: str, req: SocialLinkCreateRequest, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    _assert_profile_owner(user, user_id)
    label = req.label.strip()
    if not label:
        raise HTTPException(status_code=400, detail="Nhãn liên kết không được để trống.")
    safe_url = _validate_http_url(req.url, field_label="Liên kết")
    link_id = f"lnk-{secrets.token_hex(6)}"
    with contextlib.closing(_connect_db()) as con:
        cnt = int(con.execute("SELECT COUNT(*) FROM user_social_links WHERE user_id = ?", (user_id,)).fetchone()[0])
        if cnt >= 10:
            raise HTTPException(status_code=400, detail="Chỉ có thể thêm tối đa 10 liên kết.")
        con.execute(
            "INSERT INTO user_social_links (id, user_id, platform, label, url, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
            (link_id, user_id, req.platform, label, safe_url, cnt),
        )
        con.commit()
    return {"id": link_id, "platform": req.platform, "label": label, "url": safe_url}


@app.delete("/api/profiles/{user_id}/social-links/{link_id}")
def api_delete_social_link(user_id: str, link_id: str, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    _assert_profile_owner(user, user_id)
    with contextlib.closing(_connect_db()) as con:
        cur = con.execute(
            "DELETE FROM user_social_links WHERE id = ? AND user_id = ?",
            (link_id, user_id),
        )
        con.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Không tìm thấy liên kết.")
    return {"ok": True, "id": link_id}


@app.post("/api/profiles/{user_id}/skills", status_code=201)
def api_add_user_skill(user_id: str, req: SkillCreateRequest, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    _assert_profile_owner(user, user_id)
    skill = req.skill.strip()
    if not skill or len(skill) > 40:
        raise HTTPException(status_code=400, detail="Kỹ năng phải từ 1 đến 40 ký tự.")
    with contextlib.closing(_connect_db()) as con:
        cnt = int(con.execute("SELECT COUNT(*) FROM user_skills WHERE user_id = ?", (user_id,)).fetchone()[0])
        exists = con.execute(
            "SELECT 1 FROM user_skills WHERE user_id = ? AND skill = ?",
            (user_id, skill),
        ).fetchone()
        if exists is None and cnt >= 20:
            raise HTTPException(status_code=400, detail="Chỉ có thể thêm tối đa 20 kỹ năng.")
        con.execute(
            "INSERT INTO user_skills (user_id, skill) VALUES (?, ?) ON CONFLICT DO NOTHING",
            (user_id, skill),
        )
        con.commit()
    return {"ok": True, "skill": skill}


@app.delete("/api/profiles/{user_id}/skills/{skill}")
def api_delete_user_skill(user_id: str, skill: str, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    _assert_profile_owner(user, user_id)
    with contextlib.closing(_connect_db()) as con:
        cur = con.execute(
            "DELETE FROM user_skills WHERE user_id = ? AND skill = ?",
            (user_id, skill),
        )
        con.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Không tìm thấy kỹ năng.")
    return {"ok": True, "skill": skill}


@app.put("/api/profiles/{user_id}")
def api_update_profile(user_id: str, req: UpdateProfileRequest, request: Request) -> dict[str, Any]:
    current_user = _require_auth(request)
    if current_user.id != user_id and current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Bạn chỉ có thể chỉnh sửa hồ sơ của chính mình.")
    # Prevent pointing avatar_url at another user's uploaded file
    if req.avatar_url and req.avatar_url.startswith("/api/avatars/avt_"):
        safe_uid = "".join(c for c in user_id if c.isalnum() or c in "_-")[:32] or "user"
        fname = req.avatar_url.rsplit("/", 1)[-1]
        if not fname.startswith(f"avt_{safe_uid}_") and current_user.role != "admin":
            raise HTTPException(status_code=403, detail="Bạn không thể dùng ảnh đại diện đã tải lên của tài khoản khác.")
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
    except ProfileConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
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
    # Verify profile exists BEFORE writing image file to disk
    try:
        existing = _profile_service.get_profile(user_id)
    except ProfileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    safe_uid = "".join(c for c in user_id if c.isalnum() or c in "_-")[:32] or "user"
    filename = f"avt_{safe_uid}_{secrets.token_hex(6)}{ext}"
    dest = (AVATARS_DIR / filename).resolve()
    if AVATARS_DIR.resolve() not in dest.parents:
        raise HTTPException(status_code=400, detail="Tên tệp không hợp lệ.")
    dest.write_bytes(data)
    avatar_url = f"/api/avatars/{filename}"
    try:
        _profile_service.update_profile(
            user_id,
            display_name=existing.display_name,
            bio=existing.bio,
            location=existing.location,
            email=existing.email,
            avatar_url=avatar_url,
        )
    except Exception:
        dest.unlink(missing_ok=True)
        raise
    # Best-effort cleanup of previous uploaded avatar file
    prev_avt = existing.avatar_url or ""
    if prev_avt.startswith(f"/api/avatars/avt_{safe_uid}_"):
        prev_file = (AVATARS_DIR / prev_avt.rsplit("/", 1)[-1]).resolve()
        if AVATARS_DIR.resolve() in prev_file.parents and prev_file != dest:
            prev_file.unlink(missing_ok=True)
    return {"avatar_url": avatar_url}


@app.get("/api/avatars/{filename}")
def api_get_avatar(filename: str) -> FileResponse:
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Tên tệp không hợp lệ.")
    target = (AVATARS_DIR / filename).resolve()
    if AVATARS_DIR.resolve() not in target.parents or not target.is_file():
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh đại diện.")
    return FileResponse(str(target), headers={"X-Content-Type-Options": "nosniff"})


THUMB_CACHE_DIR = Path(tempfile.gettempdir()) / "vision_cleanse_thumbs"
THUMB_BUCKETS = (128, 256, 320, 512)
THUMB_TTL_SECONDS = 7 * 24 * 3600
_THUMB_LOCK = threading.Lock()


def _thumb_bucket(size: int) -> int:
    for b in THUMB_BUCKETS:
        if size <= b:
            return b
    return THUMB_BUCKETS[-1]


def _index_gallery_items(
    *,
    scan_id: str,
    records: list[dict[str, Any]],
    resolved: list[dict[str, Any]],
    health: dict[str, Any],
    report: dict[str, Any],
) -> int:
    """Batch-insert every discovered image into ``scan_gallery_items`` for 100k+ pagination."""
    removed_info: dict[str, tuple[int, str, str]] = {}
    conflict_group_by_path: dict[str, int] = {}
    kept_group_by_path: dict[str, int] = {}

    for g in resolved:
        gid = int(g["group_id"])
        if g.get("conflict") is not None:
            for k in g["kept"]:
                conflict_group_by_path[str(k["path"])] = gid
        else:
            for k in g["kept"]:
                kept_group_by_path[str(k["path"])] = gid
            for rm in g["removed"]:
                removed_info[str(rm["path"])] = (
                    gid,
                    str(rm.get("kept_path") or ""),
                    str(rm.get("reason") or ""),
                )

    quarantined_map: dict[str, str] = {}
    if not report.get("dry_run") and report.get("manifest"):
        mpath = Path(report["manifest"])
        if mpath.is_file():
            try:
                entries = json.loads(mpath.read_text(encoding="utf-8-sig"))
                if isinstance(entries, list):
                    for e in entries:
                        if isinstance(e, dict) and e.get("image") and e.get("quarantined_to"):
                            quarantined_map[str(e["image"])] = str(e["quarantined_to"])
            except (OSError, json.JSONDecodeError):
                pass

    blank_paths: set[str] = set()
    tiny_paths: set[str] = set()
    corrupt_paths: set[str] = set()
    issue_paths: set[str] = set()
    for f in health.get("findings") or []:
        fp = str(f.get("path") or "")
        if not fp:
            continue
        chk = str(f.get("check") or "")
        sev = str(f.get("severity") or "")
        if chk == "blank":
            blank_paths.add(fp)
        elif chk == "tiny":
            tiny_paths.add(fp)
        elif chk in ("corrupt", "zero_byte"):
            corrupt_paths.add(fp)
        if sev in ("error", "warning"):
            issue_paths.add(fp)

    rows: list[tuple[Any, ...]] = []
    for rec in records:
        orig_path = str(rec["path"])
        actual_path = quarantined_map.get(orig_path, orig_path)
        fname = Path(orig_path).name
        split = str(rec.get("split") or "")
        label = str(rec.get("label") or "")
        is_blank = 1 if (rec.get("blank") or orig_path in blank_paths) else 0
        is_tiny = 1 if orig_path in tiny_paths else 0
        has_issue = 1 if orig_path in issue_paths else 0
        width = int(rec.get("width") or 0)
        height = int(rec.get("height") or 0)
        size_bytes = int(rec.get("size") or 0)

        group_id: int | None = None
        kept_path: str | None = None
        reason = ""
        if "md5" not in rec or orig_path in corrupt_paths:
            status = "corrupt"
            has_issue = 1
        elif orig_path in conflict_group_by_path:
            status = "conflict"
            group_id = conflict_group_by_path[orig_path]
            has_issue = 1
        elif orig_path in removed_info:
            status = "removed"
            group_id, kept_path, reason = removed_info[orig_path]
        else:
            status = "kept"
            group_id = kept_group_by_path.get(orig_path)

        rows.append((
            scan_id, actual_path, fname, split, label, status,
            is_blank, is_tiny, has_issue, width, height, size_bytes,
            group_id, kept_path, reason,
        ))

    if not rows:
        return 0
    chunk_size = 5000
    with contextlib.closing(_connect_db()) as con:
        for i in range(0, len(rows), chunk_size):
            con.executemany(
                """
                INSERT INTO scan_gallery_items (
                    scan_id, path, filename, split, label, status,
                    is_blank, is_tiny, has_issue, width, height, size_bytes,
                    group_id, kept_path, reason
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                rows[i : i + chunk_size],
            )
        con.commit()
    return len(rows)


FEATURE_CACHE_PATH = Path(tempfile.gettempdir()) / "vision_cleanse_cache.db"


_scan_jobs_lock = threading.Lock()
_scan_jobs_cond = threading.Condition(_scan_jobs_lock)
_scan_jobs: dict[str, dict[str, Any]] = {}


def _job_public_snapshot(job: dict[str, Any], *, include_result: bool = True) -> dict[str, Any]:
    snap: dict[str, Any] = {
        "job_id": job["job_id"],
        "name": job["name"],
        "mode": job["mode"],
        "status": job["status"],
        "progress": job["progress"],
        "stage": job["stage"],
        "detail": job["detail"],
        "started_at": job["started_at"],
        "finished_at": job["finished_at"],
        "error": job["error"],
        "version": job["version"],
    }
    if include_result and job.get("result") is not None:
        snap["result"] = job["result"]
    elif job.get("summary") is not None:
        snap["summary"] = job["summary"]
    return snap


def _prune_scan_jobs_locked() -> None:
    if len(_scan_jobs) <= 200:
        return
    removable = [
        (j["created_ts"], jid)
        for jid, j in _scan_jobs.items()
        if j["status"] != "running"
    ]
    removable.sort()
    for _, jid in removable[: max(0, len(_scan_jobs) - 150)]:
        _scan_jobs.pop(jid, None)


def _prepare_scan_params(user: Any, req: ScanRequest) -> dict[str, Any]:
    is_admin = user.role == "admin"
    root_path = _assert_path_in_scope(
        req.root, label="thư mục dataset", user_id=user.id, is_admin=is_admin
    )
    if not root_path.is_dir():
        raise HTTPException(status_code=400, detail=f"Thư mục dataset không tồn tại: {req.root}")
    if not req.splits:
        raise HTTPException(status_code=400, detail="Cần chọn ít nhất một split (train/val/test).")
    for sp in req.splits:
        if not sp or "/" in sp or "\\" in sp or ".." in sp or "\x00" in sp:
            raise HTTPException(status_code=400, detail=f"Tên split không hợp lệ: {sp}")

    report_dir_path = (
        _assert_path_in_scope(
            req.report_dir, label="thư mục báo cáo", user_id=user.id, is_admin=is_admin
        )
        if req.report_dir
        else root_path / "vision_cleanse_report"
    )
    report_dir = str(report_dir_path)
    charts_dir = str(report_dir_path / "charts") if req.charts else None
    coco = (
        str(
            _assert_path_in_scope(
                req.coco_path.strip(), label="file COCO JSON", user_id=user.id, is_admin=is_admin
            )
        )
        if req.coco_path and req.coco_path.strip()
        else None
    )
    qdir = (
        str(
            _assert_path_in_scope(
                req.quarantine_dir.strip(),
                label="thư mục quarantine",
                user_id=user.id,
                is_admin=is_admin,
            )
        )
        if req.quarantine_dir and req.quarantine_dir.strip()
        else str(root_path.parent / f"{root_path.name}_quarantine")
        if req.apply
        else None
    )

    safe_overrides: dict[int, str] | None = None
    if req.keeper_overrides:
        safe_overrides = {}
        for gid, raw_p in req.keeper_overrides.items():
            if gid < 0:
                continue
            validated = _assert_path_in_scope(
                raw_p, label="ảnh giữ lại", user_id=user.id, is_admin=is_admin
            )
            safe_overrides[int(gid)] = str(validated)

    safe_skips: list[str] | None = None
    if req.skip_removals:
        safe_skips = [
            str(
                _assert_path_in_scope(
                    raw_p, label="ảnh bỏ cách ly", user_id=user.id, is_admin=is_admin
                )
            )
            for raw_p in req.skip_removals
        ]

    return {
        "root_path": root_path,
        "report_dir": report_dir,
        "charts_dir": charts_dir,
        "coco": coco,
        "qdir": qdir,
        "safe_overrides": safe_overrides,
        "safe_skips": safe_skips,
    }


def _execute_scan_request(
    user: Any,
    req: ScanRequest,
    params: dict[str, Any],
    on_progress=None,
) -> dict[str, Any]:
    root_path: Path = params["root_path"]
    report_dir: str = params["report_dir"]
    charts_dir: str | None = params["charts_dir"]
    coco: str | None = params["coco"]
    qdir: str | None = params["qdir"]
    safe_overrides: dict[int, str] | None = params["safe_overrides"]
    safe_skips: list[str] | None = params["safe_skips"]

    captured: dict[str, Any] = {}

    def _on_scan_complete(records, resolved, health, final_report):
        captured["records"] = records
        captured["resolved"] = resolved
        captured["health"] = health
        captured["report"] = final_report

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
            keeper_overrides=safe_overrides,
            skip_removals=safe_skips,
            cache_path=FEATURE_CACHE_PATH,
            on_complete=_on_scan_complete,
            on_progress=on_progress,
        )
    except (FileNotFoundError, NotADirectoryError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail="Lỗi trong quá trình phân tích dataset.") from exc

    _register_root(root_path, user.id)
    _register_root(report_dir, user.id)
    state_updates: dict[str, Any] = {"report_dir": report_dir, "root_dir": str(root_path)}
    if "quarantine_dir" in report:
        _register_root(report["quarantine_dir"], user.id)
        state_updates["quarantine_dir"] = report["quarantine_dir"]
    if "manifest" in report:
        state_updates["manifest_path"] = report["manifest"]

    coco_out = (report.get("coco_sync") or {}).get("output")
    if coco_out:
        state_updates["coco_output"] = str(coco_out)

    decorated = _decorate_health(report, req.lang)
    try:
        scan_id = _persist_scan_history(
            user_id=user.id,
            root_path=root_path,
            report_dir=report_dir,
            req=req,
            report=decorated,
        )
        decorated["scan_id"] = scan_id
        state_updates["scan_id"] = scan_id
        if "records" in captured:
            decorated["gallery_indexed"] = _index_gallery_items(
                scan_id=scan_id,
                records=captured["records"],
                resolved=captured["resolved"],
                health=captured["health"],
                report=report,
            )
        _create_notification(
            user_id=user.id,
            ntype="quarantine" if req.apply else "scan",
            title=f"{'Đã cách ly' if req.apply else 'Hoàn tất quét'} {root_path.name}",
            body=f"{decorated['images_found']} ảnh · {decorated['duplicate_groups']} nhóm trùng · {decorated['label_conflicts']} xung đột nhãn",
            target_type="scan",
            target_id=scan_id,
        )
    except Exception:  # noqa: BLE001 - do not discard scan result on logging issue
        pass

    state_updates["report"] = decorated
    _update_user_state(user.id, **state_updates)

    charts_list = _list_charts(Path(report_dir) / "charts")
    return {
        "report": decorated,
        "report_dir": report_dir,
        "charts": charts_list,
    }


@app.post("/api/scan")
def api_scan(req: ScanRequest, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    params = _prepare_scan_params(user, req)
    return _execute_scan_request(user, req, params)


@app.post("/api/scan/jobs", status_code=202)
def api_create_scan_job(req: ScanRequest, request: Request) -> dict[str, Any]:
    """Queue a non-blocking dataset scan and stream live progress over SSE."""
    user = _require_auth(request)
    params = _prepare_scan_params(user, req)
    root_path: Path = params["root_path"]
    job_id = f"job-{secrets.token_hex(6)}"
    now_str = time.strftime("%H:%M:%S")
    job: dict[str, Any] = {
        "job_id": job_id,
        "user_id": user.id,
        "name": root_path.name or str(root_path),
        "mode": "apply" if req.apply else "preview",
        "status": "running",
        "progress": 0,
        "stage": "queued",
        "detail": "Đang khởi tạo tác vụ...",
        "started_at": now_str,
        "finished_at": None,
        "error": None,
        "result": None,
        "summary": None,
        "version": 1,
        "created_ts": time.time(),
    }
    with _scan_jobs_cond:
        _scan_jobs[job_id] = job
        _prune_scan_jobs_locked()
        _scan_jobs_cond.notify_all()

    def _update(pct: int, stage: str, detail: str = "") -> None:
        with _scan_jobs_cond:
            target = _scan_jobs.get(job_id)
            if target is None:
                return
            target["progress"] = max(0, min(100, int(pct)))
            target["stage"] = stage
            target["detail"] = detail
            target["version"] += 1
            _scan_jobs_cond.notify_all()

    def _runner() -> None:
        try:
            res = _execute_scan_request(user, req, params, on_progress=_update)
            with _scan_jobs_cond:
                target = _scan_jobs.get(job_id)
                if target is None:
                    return
                target["status"] = "done"
                target["progress"] = 100
                target["stage"] = "done"
                target["detail"] = "Hoàn tất"
                target["finished_at"] = time.strftime("%H:%M:%S")
                target["result"] = res
                rep = res.get("report") or {}
                target["summary"] = {
                    "images": int(rep.get("images_found") or 0),
                    "duplicate_groups": int(rep.get("duplicate_groups") or 0),
                    "report_dir": res.get("report_dir"),
                }
                target["version"] += 1
                _scan_jobs_cond.notify_all()
        except HTTPException as exc:
            with _scan_jobs_cond:
                target = _scan_jobs.get(job_id)
                if target is None:
                    return
                target["status"] = "error"
                target["stage"] = "error"
                target["error"] = str(exc.detail)
                target["detail"] = str(exc.detail)
                target["finished_at"] = time.strftime("%H:%M:%S")
                target["version"] += 1
                _scan_jobs_cond.notify_all()
        except Exception:  # noqa: BLE001
            with _scan_jobs_cond:
                target = _scan_jobs.get(job_id)
                if target is None:
                    return
                target["status"] = "error"
                target["stage"] = "error"
                target["error"] = "Lỗi trong quá trình phân tích dataset."
                target["detail"] = target["error"]
                target["finished_at"] = time.strftime("%H:%M:%S")
                target["version"] += 1
                _scan_jobs_cond.notify_all()

    threading.Thread(target=_runner, name=f"vc-scan-{job_id}", daemon=True).start()
    return _job_public_snapshot(job, include_result=False)


@app.get("/api/scan/jobs")
def api_list_scan_jobs(request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    is_admin = user.role == "admin"
    with _scan_jobs_lock:
        items = [
            _job_public_snapshot(j, include_result=False)
            for j in sorted(_scan_jobs.values(), key=lambda x: x["created_ts"], reverse=True)
            if j["user_id"] == user.id or is_admin
        ][:20]
    return {"items": items}


@app.get("/api/scan/jobs/{job_id}")
def api_get_scan_job(job_id: str, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    with _scan_jobs_lock:
        job = _scan_jobs.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy tác vụ quét.")
        if job["user_id"] != user.id and user.role != "admin":
            raise HTTPException(status_code=403, detail="Bạn không có quyền truy cập tác vụ này.")
        return _job_public_snapshot(job, include_result=True)


@app.get("/api/scan/jobs/{job_id}/events")
def api_stream_scan_job_events(job_id: str, request: Request) -> StreamingResponse:
    user = _require_auth(request)
    with _scan_jobs_lock:
        job = _scan_jobs.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy tác vụ quét.")
        if job["user_id"] != user.id and user.role != "admin":
            raise HTTPException(status_code=403, detail="Bạn không có quyền truy cập tác vụ này.")

    def _event_stream():
        last_version = 0
        while True:
            with _scan_jobs_cond:
                current = _scan_jobs.get(job_id)
                if current is None:
                    break
                if current["version"] == last_version and current["status"] == "running":
                    _scan_jobs_cond.wait(timeout=15.0)
                    current = _scan_jobs.get(job_id)
                    if current is None:
                        break
                    if current["version"] == last_version and current["status"] == "running":
                        yield ": ping\n\n"
                        continue
                last_version = current["version"]
                snap = _job_public_snapshot(current, include_result=current["status"] == "done")
                is_terminal = current["status"] in ("done", "error")
            yield f"data: {json.dumps(snap, ensure_ascii=False)}\n\n"
            if is_terminal:
                break

    return StreamingResponse(
        _event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/scans/history")
def api_scan_history(request: Request, limit: int = Query(default=20, ge=1, le=100)) -> dict[str, Any]:
    """Return the authenticated user's persisted scan history."""
    user = _require_auth(request)
    with contextlib.closing(_connect_db()) as con:
        rows = con.execute(
            """
            SELECT id, dataset_name, root_path, report_path, quarantine_dir, manifest_path,
                   images_found, duplicate_groups, to_quarantine, label_conflicts,
                   health_errors, health_warnings, is_clean, dry_run, created_at
            FROM scan_history
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT ?
            """,
            (user.id, limit),
        ).fetchall()
    return {
        "items": [
            {
                "id": r["id"],
                "dataset_name": r["dataset_name"],
                "dataset_root": r["root_path"],
                "report_dir": r["report_path"],
                "quarantine_dir": r["quarantine_dir"],
                "manifest_path": r["manifest_path"],
                "images_found": int(r["images_found"]),
                "duplicate_groups": int(r["duplicate_groups"]),
                "to_quarantine": int(r["to_quarantine"]),
                "label_conflicts": int(r["label_conflicts"]),
                "health_errors": int(r["health_errors"]),
                "health_warnings": int(r["health_warnings"]),
                "is_clean": bool(r["is_clean"]),
                "dry_run": bool(r["dry_run"]),
                "created_at": r["created_at"],
            }
            for r in rows
        ]
    }


@app.get("/api/export/report/{kind}")
def api_export_report(
    kind: Literal["json", "html", "conflicts", "coco"],
    request: Request,
    report_dir: str | None = Query(default=None),
) -> FileResponse:
    """Download report.json, report.html, conflict_report.csv, or cleaned COCO JSON."""
    user = _require_auth(request)
    state = _get_user_state(user.id)
    is_admin = user.role == "admin"
    if kind == "coco":
        coco_out = state.get("coco_output")
        if not coco_out:
            raise HTTPException(status_code=404, detail="Chưa có tệp COCO đã lọc.")
        target = _assert_path_in_scope(coco_out, label="tệp COCO sạch", user_id=user.id, is_admin=is_admin)
        if not target.is_file():
            raise HTTPException(status_code=404, detail="Không tìm thấy tệp COCO sạch.")
        return FileResponse(
            str(target),
            filename=target.name,
            media_type="application/json",
            headers={"X-Content-Type-Options": "nosniff"},
        )

    base = (
        _assert_path_in_scope(report_dir, label="thư mục báo cáo", user_id=user.id, is_admin=is_admin)
        if report_dir
        else (Path(state["report_dir"]) if state.get("report_dir") else None)
    )
    if not base:
        raise HTTPException(status_code=404, detail="Chưa có báo cáo nào.")
    file_map = {
        "json": ("report.json", "application/json"),
        "html": ("report.html", "text/html; charset=utf-8"),
        "conflicts": ("conflict_report.csv", "text/csv; charset=utf-8"),
    }
    fname, media = file_map[kind]
    target = (base / fname).resolve()
    if not target.is_file():
        raise HTTPException(status_code=404, detail=f"Chưa có tệp {fname}.")
    return FileResponse(
        str(target),
        filename=fname,
        media_type=media,
        headers={"X-Content-Type-Options": "nosniff"},
    )


@app.get("/api/export/dataset-zip")
def api_export_dataset_zip(request: Request) -> FileResponse:
    """Package and download the active dataset root (excluding reports/quarantine) as .zip."""
    user = _require_auth(request)
    state = _get_user_state(user.id)
    root_raw = state.get("root_dir")
    if not root_raw:
        raise HTTPException(status_code=404, detail="Chưa có phiên quét dataset nào để xuất.")
    root_path = _assert_path_in_scope(root_raw, label="thư mục dataset", user_id=user.id, is_admin=(user.role == "admin"))
    if not root_path.is_dir():
        raise HTTPException(status_code=404, detail="Thư mục dataset không còn tồn tại.")

    report_dir_resolved = Path(state["report_dir"]).resolve() if state.get("report_dir") else None
    q_dir_resolved = Path(state["quarantine_dir"]).resolve() if state.get("quarantine_dir") else None

    UPLOAD_BASE_DIR.mkdir(parents=True, exist_ok=True)
    tmp_zip = UPLOAD_BASE_DIR / f"export_{uuid.uuid4().hex}.zip"
    file_count = 0
    try:
        with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for item in sorted(root_path.rglob("*")):
                if not item.is_file():
                    continue
                item_res = item.resolve()
                if report_dir_resolved and _is_within_any(item_res, (report_dir_resolved,)):
                    continue
                if q_dir_resolved and _is_within_any(item_res, (q_dir_resolved,)):
                    continue
                zf.write(item, arcname=str(item.relative_to(root_path)))
                file_count += 1
                if file_count > MAX_ZIP_FILES:
                    raise HTTPException(status_code=413, detail="Dataset quá lớn để đóng gói trực tiếp.")
    except HTTPException:
        tmp_zip.unlink(missing_ok=True)
        raise
    except Exception as exc:  # noqa: BLE001
        tmp_zip.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail="Không thể đóng gói dataset.") from exc

    return FileResponse(
        str(tmp_zip),
        filename=f"{root_path.name}_clean.zip",
        media_type="application/zip",
        headers={"X-Content-Type-Options": "nosniff"},
    )


def _ensure_gallery_for_loaded_report(
    *,
    user_id: str,
    is_admin: bool,
    report_path: Path,
    report: dict[str, Any],
) -> str:
    """Reuse existing scan_id/gallery rows for a loaded report.json, or index it."""
    raw_path_str = str(report_path)
    resolved_str = str(report_path.resolve())
    with contextlib.closing(_connect_db()) as con:
        if is_admin:
            existing = con.execute(
                """
                SELECT id FROM scan_history
                WHERE report_path IN (?, ?)
                ORDER BY created_at DESC
                LIMIT 1
                """,
                (raw_path_str, resolved_str),
            ).fetchone()
        else:
            existing = con.execute(
                """
                SELECT id FROM scan_history
                WHERE user_id = ? AND report_path IN (?, ?)
                ORDER BY created_at DESC
                LIMIT 1
                """,
                (user_id, raw_path_str, resolved_str),
            ).fetchone()

        if existing is not None:
            sid = str(existing["id"])
            cnt = int(
                con.execute(
                    "SELECT COUNT(*) FROM scan_gallery_items WHERE scan_id = ?",
                    (sid,),
                ).fetchone()[0]
            )
            if cnt > 0:
                return sid
        else:
            dry_run = bool(report.get("dry_run", True))
            sid = generate_id("SCN", "DR" if dry_run else "AP")
            root_str = str(report.get("root") or report_path.parent)
            ds_name = Path(root_str).name or report_path.parent.name or "legacy_report"
            splits_list = report.get("splits_scanned") or []
            splits_str = (
                ",".join(str(s) for s in splits_list)
                if isinstance(splits_list, list)
                else "train,val,test"
            )
            lang_val = str(report.get("lang") or "vi")
            if lang_val not in ("vi", "en", "zh"):
                lang_val = "vi"
            near_mode_val = str(report.get("near_mode") or "or")
            if near_mode_val not in ("or", "and"):
                near_mode_val = "or"
            health_counts = (report.get("health") or {}).get("counts") or {}
            unreadable_raw = report.get("images_unreadable")
            unreadable_cnt = len(unreadable_raw) if isinstance(unreadable_raw, list) else 0
            con.execute(
                """
                INSERT INTO scan_history (
                    id, user_id, dataset_name, root_path, report_path,
                    quarantine_dir, manifest_path, splits, near_mode, lang, dry_run,
                    is_clean, images_found, images_unreadable_count, duplicate_groups,
                    groups_exact, groups_near, to_quarantine, label_conflicts,
                    health_errors, health_warnings
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    sid,
                    user_id,
                    ds_name,
                    root_str,
                    resolved_str,
                    report.get("quarantine_dir"),
                    report.get("manifest"),
                    splits_str,
                    near_mode_val,
                    lang_val,
                    1 if dry_run else 0,
                    1 if report.get("clean", True) else 0,
                    int(report.get("images_found") or 0),
                    unreadable_cnt,
                    int(report.get("duplicate_groups") or 0),
                    int(report.get("groups_exact") or 0),
                    int(report.get("groups_near") or 0),
                    int(report.get("to_quarantine") or 0),
                    int(report.get("label_conflicts") or 0),
                    int(health_counts.get("errors") or 0),
                    int(health_counts.get("warnings") or 0),
                ),
            )
            con.commit()

    records_by_path: dict[str, dict[str, Any]] = {}
    resolved_groups: list[dict[str, Any]] = []
    removal_meta: dict[str, dict[str, str]] = {}
    for rm in report.get("removals") or []:
        if isinstance(rm, dict) and rm.get("path"):
            p = str(rm["path"])
            removal_meta[p] = {
                "kept_path": str(rm.get("kept_path") or ""),
                "reason": str(rm.get("reason") or ""),
            }

    def _touch(raw_p: str, *, readable: bool = True) -> None:
        if not raw_p or raw_p in records_by_path:
            return
        rec: dict[str, Any] = {"path": raw_p}
        if readable:
            rec["md5"] = "legacy"
        parent_name = Path(raw_p).parent.name
        if parent_name in ("train", "val", "valid", "test"):
            rec["split"] = parent_name
        records_by_path[raw_p] = rec

    for g in report.get("groups") or []:
        if not isinstance(g, dict):
            continue
        gid = int(g.get("group_id") or 0)
        is_conflict = bool(g.get("conflict"))
        kept_entries: list[dict[str, Any]] = []
        for kp in g.get("kept") or []:
            ks = str(kp)
            _touch(ks)
            kept_entries.append({"path": ks})
        removed_entries: list[dict[str, Any]] = []
        for rp in g.get("removed") or []:
            rs = str(rp)
            _touch(rs)
            meta = removal_meta.get(rs, {})
            removed_entries.append({
                "path": rs,
                "kept_path": meta.get("kept_path", ""),
                "reason": meta.get("reason", ""),
            })
        resolved_groups.append({
            "group_id": gid,
            "method": str(g.get("method") or "exact"),
            "kept": kept_entries,
            "removed": removed_entries,
            "conflict": {"flag": True} if is_conflict else None,
        })

    for kp in report.get("kept_sample") or []:
        _touch(str(kp))

    health_dict = report.get("health") if isinstance(report.get("health"), dict) else {}
    for f in health_dict.get("findings") or []:
        if isinstance(f, dict) and f.get("path"):
            fp = str(f["path"])
            chk = str(f.get("check") or "")
            _touch(fp, readable=chk not in ("corrupt", "zero_byte"))
            if chk == "blank":
                records_by_path[fp]["blank"] = True

    for ur in report.get("images_unreadable") or []:
        _touch(str(ur), readable=False)

    raw_root = report.get("root")
    images_found = int(report.get("images_found") or 0)
    if raw_root and len(records_by_path) < images_found and images_found <= 20_000:
        try:
            scoped_root = _assert_path_in_scope(
                raw_root, label="thư mục dataset", user_id=user_id, is_admin=is_admin
            )
            if scoped_root.is_dir():
                scanned_cnt = 0
                for dirpath, dirnames, filenames in os.walk(scoped_root):
                    dirnames[:] = [d for d in dirnames if not d.startswith(".") and d != "quarantine"]
                    dp = Path(dirpath)
                    for fname in filenames:
                        if scanned_cnt >= 20_000:
                            break
                        if Path(fname).suffix.lower() not in IMAGE_EXTENSIONS:
                            continue
                        fp = str(dp / fname)
                        if fp not in records_by_path:
                            _touch(fp)
                        scanned_cnt += 1
                    if scanned_cnt >= 20_000:
                        break
        except (HTTPException, OSError):
            pass

    if len(records_by_path) <= 5_000:
        for fp, rec in records_by_path.items():
            try:
                scoped_f = _assert_path_in_scope(fp, user_id=user_id, is_admin=is_admin)
                if scoped_f.is_file():
                    rec["size"] = scoped_f.stat().st_size
            except (HTTPException, OSError):
                continue

    safe_report = dict(report)
    if report.get("manifest"):
        try:
            safe_m = _assert_path_in_scope(
                report["manifest"], label="manifest.json", user_id=user_id, is_admin=is_admin
            )
            safe_report["manifest"] = str(safe_m)
        except HTTPException:
            safe_report["manifest"] = None

    _index_gallery_items(
        scan_id=sid,
        records=list(records_by_path.values()),
        resolved=resolved_groups,
        health=health_dict,
        report=safe_report,
    )
    return sid


@app.post("/api/report/load")
def api_load_report(req: LoadReportRequest, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    is_admin = user.role == "admin"
    path = _assert_path_in_scope(
        req.path, label="file báo cáo", user_id=user.id, is_admin=is_admin
    )
    if path.suffix.lower() != ".json":
        raise HTTPException(status_code=400, detail="Chỉ cho phép mở file .json.")
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Không tìm thấy file báo cáo.")
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="File JSON báo cáo không hợp lệ.") from exc

    _register_root(path.parent, user.id)
    state_updates: dict[str, Any] = {"report_dir": str(path.parent)}
    if isinstance(data, dict) and data.get("quarantine_dir"):
        validated_q = _assert_path_in_scope(
            data["quarantine_dir"], label="thư mục quarantine", user_id=user.id, is_admin=is_admin
        )
        _register_root(validated_q, user.id)
        state_updates["quarantine_dir"] = str(validated_q)
    if isinstance(data, dict) and data.get("manifest"):
        validated_m = _assert_path_in_scope(
            data["manifest"], label="manifest.json", user_id=user.id, is_admin=is_admin
        )
        state_updates["manifest_path"] = str(validated_m)

    decorated = _decorate_health(data, "vi") if isinstance(data, dict) else data
    if isinstance(decorated, dict):
        try:
            loaded_scan_id = _ensure_gallery_for_loaded_report(
                user_id=user.id,
                is_admin=is_admin,
                report_path=path,
                report=decorated,
            )
            decorated["scan_id"] = loaded_scan_id
            state_updates["scan_id"] = loaded_scan_id
        except Exception:  # noqa: BLE001 - do not block loading report if indexing fails
            pass
    state_updates["report"] = decorated
    _update_user_state(user.id, **state_updates)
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
def api_charts(request: Request, report_dir: str | None = Query(default=None)) -> dict[str, Any]:
    user = _require_auth(request)
    is_admin = user.role == "admin"
    state = _get_user_state(user.id)
    target = (
        _assert_path_in_scope(report_dir, label="thư mục báo cáo", user_id=user.id, is_admin=is_admin)
        if report_dir
        else (Path(state["report_dir"]) if state.get("report_dir") else None)
    )
    if not target:
        return {"dir": None, "files": []}
    charts_dir = target / "charts"
    return {"dir": str(charts_dir), "files": _list_charts(charts_dir)}


@app.get("/api/chart/{filename}")
def api_get_chart(
    filename: str,
    request: Request,
    report_dir: str | None = Query(default=None),
) -> FileResponse:
    user = _require_auth(request)
    is_admin = user.role == "admin"
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Tên file không hợp lệ.")
    state = _get_user_state(user.id)
    base = (
        _assert_path_in_scope(report_dir, label="thư mục báo cáo", user_id=user.id, is_admin=is_admin)
        if report_dir
        else (Path(state["report_dir"]) if state.get("report_dir") else None)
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
    return FileResponse(target, headers={"X-Content-Type-Options": "nosniff"})


@app.get("/api/image")
def api_get_image(request: Request, path: str = Query(..., min_length=1)) -> FileResponse:
    user = _require_auth(request)
    target = Path(path)
    if target.suffix.lower() not in IMAGE_EXTS:
        raise HTTPException(status_code=400, detail="Định dạng file không phải ảnh.")
    if not _is_allowed_path(target, user.id, is_admin=(user.role == "admin")):
        raise HTTPException(status_code=403, detail="Đường dẫn ảnh nằm ngoài phạm vi phiên quét.")
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")
    return FileResponse(target, headers={"X-Content-Type-Options": "nosniff"})


@app.get("/api/thumb")
def api_get_thumbnail(
    request: Request,
    path: str = Query(..., min_length=1),
    size: int = Query(default=256, ge=64, le=512),
) -> Response:
    """Serve a fast, cached JPEG thumbnail for 100k+ image galleries."""
    import hashlib
    from PIL import Image, ImageOps
    from vision_cleanse.extractors import _open_image_safe, _to_rgb_no_black_alpha

    user = _require_auth(request)
    target = Path(path)
    if target.suffix.lower() not in IMAGE_EXTS:
        raise HTTPException(status_code=400, detail="Định dạng file không phải ảnh.")
    if not _is_allowed_path(target, user.id, is_admin=(user.role == "admin")):
        raise HTTPException(status_code=403, detail="Đường dẫn ảnh nằm ngoài phạm vi phiên quét.")
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh.")

    bucket = _thumb_bucket(size)
    st = target.stat()
    etag_src = f"{target.resolve()}|{st.st_mtime_ns}|{st.st_size}|{bucket}"
    digest = hashlib.sha256(etag_src.encode("utf-8")).hexdigest()[:32]
    etag = f'"{digest}"'
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag})

    THUMB_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached_file = THUMB_CACHE_DIR / f"{digest}.jpg"
    if not cached_file.is_file():
        try:
            with _open_image_safe(target) as im:
                if im.format == "JPEG":
                    im.draft("RGB", (bucket * 2, bucket * 2))
                im = ImageOps.exif_transpose(im)
                rgb = _to_rgb_no_black_alpha(im)
                rgb.thumbnail((bucket, bucket), Image.Resampling.BILINEAR)
                tmp_path = THUMB_CACHE_DIR / f"{digest}.{uuid.uuid4().hex[:6]}.tmp"
                with _THUMB_LOCK:
                    rgb.save(tmp_path, format="JPEG", quality=78, optimize=True)
                    os.replace(tmp_path, cached_file)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=422, detail="Không thể tạo ảnh thu nhỏ.") from exc

    return FileResponse(
        str(cached_file),
        media_type="image/jpeg",
        headers={
            "ETag": etag,
            "Cache-Control": "private, max-age=3600",
            "X-Content-Type-Options": "nosniff",
        },
    )


@app.get("/api/gallery")
def api_gallery(
    request: Request,
    scan_id: str | None = Query(default=None),
    category: Literal["all", "kept", "removed", "conflict", "blank", "tiny", "corrupt", "issue"] = Query(default="all"),
    split: str = Query(default="all", max_length=64),
    q: str = Query(default="", max_length=120),
    sort: Literal["path_asc", "path_desc", "res_desc", "size_desc", "group_asc"] = Query(default="path_asc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=60, ge=12, le=120),
) -> dict[str, Any]:
    """Server-side indexed pagination for browsing 100k+ images by category."""
    user = _require_auth(request)
    is_admin = user.role == "admin"
    active_scan_id = (scan_id or "").strip() or str(_get_user_state(user.id).get("scan_id") or "")

    with contextlib.closing(_connect_db()) as con:
        if not active_scan_id:
            latest = con.execute(
                "SELECT id FROM scan_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 1",
                (user.id,),
            ).fetchone()
            if latest is None:
                return {
                    "scan_id": None,
                    "items": [],
                    "total": 0,
                    "page": 1,
                    "page_size": page_size,
                    "total_pages": 1,
                    "counts": {"all": 0, "kept": 0, "removed": 0, "conflict": 0, "blank": 0, "tiny": 0, "corrupt": 0, "issue": 0},
                    "splits": [],
                }
            active_scan_id = str(latest["id"])

        owner_row = con.execute(
            "SELECT user_id FROM scan_history WHERE id = ?",
            (active_scan_id,),
        ).fetchone()
        if owner_row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy phiên quét.")
        if owner_row["user_id"] != user.id and not is_admin:
            raise HTTPException(status_code=403, detail="Bạn không có quyền truy cập thư viện ảnh của phiên quét này.")

        counts_row = con.execute(
            """
            SELECT
                COUNT(*) AS c_all,
                COALESCE(SUM(CASE WHEN status = 'kept' THEN 1 ELSE 0 END), 0) AS c_kept,
                COALESCE(SUM(CASE WHEN status = 'removed' THEN 1 ELSE 0 END), 0) AS c_removed,
                COALESCE(SUM(CASE WHEN status = 'conflict' THEN 1 ELSE 0 END), 0) AS c_conflict,
                COALESCE(SUM(CASE WHEN status = 'corrupt' THEN 1 ELSE 0 END), 0) AS c_corrupt,
                COALESCE(SUM(CASE WHEN is_blank = 1 THEN 1 ELSE 0 END), 0) AS c_blank,
                COALESCE(SUM(CASE WHEN is_tiny = 1 THEN 1 ELSE 0 END), 0) AS c_tiny,
                COALESCE(SUM(CASE WHEN has_issue = 1 THEN 1 ELSE 0 END), 0) AS c_issue
            FROM scan_gallery_items
            WHERE scan_id = ?
            """,
            (active_scan_id,),
        ).fetchone()
        splits_rows = con.execute(
            "SELECT DISTINCT split FROM scan_gallery_items WHERE scan_id = ? AND split != '' ORDER BY split ASC",
            (active_scan_id,),
        ).fetchall()

        where = ["scan_id = ?"]
        params: list[Any] = [active_scan_id]
        if category in ("kept", "removed", "conflict", "corrupt"):
            where.append("status = ?")
            params.append(category)
        elif category == "blank":
            where.append("is_blank = 1")
        elif category == "tiny":
            where.append("is_tiny = 1")
        elif category == "issue":
            where.append("has_issue = 1")

        if split and split != "all":
            where.append("split = ?")
            params.append(split)

        if q.strip():
            like = f"%{_escape_like(q.strip())}%"
            where.append("(filename LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\')")
            params.extend([like, like, like])

        where_sql = " AND ".join(where)
        order_map = {
            "path_asc": "filename ASC, id ASC",
            "path_desc": "filename DESC, id DESC",
            "res_desc": "(width * height) DESC, id ASC",
            "size_desc": "size_bytes DESC, id ASC",
            "group_asc": "COALESCE(group_id, 999999999) ASC, id ASC",
        }
        order_sql = order_map[sort]

        total = int(con.execute(f"SELECT COUNT(*) FROM scan_gallery_items WHERE {where_sql}", params).fetchone()[0])
        total_pages = max(1, (total + page_size - 1) // page_size)
        safe_page = min(page, total_pages)
        offset = (safe_page - 1) * page_size

        rows = con.execute(
            f"""
            SELECT path, filename, split, label, status, is_blank, is_tiny, has_issue,
                   width, height, size_bytes, group_id, kept_path, reason
            FROM scan_gallery_items
            WHERE {where_sql}
            ORDER BY {order_sql}
            LIMIT ? OFFSET ?
            """,
            [*params, page_size, offset],
        ).fetchall()

    return {
        "scan_id": active_scan_id,
        "items": [
            {
                "path": r["path"],
                "filename": r["filename"],
                "split": r["split"],
                "label": r["label"],
                "status": r["status"],
                "is_blank": bool(r["is_blank"]),
                "is_tiny": bool(r["is_tiny"]),
                "has_issue": bool(r["has_issue"]),
                "width": int(r["width"]),
                "height": int(r["height"]),
                "size_bytes": int(r["size_bytes"]),
                "group_id": r["group_id"],
                "kept_path": r["kept_path"],
                "reason": r["reason"],
            }
            for r in rows
        ],
        "total": total,
        "page": safe_page,
        "page_size": page_size,
        "total_pages": total_pages,
        "counts": {
            "all": int(counts_row["c_all"]),
            "kept": int(counts_row["c_kept"]),
            "removed": int(counts_row["c_removed"]),
            "conflict": int(counts_row["c_conflict"]),
            "corrupt": int(counts_row["c_corrupt"]),
            "blank": int(counts_row["c_blank"]),
            "tiny": int(counts_row["c_tiny"]),
            "issue": int(counts_row["c_issue"]),
        },
        "splits": [str(r["split"]) for r in splits_rows],
    }


@app.get("/api/groups")
def api_groups(
    request: Request,
    method: Literal["all", "exact", "near"] = Query(default="all"),
    conflict_only: bool = Query(default=False),
    q: str = Query(default="", max_length=120),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=50),
) -> dict[str, Any]:
    """Server-side paginated duplicate groups for datasets with tens of thousands of groups."""
    user = _require_auth(request)
    report = _get_user_state(user.id).get("report")
    if not isinstance(report, dict):
        return {"items": [], "total": 0, "page": 1, "page_size": page_size, "total_pages": 1}

    groups = report.get("groups") or []
    needle = q.strip().lower()
    filtered = []
    for g in groups:
        if method != "all" and g.get("method") != method:
            continue
        if conflict_only and not g.get("conflict"):
            continue
        if needle:
            hay = " ".join([str(g.get("group_id", "")), *(g.get("kept") or []), *(g.get("removed") or [])]).lower()
            if needle not in hay:
                continue
        filtered.append(g)

    total = len(filtered)
    total_pages = max(1, (total + page_size - 1) // page_size)
    safe_page = min(page, total_pages)
    start = (safe_page - 1) * page_size
    return {
        "items": filtered[start : start + page_size],
        "total": total,
        "page": safe_page,
        "page_size": page_size,
        "total_pages": total_pages,
    }


@app.post("/api/quarantine/manifest")
def api_quarantine_manifest(req: ManifestRequest, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    path = _assert_path_in_scope(
        req.manifest_path, label="manifest.json", user_id=user.id, is_admin=(user.role == "admin")
    )
    if path.suffix.lower() != ".json":
        raise HTTPException(status_code=400, detail="Chỉ cho phép đọc file .json.")
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Không tìm thấy manifest.json.")
    try:
        entries = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(entries, list):
            raise ValueError("manifest.json phải là mảng JSON.")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="Lỗi đọc manifest.json.") from exc
    _register_root(path.parent, user.id)
    _update_user_state(user.id, manifest_path=str(path), quarantine_dir=str(path.parent))
    return {"manifest_path": str(path), "entries": entries}


@app.post("/api/quarantine/restore")
def api_quarantine_restore(req: ManifestRequest, request: Request) -> dict[str, Any]:
    user = _require_auth(request)
    is_admin = user.role == "admin"
    path = _assert_path_in_scope(
        req.manifest_path, label="manifest.json", user_id=user.id, is_admin=is_admin
    )
    if path.suffix.lower() != ".json":
        raise HTTPException(status_code=400, detail="Chỉ cho phép đọc file .json.")
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Không tìm thấy manifest.json.")
    try:
        entries = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(entries, list):
            raise ValueError("manifest.json phải là mảng JSON.")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="Lỗi đọc manifest.json.") from exc

    restored = 0
    errors: list[str] = []
    for entry in entries:
        if not isinstance(entry, dict):
            errors.append("Bỏ qua mục manifest không hợp lệ.")
            continue
        moved_items = entry.get("moved")
        if isinstance(moved_items, list) and moved_items:
            pairs = [(m.get("to"), m.get("from")) for m in moved_items if isinstance(m, dict)]
        else:
            pairs = [(entry.get("quarantined_to"), entry.get("image"))]
        for src_s, dst_s in pairs:
            if not src_s or not dst_s:
                continue
            try:
                src = _assert_path_in_scope(
                    src_s, label="file nguồn quarantine", user_id=user.id, is_admin=is_admin
                )
                dst = _assert_path_in_scope(
                    dst_s, label="file đích khôi phục", user_id=user.id, is_admin=is_admin
                )
            except HTTPException as exc:
                errors.append(exc.detail)
                continue
            if not src.is_file():
                continue
            try:
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(src), str(dst))
                restored += 1
            except Exception:  # noqa: BLE001
                errors.append(f"Không thể khôi phục tệp: {Path(src_s).name}")

    if restored > 0:
        _create_notification(
            user_id=user.id,
            ntype="quarantine",
            title="Đã khôi phục quarantine",
            body=f"Đã hoàn tác {restored} tệp về vị trí gốc.",
            target_type="scan",
            target_id=None,
        )
    return {"restored": restored, "errors": errors}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)
