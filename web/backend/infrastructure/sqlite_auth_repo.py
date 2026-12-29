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
import re
import secrets
import sqlite3
import threading
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

from web.backend.infrastructure.sqlite_profile_repo import SCHEMA_ORDER, SqliteProfileRepository

SESSION_TTL_DAYS = 7
_SCRYPT_N = 2**14
_SCRYPT_R = 8
_SCRYPT_P = 1
_USERNAME_RE = re.compile(r"^[a-z0-9_-]{3,32}$")
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_UTC_FMT = "%Y-%m-%d %H:%M:%S"
_DUMMY_SALT = b"\x00" * 16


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


def _utc_now_str(offset_days: int = 0) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=offset_days)).strftime(_UTC_FMT)


def _hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=32,
    )
    salt_b64 = base64.b64encode(salt).decode("ascii")
    dk_b64 = base64.b64encode(dk).decode("ascii")
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${salt_b64}${dk_b64}"


def _verify_password(password: str, stored_hash: str) -> bool:
    try:
        parts = stored_hash.split("$")
        if parts[0] != "scrypt":
            return False
        if len(parts) == 6:
            n, r, p = int(parts[1]), int(parts[2]), int(parts[3])
            salt_b64, dk_b64 = parts[4], parts[5]
        elif len(parts) == 3:
            # Backward compatibility with legacy scrypt$<salt>$<dk> hashes
            n, r, p = _SCRYPT_N, _SCRYPT_R, _SCRYPT_P
            salt_b64, dk_b64 = parts[1], parts[2]
        else:
            return False
        salt = base64.b64decode(salt_b64.encode("ascii"))
        expected = base64.b64decode(dk_b64.encode("ascii"))
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=len(expected))
        return hmac.compare_digest(actual, expected)
    except Exception:  # noqa: BLE001
        return False


def _dummy_verify(password: str) -> None:
    hashlib.scrypt(
        password[:128].encode("utf-8"),
        salt=_DUMMY_SALT,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=32,
    )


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
        con.execute("PRAGMA journal_mode = WAL;")
        con.execute("PRAGMA foreign_keys = ON;")
        return con

    def _init_schema(self) -> None:
        # Delegate to SqliteProfileRepository so column migrations always run first.
        SqliteProfileRepository(self._db_path, self._schema_dir)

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

        if not _USERNAME_RE.match(uname):
            raise AuthValidationError("Username phải từ 3–32 ký tự (chữ không dấu, số, '_', '-').")
        if not _EMAIL_RE.match(mail) or len(mail) > 160:
            raise AuthValidationError("Email không đúng định dạng.")
        if len(password) < 8 or len(password) > 128:
            raise AuthValidationError("Mật khẩu phải từ 8 đến 128 ký tự.")
        if len(dname) > 80:
            raise AuthValidationError("Tên hiển thị không vượt quá 80 ký tự.")

        user_id = f"u-{uuid.uuid4().hex[:12]}"
        pwd_hash = _hash_password(password)
        raw_token = secrets.token_urlsafe(32)
        token_hash = _hash_token(raw_token)
        expires_at = _utc_now_str(SESSION_TTL_DAYS)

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

                if row is None:
                    _dummy_verify(password)
                    raise AuthError("Email/username hoặc mật khẩu không đúng.")
                if len(password) > 128 or not _verify_password(password, row["password_hash"]):
                    raise AuthError("Email/username hoặc mật khẩu không đúng.")

                raw_token = secrets.token_urlsafe(32)
                token_hash = _hash_token(raw_token)
                now_str = _utc_now_str()
                expires_at = _utc_now_str(SESSION_TTL_DAYS)

                con.execute(
                    "DELETE FROM user_sessions WHERE user_id = ? AND replace(substr(expires_at, 1, 19), 'T', ' ') < ?",
                    (row["id"], now_str),
                )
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
        if not raw_token or len(raw_token) > 512:
            return None
        token_hash = _hash_token(raw_token)
        now_str = _utc_now_str()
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
                exp_norm = str(row["expires_at"]).replace("T", " ")[:19]
                if exp_norm < now_str:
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
