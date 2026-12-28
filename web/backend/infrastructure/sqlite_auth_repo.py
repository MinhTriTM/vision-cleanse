"""Secure SQLite authentication repository.

- Password hashing: hashlib.scrypt (memory-hard KDF, random 16-byte salt,
  constant-time hmac.compare_digest verification).
- Session tokens: CSPRNG secrets.token_urlsafe(32), only SHA-256 hash stored in DB.
- Anti-user-enumeration: identical AuthError message on wrong email or wrong password.
"""

from __future__ import annotations

import base64
import contextlib
import hashlib
import hmac
import secrets
import sqlite3
import threading
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

from web.backend.infrastructure.sqlite_profile_repo import SCHEMA_ORDER

SESSION_TTL_DAYS = 7


class AuthError(Exception):
    """Raised on authentication failure (generic message prevents enumeration)."""


class AuthConflictError(Exception):
    """Raised when registering an email or username that already exists."""


class AuthValidationError(ValueError):
    """Raised on invalid registration/login input."""


@dataclass(frozen=True)
class AuthenticatedUser:
    id: str
    username: str
    email: str
    display_name: str
    role: str
    avatar_url: str = ""


def _hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return f"scrypt${base64.b64encode(salt).decode('ascii')}${base64.b64encode(dk).decode('ascii')}"


def _verify_password(password: str, stored_hash: str) -> bool:
    try:
        algo, salt_b64, dk_b64 = stored_hash.split("$", 2)
        if algo != "scrypt":
            return False
        salt = base64.b64decode(salt_b64.encode("ascii"))
        expected = base64.b64decode(dk_b64.encode("ascii"))
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=len(expected))
        return hmac.compare_digest(actual, expected)
    except Exception:  # noqa: BLE001
        return False


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


class SqliteAuthRepository:
    """Thread-safe SQLite auth store using parameterized queries."""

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

    def register(
        self,
        *,
        username: str,
        email: str,
        password: str,
        display_name: str,
    ) -> tuple[str, AuthenticatedUser]:
        uname = username.strip().lower()
        mail = email.strip().lower()
        dname = display_name.strip() or uname

        if len(uname) < 3 or len(uname) > 32 or not all(c.isalnum() or c in "_-" for c in uname):
            raise AuthValidationError("Username phải từ 3–32 ký tự (chữ, số, '_', '-').")
        if "@" not in mail or "." not in mail.split("@")[-1] or len(mail) > 160:
            raise AuthValidationError("Email không đúng định dạng.")
        if len(password) < 8:
            raise AuthValidationError("Mật khẩu phải có ít nhất 8 ký tự.")
        if len(dname) > 80:
            raise AuthValidationError("Tên hiển thị không vượt quá 80 ký tự.")

        user_id = f"u-{uuid.uuid4().hex[:12]}"
        pwd_hash = _hash_password(password)
        raw_token = secrets.token_urlsafe(32)
        token_hash = _hash_token(raw_token)
        expires_at = (datetime.now(timezone.utc) + timedelta(days=SESSION_TTL_DAYS)).isoformat()

        with self._lock:
            with contextlib.closing(self._connect()) as con:
                try:
                    con.execute(
                        """
                        INSERT INTO users (id, username, email, password_hash, display_name, role, status, last_login_at)
                        VALUES (?, ?, ?, ?, ?, 'user', 'active', datetime('now'))
                        """,
                        (user_id, uname, mail, pwd_hash, dname),
                    )
                except sqlite3.IntegrityError as exc:
                    raise AuthConflictError("Email hoặc username đã tồn tại.") from exc

                con.execute(
                    "INSERT INTO user_profiles (user_id, full_name) VALUES (?, ?)",
                    (user_id, dname),
                )
                con.execute(
                    "INSERT INTO user_settings (user_id, theme, default_lang, default_dry_run) VALUES (?, 'light', 'vi', 1)",
                    (user_id,),
                )
                con.execute(
                    "INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, 'user')",
                    (user_id,),
                )
                con.execute(
                    "INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
                    (token_hash, user_id, expires_at),
                )
                con.commit()

        return raw_token, AuthenticatedUser(
            id=user_id,
            username=uname,
            email=mail,
            display_name=dname,
            role="user",
        )

    def login(self, *, identifier: str, password: str) -> tuple[str, AuthenticatedUser]:
        ident = identifier.strip().lower()
        if not ident or not password:
            raise AuthError("Email/username hoặc mật khẩu không đúng.")

        with self._lock:
            with contextlib.closing(self._connect()) as con:
                row = con.execute(
                    """
                    SELECT id, username, COALESCE(email, '') AS email, password_hash, display_name, role,
                           COALESCE(avatar_url, '') AS avatar_url
                    FROM users
                    WHERE (LOWER(email) = ? OR LOWER(username) = ?) AND status = 'active'
                    """,
                    (ident, ident),
                ).fetchone()

                if row is None or not _verify_password(password, row["password_hash"]):
                    raise AuthError("Email/username hoặc mật khẩu không đúng.")

                raw_token = secrets.token_urlsafe(32)
                token_hash = _hash_token(raw_token)
                expires_at = (datetime.now(timezone.utc) + timedelta(days=SESSION_TTL_DAYS)).isoformat()

                con.execute(
                    "INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
                    (token_hash, row["id"], expires_at),
                )
                con.execute(
                    "UPDATE users SET last_login_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
                    (row["id"],),
                )
                con.commit()

        return raw_token, AuthenticatedUser(
            id=row["id"],
            username=row["username"],
            email=row["email"],
            display_name=row["display_name"],
            role=row["role"],
            avatar_url=row["avatar_url"],
        )

    def get_user_by_token(self, raw_token: str) -> AuthenticatedUser | None:
        if not raw_token:
            return None
        token_hash = _hash_token(raw_token)
        now_iso = datetime.now(timezone.utc).isoformat()
        with self._lock:
            with contextlib.closing(self._connect()) as con:
                row = con.execute(
                    """
                    SELECT u.id, u.username, COALESCE(u.email, '') AS email, u.display_name, u.role,
                           COALESCE(u.avatar_url, '') AS avatar_url, s.expires_at
                    FROM user_sessions s
                    JOIN users u ON u.id = s.user_id
                    WHERE s.token_hash = ? AND u.status = 'active'
                    """,
                    (token_hash,),
                ).fetchone()
                if row is None:
                    return None
                if row["expires_at"] < now_iso:
                    con.execute("DELETE FROM user_sessions WHERE token_hash = ?", (token_hash,))
                    con.commit()
                    return None
        return AuthenticatedUser(
            id=row["id"],
            username=row["username"],
            email=row["email"],
            display_name=row["display_name"],
            role=row["role"],
            avatar_url=row["avatar_url"],
        )

    def logout(self, raw_token: str) -> None:
        if not raw_token:
            return
        token_hash = _hash_token(raw_token)
        with self._lock:
            with contextlib.closing(self._connect()) as con:
                con.execute("DELETE FROM user_sessions WHERE token_hash = ?", (token_hash,))
                con.commit()
