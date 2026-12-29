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

-- 2. Bảng cài đặt cá nhân (đồng bộ với tab "Cài đặt" & mặc định khi quét)
CREATE TABLE IF NOT EXISTS user_settings (
    user_id            TEXT PRIMARY KEY,
    theme              TEXT NOT NULL DEFAULT 'light'
                       CHECK (theme IN ('light', 'dark')),
    default_lang       TEXT NOT NULL DEFAULT 'vi'
                       CHECK (default_lang IN ('vi', 'en', 'zh')),
    default_dry_run    INTEGER NOT NULL DEFAULT 1, -- 1 = Dry-run an toàn (mặc định)
    default_splits     TEXT NOT NULL DEFAULT 'train,val,test',
    default_hash_algo  TEXT NOT NULL DEFAULT 'md5'
                       CHECK (default_hash_algo IN ('md5', 'sha256')),
    default_near_mode  TEXT NOT NULL DEFAULT 'or'
                       CHECK (default_near_mode IN ('or', 'and')),
    default_phash_thr  INTEGER NOT NULL DEFAULT 10,
    default_dhash_thr  INTEGER NOT NULL DEFAULT 10,
    default_min_size   INTEGER NOT NULL DEFAULT 32,
    default_yolo       INTEGER NOT NULL DEFAULT 0,
    default_charts     INTEGER NOT NULL DEFAULT 0,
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

-- 4. Bảng lịch sử quét (đồng bộ với ScanRequest, CleanReport, tab "Your Work" & Trang chủ)
CREATE TABLE IF NOT EXISTS scan_history (
    id                      TEXT PRIMARY KEY,
    user_id                 TEXT NOT NULL,
    dataset_id              TEXT,                  -- FK tới datasets.id (nếu gắn dataset)
    dataset_name            TEXT NOT NULL,
    root_path               TEXT NOT NULL,
    report_path             TEXT,
    quarantine_dir          TEXT,
    manifest_path           TEXT,
    html_report_path        TEXT,

    -- Tham số quét (ScanRequest)
    splits                  TEXT NOT NULL DEFAULT 'train,val,test',
    phash_threshold         INTEGER NOT NULL DEFAULT 10,
    dhash_threshold         INTEGER NOT NULL DEFAULT 10,
    hash_algo               TEXT NOT NULL DEFAULT 'md5'
                            CHECK (hash_algo IN ('md5', 'sha256')),
    near_mode               TEXT NOT NULL DEFAULT 'or'
                            CHECK (near_mode IN ('or', 'and')),
    min_size                INTEGER NOT NULL DEFAULT 32,
    yolo_enabled            INTEGER NOT NULL DEFAULT 0,
    charts_enabled          INTEGER NOT NULL DEFAULT 0,
    lang                    TEXT NOT NULL DEFAULT 'vi'
                            CHECK (lang IN ('vi', 'en', 'zh')),
    dry_run                 INTEGER NOT NULL DEFAULT 1,

    -- Kết quả quét (CleanReport)
    is_clean                INTEGER NOT NULL DEFAULT 1,
    images_found            INTEGER NOT NULL DEFAULT 0,
    images_unreadable_count INTEGER NOT NULL DEFAULT 0,
    duplicate_groups        INTEGER NOT NULL DEFAULT 0,
    groups_exact            INTEGER NOT NULL DEFAULT 0,
    groups_near             INTEGER NOT NULL DEFAULT 0,
    to_quarantine           INTEGER NOT NULL DEFAULT 0,
    label_conflicts         INTEGER NOT NULL DEFAULT 0,
    health_errors           INTEGER NOT NULL DEFAULT 0,
    health_warnings         INTEGER NOT NULL DEFAULT 0,

    created_at              TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 5. Chi tiết phát hiện sức khỏe ảnh/nhãn theo từng phiên quét (HealthFinding)
CREATE TABLE IF NOT EXISTS scan_health_findings (
    id          TEXT PRIMARY KEY,
    scan_id     TEXT NOT NULL,
    severity    TEXT NOT NULL CHECK (severity IN ('error', 'warning', 'info')),
    check_code  TEXT NOT NULL,
    check_label TEXT,
    file_path   TEXT NOT NULL,
    detail      TEXT DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (scan_id) REFERENCES scan_history(id) ON DELETE CASCADE
);

-- 6. Chẩn đoán nhãn YOLO/COCO theo từng phiên quét (LabelDiagnostics)
CREATE TABLE IF NOT EXISTS scan_label_diagnostics (
    scan_id                TEXT PRIMARY KEY,
    label_files            INTEGER NOT NULL DEFAULT 0,
    lines_scanned          INTEGER NOT NULL DEFAULT 0,
    malformed_lines        INTEGER NOT NULL DEFAULT 0,
    empty_label_files      INTEGER NOT NULL DEFAULT 0,
    empty_label_rate       REAL,
    unknown_class_ids_json TEXT,
    FOREIGN KEY (scan_id) REFERENCES scan_history(id) ON DELETE CASCADE
);

-- 7. Nhật ký tệp trong Quarantine / Manifest (hỗ trợ Restore / Undo)
CREATE TABLE IF NOT EXISTS quarantine_entries (
    id               TEXT PRIMARY KEY,
    scan_id          TEXT,
    dataset_id       TEXT,
    user_id          TEXT NOT NULL,
    original_path    TEXT NOT NULL,
    quarantined_path TEXT NOT NULL,
    kept_path        TEXT,
    reason           TEXT DEFAULT '',
    status           TEXT NOT NULL DEFAULT 'quarantined'
                     CHECK (status IN ('quarantined', 'restored', 'deleted')),
    restored_at      TEXT,
    created_at       TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (scan_id) REFERENCES scan_history(id) ON DELETE SET NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 8. Thông báo người dùng (đồng bộ với biểu tượng chuông trên Header)
CREATE TABLE IF NOT EXISTS notifications (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL,
    type        TEXT NOT NULL DEFAULT 'system'
                CHECK (type IN ('system', 'scan', 'quarantine', 'community', 'badge', 'security')),
    title       TEXT NOT NULL,
    body        TEXT NOT NULL DEFAULT '',
    target_type TEXT,                              -- 'dataset' | 'post' | 'scan' | 'profile'
    target_id   TEXT,
    is_read     INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 9. Danh mục ảnh được lập chỉ mục cho giao diện Gallery quy mô lớn (100k+ ảnh)
CREATE TABLE IF NOT EXISTS scan_gallery_items (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_id     TEXT NOT NULL,
    path        TEXT NOT NULL,
    filename    TEXT NOT NULL,
    split       TEXT NOT NULL DEFAULT '',
    label       TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL CHECK (status IN ('kept', 'removed', 'conflict', 'corrupt')),
    is_blank    INTEGER NOT NULL DEFAULT 0,
    is_tiny     INTEGER NOT NULL DEFAULT 0,
    has_issue   INTEGER NOT NULL DEFAULT 0,
    width       INTEGER NOT NULL DEFAULT 0,
    height      INTEGER NOT NULL DEFAULT 0,
    size_bytes  INTEGER NOT NULL DEFAULT 0,
    group_id    INTEGER,
    kept_path   TEXT,
    reason      TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (scan_id) REFERENCES scan_history(id) ON DELETE CASCADE
);

-- Chỉ mục tối ưu truy vấn
CREATE INDEX IF NOT EXISTS idx_users_role               ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_status             ON users(status);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user       ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_scan_history_user        ON scan_history(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scan_findings_scan       ON scan_health_findings(scan_id, severity);
CREATE INDEX IF NOT EXISTS idx_quarantine_user_status   ON quarantine_entries(user_id, status);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read  ON notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gallery_scan_status      ON scan_gallery_items(scan_id, status, id);
CREATE INDEX IF NOT EXISTS idx_gallery_scan_split       ON scan_gallery_items(scan_id, split, status);
CREATE INDEX IF NOT EXISTS idx_gallery_scan_blank       ON scan_gallery_items(scan_id, is_blank) WHERE is_blank = 1;
CREATE INDEX IF NOT EXISTS idx_gallery_scan_tiny        ON scan_gallery_items(scan_id, is_tiny) WHERE is_tiny = 1;
CREATE INDEX IF NOT EXISTS idx_gallery_scan_issue       ON scan_gallery_items(scan_id, has_issue) WHERE has_issue = 1;
CREATE INDEX IF NOT EXISTS idx_gallery_scan_fname       ON scan_gallery_items(scan_id, filename);

-- Truy vấn mẫu: lấy profile + cài đặt của user đang hoạt động
-- SELECT u.id, u.username, u.display_name, u.avatar_url, u.bio, u.organization,
--        u.role, u.login_streak, u.longest_streak,
--        s.theme, s.default_lang, s.default_dry_run, s.default_near_mode
-- FROM users u
-- LEFT JOIN user_settings s ON s.user_id = u.id
-- WHERE u.id = ? AND u.status = 'active';
