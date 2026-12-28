---
name: vision-cleanse-workflow
description: >-
  Project-specific engineering, database, security, UI/UX, and Git workflow rules
  for VisionCleanse (FastAPI + SQLite/PostgreSQL + React/Vite/TypeScript). Use
  whenever editing code, SQL schemas, running tests, restarting servers, or
  pushing PRs in this repository.
---

# VisionCleanse Agent Workflow & Guardrails

Always follow these hard-won lessons to avoid repeating past mistakes in this repository.

## 1. Environment & Shell (Windows)
- **Python binary**: Always use `C:\Users\LOQ\AppData\Local\Python\bin\python.exe` (has `fastapi`, `uvicorn`, `Pillow`, `numpy`, `python-multipart`). Do **not** rely on default `python` on PATH (MSYS2 lacks dependencies).
- **PowerShell 5.1**: Use `;` (never `&&` or `||`). For multiline inline Python, use a single-quoted here-string: `@' ... '@ | & "C:\Users\LOQ\AppData\Local\Python\bin\python.exe" -`.
- **Vite dev proxy**: `web/vite.config.ts` proxies `/api` to `http://127.0.0.1:8000` (IPv4). Always restart the FastAPI backend daemon after editing `web/backend/` so live routes never return `404`/`500`.

## 2. Database & Migrations
- **SQLite connection closing**: Python's `with con:` does **not** close SQLite connections. Always wrap with `contextlib.closing(self._connect())` to prevent `PermissionError [WinError 32]` on Windows.
- **Schema migrations**: Whenever adding a column to `schema_*.sql` (especially if indexed), add it to `_migrate_existing_columns()` in `web/backend/infrastructure/sqlite_profile_repo.py` **before** running `executescript(sql_path)` so existing `vision_cleanse.db` files never crash with `sqlite3.OperationalError: no such column: ...`.
- **No fake data**: Never seed mock users, datasets, posts, or fabricated metrics. Keep empty series initialized at `0`. Only seed reference metadata (`roles`, `permissions`, `role_permissions`, `achievements`, `cleaning_presets`).
- **PostgreSQL 16+ (`web/backend/schema_postgres.sql`)**:
  - Strict `NOT NULL`, `PRIMARY KEY`, `FOREIGN KEY`, `UNIQUE`, `CHECK` constraints.
  - Wrap multi-table writes in `BEGIN; ... COMMIT;` / PL/pgSQL transactions.
  - Never use `SELECT *`. Keep `WHERE`/`JOIN` date filters **SARGable** (`col >= start AND col < end`, never wrap functions like `strftime`/`EXTRACT` on indexed columns in `WHERE`).
  - Update cache counters atomically (`col = col + 1`).
  - Never store image/video BLOBs in the database — store file paths/URLs only.
  - Avoid periodic `VACUUM FULL` / `DBCC SHRINK*`; rely on `autovacuum` + `ANALYZE` / `UPDATE STATISTICS`.

## 3. Security & Auth
- **No raw local paths on Web Upload**: Do not ask web users for Windows disk paths (`K:\...`) in upload forms; handle `.zip`/`.json` uploads on the server with Zip-Slip protection, magic-byte validation (`PNG`/`JPG`/`WEBP` for avatars), and strict size caps.
- **Authorization (anti-BOLA/IDOR)**: Protect all mutating endpoints with `_require_auth(request)` and verify `owner_id == current_user.id or current_user.role == "admin"`.
- **Credentials & tokens**: Hash passwords with `hashlib.scrypt`; store only SHA-256 hashes of session tokens. Never commit `.db`, `.env`, or credentials.
- **Infinite scroll safety**: In `IntersectionObserver` feeds (e.g., `InfiniteCommunityFeed.tsx`), always guard `!initialLoaded || !hasMore || loading || error` so a failing endpoint never triggers an HTTP 429 retry loop.

## 4. UI / UX Standards
- **Theme**: Primary palette is **white & orange** (Light Mode default; Dark Mode toggle lives only in **Cài đặt**).
- **Concise copy**: Avoid unnecessary filler subtitles/descriptions under headings, KPIs, charts, and cards. Never leak CLI flags (`--yolo`, `--charts`, `--apply`) into user-facing UI labels.
- **Safe cleaning workflow**: Never place destructive `Apply Quarantine` right next to `Preview (Dry-run)` on the upload configuration screen. Show progressive presets (`An toàn`, `Cân bằng`, `Chặt`) with advanced sliders collapsed.
- **Background jobs**: Non-blocking scans display a compact bottom-right floating card and are tracked in **Your Work** (*Việc đang chạy* & *File đã chạy*).
- **Logout placement**: Logout button exists **only** inside **Cài đặt**.
- **Terms of Use**: Accessible via `TermsModal` from Footer, Auth screen, and bottom of the sidebar/taskbar.
- **Seamless marquee**: Use two identical `flex shrink-0 gap-4 pr-4` tracks (no outer `gap`) with `translate3d(-50%, 0, 0)` so wide screens never show blank gaps.

## 5. Verification & Git PR Workflow
- After frontend edits: run `Set-Location web; npm run build` (`tsc --noEmit && vite build`) and confirm **0 errors**.
- After backend edits: run `& "C:\Users\LOQ\AppData\Local\Python\bin\python.exe" -m unittest discover -s web/backend/tests -v` and verify **100% passed**.
- Always commit changes with Conventional Commits (`feat(...)`, `fix(...)`, `chore(...)`, `refactor(...)`, `docs(...)`).
- Remotes: push feature branch to `fork` (`diamondboyy06/vision-cleanse`) and open PR targeting `origin/main` (`MinhTriTM/vision-cleanse`).
