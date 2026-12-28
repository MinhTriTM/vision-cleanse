-- =====================================================================
-- VisionCleanse — SQL Schema cho User (Người dùng, Cài đặt & Phiên đăng nhập)
-- Tương thích SQLite (dùng trực tiếp với Python sqlite3) và dễ chuyển
-- sang PostgreSQL / MySQL.
-- Lưu ý bảo mật: chỉ lưu password_hash (Argon2/bcrypt), không lưu mật khẩu thô.
-- =====================================================================

PRAGMA foreign_keys = ON;

-- 1. Bảng người dùng: users
CREATE TABLE IF NOT EXISTS users (
    id             TEXT PRIMARY KEY,               -- UUID hoặc slug (vd: 'u-local-001')
    username       TEXT NOT NULL UNIQUE,           -- Tên đăng nhập duy nhất
    email          TEXT UNIQUE,                    -- Email (tùy chọn cho tài khoản local)
    password_hash  TEXT NOT NULL,                  -- Mật khẩu đã băm (Argon2 / bcrypt)

    -- Thông tin hiển thị (tab Profile)
    display_name   TEXT NOT NULL,                  -- Họ tên / tên hiển thị
    avatar_url     TEXT,                           -- Ảnh đại diện
    bio            TEXT NOT NULL DEFAULT '',       -- Giới thiệu ngắn
    organization   TEXT,                           -- Trường / nhóm nghiên cứu / công ty

    -- Phân quyền & trạng thái (soft-delete an toàn)
    role           TEXT NOT NULL DEFAULT 'user'
                   CHECK (role IN ('user', 'moderator', 'admin')),
    status         TEXT NOT NULL DEFAULT 'active'
                   CHECK (status IN ('active', 'suspended', 'deleted')),

    -- Hoạt động (hiển thị trên Trang chủ kiểu Kaggle)
    login_streak   INTEGER NOT NULL DEFAULT 1,
    longest_streak INTEGER NOT NULL DEFAULT 1,
    last_login_at  TEXT,
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Bảng cài đặt cá nhân (đồng bộ với tab "Cài đặt")
CREATE TABLE IF NOT EXISTS user_settings (
    user_id            TEXT PRIMARY KEY,
    theme              TEXT NOT NULL DEFAULT 'light'
                       CHECK (theme IN ('light', 'dark')),
    default_lang       TEXT NOT NULL DEFAULT 'vi'
                       CHECK (default_lang IN ('vi', 'en', 'zh')),
    default_dry_run    INTEGER NOT NULL DEFAULT 1, -- 1 = Dry-run an toàn (mặc định)
    default_near_mode  TEXT NOT NULL DEFAULT 'or'
                       CHECK (default_near_mode IN ('or', 'and')),
    default_phash_thr  INTEGER NOT NULL DEFAULT 10,
    default_dhash_thr  INTEGER NOT NULL DEFAULT 10,
    default_report_dir TEXT,
    updated_at         TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 3. Bảng phiên đăng nhập / token (hỗ trợ Remember Me & thu hồi phiên)
CREATE TABLE IF NOT EXISTS user_sessions (
    token_hash TEXT PRIMARY KEY,                   -- Hash của session token
    user_id    TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 4. Bảng lịch sử quét (đồng bộ với tab "Your Work" & chấm hoạt động Trang chủ)
CREATE TABLE IF NOT EXISTS scan_history (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL,
    dataset_name    TEXT NOT NULL,
    root_path       TEXT NOT NULL,
    report_path     TEXT,
    images_found    INTEGER NOT NULL DEFAULT 0,
    duplicate_groups INTEGER NOT NULL DEFAULT 0,
    label_conflicts INTEGER NOT NULL DEFAULT 0,
    dry_run         INTEGER NOT NULL DEFAULT 1,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Chỉ mục tối ưu truy vấn
CREATE INDEX IF NOT EXISTS idx_users_role           ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_status         ON users(status);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user   ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_scan_history_user    ON scan_history(user_id, created_at DESC);

-- =====================================================================
-- Dữ liệu mẫu (password_hash chỉ là placeholder, thay bằng hash thật khi tích hợp auth)
-- =====================================================================

INSERT OR IGNORE INTO users (
    id, username, email, password_hash, display_name, bio, organization, role, status, login_streak, longest_streak
) VALUES
(
    'local',
    'vision_user',
    'user@visioncleanse.local',
    'REPLACE_WITH_ARGON2_OR_BCRYPT_HASH',
    'Người dùng VisionCleanse',
    'Làm sạch & kiểm tra chất lượng dataset Computer Vision.',
    'Xử lý ảnh',
    'user',
    'active',
    1,
    7
),
(
    'u-admin-001',
    'admin',
    'admin@visioncleanse.local',
    'REPLACE_WITH_ARGON2_OR_BCRYPT_HASH',
    'Quản trị viên',
    'Quản lý dataset mẫu và preset cộng đồng.',
    'VisionCleanse Team',
    'admin',
    'active',
    3,
    14
);

INSERT OR IGNORE INTO user_settings (user_id, theme, default_lang, default_dry_run) VALUES
('local', 'light', 'vi', 1),
('u-admin-001', 'light', 'vi', 1);

-- Truy vấn mẫu: lấy profile + cài đặt của user đang hoạt động
-- SELECT u.id, u.username, u.display_name, u.avatar_url, u.bio, u.organization,
--        u.role, u.login_streak, u.longest_streak,
--        s.theme, s.default_lang, s.default_dry_run, s.default_near_mode
-- FROM users u
-- LEFT JOIN user_settings s ON s.user_id = u.id
-- WHERE u.id = 'local' AND u.status = 'active';
