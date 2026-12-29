-- =====================================================================
-- VisionCleanse — Production Schema & Core Business Logic (PostgreSQL 16+)
-- Nguyên tắc thiết kế áp dụng:
--   1. Ràng buộc chặt: NOT NULL, PRIMARY KEY, FOREIGN KEY, UNIQUE, CHECK.
--   2. Kiểu dữ liệu chuẩn PostgreSQL: TIMESTAMPTZ (UTC), BOOLEAN, BIGINT,
--      NUMERIC(5,2) cho tỷ lệ %, JSONB cho metadata có cấu trúc.
--   3. Không lưu BLOB ảnh/video trực tiếp trong DB — chỉ lưu path/URL.
--   4. Mọi thao tác ghi >= 2 bảng bọc trong transaction (PL/pgSQL / BEGIN..COMMIT).
--   5. Truy vấn thống kê giữ SARGable: dùng khoảng thời gian >= AND <,
--      tuyệt đối KHÔNG bọc hàm lên cột occurred_at trong WHERE.
--   6. Không tạo dữ liệu ảo của người dùng; chỉ seed metadata tham chiếu.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1. USERS, SETTINGS, SESSIONS & NOTIFICATIONS
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id             VARCHAR(64)  PRIMARY KEY,
    username       VARCHAR(64)  NOT NULL UNIQUE,
    email          VARCHAR(255) UNIQUE,
    password_hash  TEXT         NOT NULL,            -- scrypt / Argon2id hash
    display_name   VARCHAR(120) NOT NULL,
    avatar_url     TEXT,
    bio            TEXT         NOT NULL DEFAULT '',
    organization   VARCHAR(160),
    role           VARCHAR(20)  NOT NULL DEFAULT 'user'
                   CHECK (role IN ('user', 'moderator', 'admin')),
    status         VARCHAR(20)  NOT NULL DEFAULT 'active'
                   CHECK (status IN ('active', 'suspended', 'deleted')),
    login_streak   INTEGER      NOT NULL DEFAULT 1 CHECK (login_streak >= 0),
    longest_streak INTEGER      NOT NULL DEFAULT 1 CHECK (longest_streak >= 0),
    last_login_at  TIMESTAMPTZ,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_settings (
    user_id            VARCHAR(64)  PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    theme              VARCHAR(10)  NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark')),
    default_lang       VARCHAR(5)   NOT NULL DEFAULT 'vi' CHECK (default_lang IN ('vi', 'en', 'zh')),
    default_dry_run    BOOLEAN      NOT NULL DEFAULT TRUE,
    default_splits     VARCHAR(120) NOT NULL DEFAULT 'train,val,test',
    default_hash_algo  VARCHAR(10)  NOT NULL DEFAULT 'md5' CHECK (default_hash_algo IN ('md5', 'sha256')),
    default_near_mode  VARCHAR(5)   NOT NULL DEFAULT 'or' CHECK (default_near_mode IN ('or', 'and')),
    default_phash_thr  SMALLINT     NOT NULL DEFAULT 10 CHECK (default_phash_thr BETWEEN 0 AND 64),
    default_dhash_thr  SMALLINT     NOT NULL DEFAULT 10 CHECK (default_dhash_thr BETWEEN 0 AND 64),
    default_min_size   INTEGER      NOT NULL DEFAULT 32 CHECK (default_min_size >= 1),
    default_yolo       BOOLEAN      NOT NULL DEFAULT FALSE,
    default_charts     BOOLEAN      NOT NULL DEFAULT FALSE,
    default_report_dir TEXT,
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_sessions (
    token_hash CHAR(64)    PRIMARY KEY,              -- SHA-256 hex của session token
    user_id    VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------
-- 2. RBAC & AUDIT LOG
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
    id          VARCHAR(32)  PRIMARY KEY,
    name        VARCHAR(80)  NOT NULL,
    description TEXT         NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS permissions (
    code        VARCHAR(64)  PRIMARY KEY,
    module      VARCHAR(32)  NOT NULL,
    description TEXT         NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS role_permissions (
    role_id         VARCHAR(32) NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission_code VARCHAR(64) NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
    PRIMARY KEY (role_id, permission_code)
);

CREATE TABLE IF NOT EXISTS user_roles (
    user_id     VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_id     VARCHAR(32) NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    assigned_by VARCHAR(64) REFERENCES users(id) ON DELETE SET NULL,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, role_id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id          VARCHAR(64) PRIMARY KEY,
    actor_id    VARCHAR(64) REFERENCES users(id) ON DELETE SET NULL,
    action      VARCHAR(64) NOT NULL,                -- vd: 'quarantine:apply', 'quarantine:restore'
    target_type VARCHAR(32) NOT NULL,
    target_id   VARCHAR(64),
    detail_json JSONB       NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------
-- 3. DATASETS, ACL, TAGS, BOOKMARKS & EVENTS (THỐNG KÊ THÁNG / NĂM)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS datasets (
    id                 VARCHAR(64)  PRIMARY KEY,
    owner_id           VARCHAR(64)  REFERENCES users(id) ON DELETE SET NULL,
    title              VARCHAR(200) NOT NULL,
    description        TEXT         NOT NULL DEFAULT '',
    thumbnail_url      TEXT,
    thumbnail_gradient VARCHAR(160),
    source_path        TEXT,
    report_path        TEXT,
    source_type        VARCHAR(20)  NOT NULL DEFAULT 'device_zip'
                       CHECK (source_type IN ('device_zip', 'device_folder', 'google_drive', 'saved')),
    visibility         VARCHAR(16)  NOT NULL DEFAULT 'private'
                       CHECK (visibility IN ('public', 'unlisted', 'private')),
    samples_count      BIGINT       NOT NULL DEFAULT 0 CHECK (samples_count >= 0),
    size_bytes         BIGINT       NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
    format             VARCHAR(32)  NOT NULL DEFAULT 'YOLO',
    author             VARCHAR(160) NOT NULL,
    version            VARCHAR(32)  NOT NULL DEFAULT 'v1.0',
    license            VARCHAR(64)  NOT NULL DEFAULT 'Nội bộ',
    is_labeled         BOOLEAN      NOT NULL DEFAULT FALSE,
    missing_rate       NUMERIC(5,2) NOT NULL DEFAULT 0.00 CHECK (missing_rate BETWEEN 0 AND 100),
    quality_score      SMALLINT     CHECK (quality_score BETWEEN 0 AND 100),
    -- Bộ đếm cache: luôn cập nhật nguyên tử qua UPDATE ... SET col = col + 1
    views_count        BIGINT       NOT NULL DEFAULT 0 CHECK (views_count >= 0),
    usage_count        BIGINT       NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
    downloads_count    BIGINT       NOT NULL DEFAULT 0 CHECK (downloads_count >= 0),
    stars_count        BIGINT       NOT NULL DEFAULT 0 CHECK (stars_count >= 0),
    notebooks_count    BIGINT       NOT NULL DEFAULT 0 CHECK (notebooks_count >= 0),
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dataset_access (
    dataset_id   VARCHAR(64) NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    user_id      VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    access_level VARCHAR(16) NOT NULL CHECK (access_level IN ('viewer', 'editor', 'owner')),
    granted_by   VARCHAR(64) REFERENCES users(id) ON DELETE SET NULL,
    granted_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (dataset_id, user_id)
);

CREATE TABLE IF NOT EXISTS dataset_tags (
    dataset_id VARCHAR(64) NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    tag        VARCHAR(64) NOT NULL,
    PRIMARY KEY (dataset_id, tag)
);

CREATE TABLE IF NOT EXISTS saved_datasets (
    user_id    VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dataset_id VARCHAR(64) NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    saved_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, dataset_id)
);

CREATE TABLE IF NOT EXISTS dataset_stars (
    user_id    VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dataset_id VARCHAR(64) NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    starred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, dataset_id)
);

-- Bảng sự kiện gốc phục vụ biểu đồ Tổng số người xem & sử dụng theo tháng / năm
CREATE TABLE IF NOT EXISTS dataset_events (
    id          VARCHAR(64) PRIMARY KEY,
    dataset_id  VARCHAR(64) NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    user_id     VARCHAR(64) REFERENCES users(id) ON DELETE SET NULL,
    event_type  VARCHAR(16) NOT NULL CHECK (event_type IN ('view', 'download', 'use')),
    source      VARCHAR(20) NOT NULL DEFAULT 'direct'
                CHECK (source IN ('home', 'search', 'community', 'direct')),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------
-- 4. CORE WORKFLOW: SCAN HISTORY, HEALTH FINDINGS, DIAGNOSTICS, QUARANTINE
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS scan_history (
    id                      VARCHAR(64)  PRIMARY KEY,
    user_id                 VARCHAR(64)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dataset_id              VARCHAR(64)  REFERENCES datasets(id) ON DELETE SET NULL,
    dataset_name            VARCHAR(200) NOT NULL,
    root_path               TEXT         NOT NULL,
    report_path             TEXT,
    quarantine_dir          TEXT,
    manifest_path           TEXT,
    html_report_path        TEXT,
    splits                  VARCHAR(120) NOT NULL DEFAULT 'train,val,test',
    phash_threshold         SMALLINT     NOT NULL DEFAULT 10 CHECK (phash_threshold BETWEEN 0 AND 64),
    dhash_threshold         SMALLINT     NOT NULL DEFAULT 10 CHECK (dhash_threshold BETWEEN 0 AND 64),
    hash_algo               VARCHAR(10)  NOT NULL DEFAULT 'md5' CHECK (hash_algo IN ('md5', 'sha256')),
    near_mode               VARCHAR(5)   NOT NULL DEFAULT 'or' CHECK (near_mode IN ('or', 'and')),
    min_size                INTEGER      NOT NULL DEFAULT 32 CHECK (min_size >= 1),
    yolo_enabled            BOOLEAN      NOT NULL DEFAULT FALSE,
    charts_enabled          BOOLEAN      NOT NULL DEFAULT FALSE,
    lang                    VARCHAR(5)   NOT NULL DEFAULT 'vi' CHECK (lang IN ('vi', 'en', 'zh')),
    dry_run                 BOOLEAN      NOT NULL DEFAULT TRUE,
    is_clean                BOOLEAN      NOT NULL DEFAULT TRUE,
    images_found            INTEGER      NOT NULL DEFAULT 0 CHECK (images_found >= 0),
    images_unreadable_count INTEGER      NOT NULL DEFAULT 0 CHECK (images_unreadable_count >= 0),
    duplicate_groups        INTEGER      NOT NULL DEFAULT 0 CHECK (duplicate_groups >= 0),
    groups_exact            INTEGER      NOT NULL DEFAULT 0 CHECK (groups_exact >= 0),
    groups_near             INTEGER      NOT NULL DEFAULT 0 CHECK (groups_near >= 0),
    to_quarantine           INTEGER      NOT NULL DEFAULT 0 CHECK (to_quarantine >= 0),
    label_conflicts         INTEGER      NOT NULL DEFAULT 0 CHECK (label_conflicts >= 0),
    health_errors           INTEGER      NOT NULL DEFAULT 0 CHECK (health_errors >= 0),
    health_warnings         INTEGER      NOT NULL DEFAULT 0 CHECK (health_warnings >= 0),
    created_at              TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scan_health_findings (
    id          VARCHAR(64) PRIMARY KEY,
    scan_id     VARCHAR(64) NOT NULL REFERENCES scan_history(id) ON DELETE CASCADE,
    severity    VARCHAR(16) NOT NULL CHECK (severity IN ('error', 'warning', 'info')),
    check_code  VARCHAR(64) NOT NULL,
    check_label VARCHAR(160),
    file_path   TEXT        NOT NULL,
    detail      TEXT        NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scan_gallery_items (
    id          BIGSERIAL    PRIMARY KEY,
    scan_id     VARCHAR(64)  NOT NULL REFERENCES scan_history(id) ON DELETE CASCADE,
    path        TEXT         NOT NULL,
    filename    VARCHAR(255) NOT NULL,
    split       VARCHAR(32)  NOT NULL DEFAULT '',
    label       VARCHAR(255) NOT NULL DEFAULT '',
    status      VARCHAR(16)  NOT NULL CHECK (status IN ('kept', 'removed', 'conflict', 'corrupt')),
    is_blank    BOOLEAN      NOT NULL DEFAULT FALSE,
    is_tiny     BOOLEAN      NOT NULL DEFAULT FALSE,
    has_issue   BOOLEAN      NOT NULL DEFAULT FALSE,
    width       INTEGER      NOT NULL DEFAULT 0 CHECK (width >= 0),
    height      INTEGER      NOT NULL DEFAULT 0 CHECK (height >= 0),
    size_bytes  BIGINT       NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
    group_id    INTEGER,
    kept_path   TEXT,
    reason      TEXT         NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_gallery_scan_status ON scan_gallery_items (scan_id, status, id);
CREATE INDEX IF NOT EXISTS idx_gallery_scan_split  ON scan_gallery_items (scan_id, split, status);
CREATE INDEX IF NOT EXISTS idx_gallery_scan_fname  ON scan_gallery_items (scan_id, filename);

CREATE TABLE IF NOT EXISTS scan_label_diagnostics (
    scan_id                VARCHAR(64) PRIMARY KEY REFERENCES scan_history(id) ON DELETE CASCADE,
    label_files            INTEGER     NOT NULL DEFAULT 0 CHECK (label_files >= 0),
    lines_scanned          INTEGER     NOT NULL DEFAULT 0 CHECK (lines_scanned >= 0),
    malformed_lines        INTEGER     NOT NULL DEFAULT 0 CHECK (malformed_lines >= 0),
    empty_label_files      INTEGER     NOT NULL DEFAULT 0 CHECK (empty_label_files >= 0),
    empty_label_rate       NUMERIC(5,2) CHECK (empty_label_rate BETWEEN 0 AND 100),
    unknown_class_ids_json JSONB       NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS quarantine_entries (
    id               VARCHAR(64) PRIMARY KEY,
    scan_id          VARCHAR(64) REFERENCES scan_history(id) ON DELETE SET NULL,
    dataset_id       VARCHAR(64) REFERENCES datasets(id) ON DELETE SET NULL,
    user_id          VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    original_path    TEXT        NOT NULL,
    quarantined_path TEXT        NOT NULL,
    kept_path        TEXT,
    reason           TEXT        NOT NULL DEFAULT '',
    status           VARCHAR(16) NOT NULL DEFAULT 'quarantined'
                     CHECK (status IN ('quarantined', 'restored', 'deleted')),
    restored_at      TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
    id          VARCHAR(64)  PRIMARY KEY,
    user_id     VARCHAR(64)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type        VARCHAR(24)  NOT NULL DEFAULT 'system'
                CHECK (type IN ('system', 'scan', 'quarantine', 'community', 'badge', 'security')),
    title       VARCHAR(200) NOT NULL,
    body        TEXT         NOT NULL DEFAULT '',
    target_type VARCHAR(32),
    target_id   VARCHAR(64),
    is_read     BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------
-- 5. COMMUNITY: POSTS, COMMENTS, LIKES & CLEANING PRESETS
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS posts (
    id             VARCHAR(64)  PRIMARY KEY,
    author_id      VARCHAR(64)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dataset_id     VARCHAR(64)  REFERENCES datasets(id) ON DELETE SET NULL,
    title          VARCHAR(240) NOT NULL,
    content        TEXT         NOT NULL,
    category       VARCHAR(24)  NOT NULL DEFAULT 'discussion'
                   CHECK (category IN ('discussion', 'showcase', 'preset', 'question', 'guide')),
    visibility     VARCHAR(16)  NOT NULL DEFAULT 'public'
                   CHECK (visibility IN ('public', 'unlisted', 'private')),
    status         VARCHAR(16)  NOT NULL DEFAULT 'published'
                   CHECK (status IN ('draft', 'pending', 'published', 'hidden', 'deleted')),
    views_count    BIGINT       NOT NULL DEFAULT 0 CHECK (views_count >= 0),
    likes_count    BIGINT       NOT NULL DEFAULT 0 CHECK (likes_count >= 0),
    comments_count BIGINT       NOT NULL DEFAULT 0 CHECK (comments_count >= 0),
    saves_count    BIGINT       NOT NULL DEFAULT 0 CHECK (saves_count >= 0),
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS post_comments (
    id         VARCHAR(64) PRIMARY KEY,
    post_id    VARCHAR(64) NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    author_id  VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_id  VARCHAR(64) REFERENCES post_comments(id) ON DELETE CASCADE,
    content    TEXT        NOT NULL,
    status     VARCHAR(16) NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden', 'deleted')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS post_media (
    id         VARCHAR(64) PRIMARY KEY,
    post_id    VARCHAR(64) NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    media_url  TEXT        NOT NULL,
    caption    TEXT        NOT NULL DEFAULT '',
    sort_order INTEGER     NOT NULL DEFAULT 0 CHECK (sort_order >= 0)
);

CREATE TABLE IF NOT EXISTS post_tags (
    post_id VARCHAR(64) NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    tag     VARCHAR(64) NOT NULL,
    PRIMARY KEY (post_id, tag)
);

CREATE TABLE IF NOT EXISTS post_likes (
    user_id    VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    post_id    VARCHAR(64) NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, post_id)
);

CREATE TABLE IF NOT EXISTS saved_posts (
    user_id  VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    post_id  VARCHAR(64) NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, post_id)
);

CREATE TABLE IF NOT EXISTS cleaning_presets (
    id              VARCHAR(64)  PRIMARY KEY,
    author_id       VARCHAR(64)  REFERENCES users(id) ON DELETE SET NULL,
    title           VARCHAR(200) NOT NULL,
    tag             VARCHAR(40)  NOT NULL DEFAULT 'Chung',
    phash_threshold SMALLINT     NOT NULL DEFAULT 10 CHECK (phash_threshold BETWEEN 0 AND 64),
    dhash_threshold SMALLINT     NOT NULL DEFAULT 10 CHECK (dhash_threshold BETWEEN 0 AND 64),
    near_mode       VARCHAR(5)   NOT NULL DEFAULT 'or' CHECK (near_mode IN ('or', 'and')),
    hash_algo       VARCHAR(10)  NOT NULL DEFAULT 'md5' CHECK (hash_algo IN ('md5', 'sha256')),
    min_size        INTEGER      NOT NULL DEFAULT 32 CHECK (min_size >= 1),
    yolo_enabled    BOOLEAN      NOT NULL DEFAULT FALSE,
    charts_enabled  BOOLEAN      NOT NULL DEFAULT FALSE,
    is_public       BOOLEAN      NOT NULL DEFAULT TRUE,
    sort_order      INTEGER      NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------
-- 6. PROFILE, ACTIVITY & ACHIEVEMENTS
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_profiles (
    user_id         VARCHAR(64)  PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    full_name       VARCHAR(160),
    headline        VARCHAR(240) NOT NULL DEFAULT '',
    cover_url       TEXT,
    location        VARCHAR(120),
    website_url     TEXT,
    github_url      TEXT,
    kaggle_url      TEXT,
    scholar_url     TEXT,
    is_public       BOOLEAN      NOT NULL DEFAULT TRUE,
    followers_count INTEGER      NOT NULL DEFAULT 0 CHECK (followers_count >= 0),
    following_count INTEGER      NOT NULL DEFAULT 0 CHECK (following_count >= 0),
    datasets_count  INTEGER      NOT NULL DEFAULT 0 CHECK (datasets_count >= 0),
    posts_count     INTEGER      NOT NULL DEFAULT 0 CHECK (posts_count >= 0),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_activity_daily (
    user_id       VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    activity_date DATE        NOT NULL,
    scans_count   INTEGER     NOT NULL DEFAULT 0 CHECK (scans_count >= 0),
    uploads_count INTEGER     NOT NULL DEFAULT 0 CHECK (uploads_count >= 0),
    posts_count   INTEGER     NOT NULL DEFAULT 0 CHECK (posts_count >= 0),
    reviews_count INTEGER     NOT NULL DEFAULT 0 CHECK (reviews_count >= 0),
    PRIMARY KEY (user_id, activity_date)
);

CREATE TABLE IF NOT EXISTS user_skills (
    user_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    skill   VARCHAR(80) NOT NULL,
    PRIMARY KEY (user_id, skill)
);

CREATE TABLE IF NOT EXISTS user_follows (
    follower_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    followee_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (follower_id, followee_id),
    CHECK (follower_id <> followee_id)
);

CREATE TABLE IF NOT EXISTS user_pinned_items (
    id          VARCHAR(64)  PRIMARY KEY,
    user_id     VARCHAR(64)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dataset_id  VARCHAR(64)  REFERENCES datasets(id) ON DELETE SET NULL,
    title       VARCHAR(160) NOT NULL,
    description TEXT         NOT NULL DEFAULT '',
    visibility  VARCHAR(16)  NOT NULL DEFAULT 'Public'
                CHECK (visibility IN ('Public', 'Internal', 'Private')),
    forked_from VARCHAR(160),
    tag_label   VARCHAR(64)  NOT NULL DEFAULT 'YOLO',
    dot_color   VARCHAR(48)  NOT NULL DEFAULT 'bg-orange-500',
    target_url  TEXT,
    sort_order  INTEGER      NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_social_links (
    id         VARCHAR(64)  PRIMARY KEY,
    user_id    VARCHAR(64)  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform   VARCHAR(24)  NOT NULL
               CHECK (platform IN ('github', 'orcid', 'facebook', 'linkedin', 'scholar', 'kaggle', 'website')),
    label      VARCHAR(120) NOT NULL,
    url        TEXT         NOT NULL,
    sort_order INTEGER      NOT NULL DEFAULT 0 CHECK (sort_order >= 0)
);

CREATE TABLE IF NOT EXISTS user_activity_summary (
    user_id       VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    year          SMALLINT    NOT NULL CHECK (year BETWEEN 2000 AND 2200),
    scans_total   INTEGER     NOT NULL DEFAULT 0 CHECK (scans_total >= 0),
    dedup_total   INTEGER     NOT NULL DEFAULT 0 CHECK (dedup_total >= 0),
    reviews_total INTEGER     NOT NULL DEFAULT 0 CHECK (reviews_total >= 0),
    posts_total   INTEGER     NOT NULL DEFAULT 0 CHECK (posts_total >= 0),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, year)
);

CREATE TABLE IF NOT EXISTS achievements (
    id          VARCHAR(64)  PRIMARY KEY,
    title       VARCHAR(120) NOT NULL,
    description TEXT         NOT NULL DEFAULT '',
    icon_name   VARCHAR(48)  NOT NULL DEFAULT 'award',
    badge_color VARCHAR(64)  NOT NULL DEFAULT 'from-orange-500 to-amber-400'
);

CREATE TABLE IF NOT EXISTS user_achievements (
    user_id        VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    achievement_id VARCHAR(64) NOT NULL REFERENCES achievements(id) ON DELETE CASCADE,
    level_count    INTEGER     NOT NULL DEFAULT 1 CHECK (level_count >= 1),
    unlocked_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, achievement_id)
);

-- ---------------------------------------------------------------------
-- 7. INDEXES (TỐI ƯU PHÂN TRANG, LỌC & THỐNG KÊ SARGABLE)
-- ---------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_users_role_status       ON users (role, status);
CREATE INDEX IF NOT EXISTS idx_sessions_user_expires   ON user_sessions (user_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_datasets_public_feed    ON datasets (updated_at DESC, id DESC)
    WHERE visibility = 'public';
CREATE INDEX IF NOT EXISTS idx_datasets_owner          ON datasets (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_dataset_access_user     ON dataset_access (user_id, dataset_id);
CREATE INDEX IF NOT EXISTS idx_datasets_format         ON datasets (format);
CREATE INDEX IF NOT EXISTS idx_dataset_tags_tag        ON dataset_tags (tag);
-- Index hỗ trợ range scan SARGable trên occurred_at (không bọc hàm)
CREATE INDEX IF NOT EXISTS idx_dataset_events_range    ON dataset_events (occurred_at, event_type, dataset_id);
CREATE INDEX IF NOT EXISTS idx_scan_history_user_date  ON scan_history (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scan_findings_scan      ON scan_health_findings (scan_id, severity);
CREATE INDEX IF NOT EXISTS idx_quarantine_user_status  ON quarantine_entries (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor        ON audit_logs (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_unread    ON notifications (user_id, created_at DESC)
    WHERE is_read = FALSE;
CREATE INDEX IF NOT EXISTS idx_posts_public_feed       ON posts (created_at DESC, id DESC)
    WHERE status = 'published' AND visibility = 'public';
CREATE INDEX IF NOT EXISTS idx_post_tags_tag           ON post_tags (tag);
CREATE INDEX IF NOT EXISTS idx_user_follows_followee   ON user_follows (followee_id);
CREATE INDEX IF NOT EXISTS idx_pinned_items_user       ON user_pinned_items (user_id, sort_order ASC);
CREATE INDEX IF NOT EXISTS idx_user_skills_skill       ON user_skills (skill);
CREATE INDEX IF NOT EXISTS idx_social_links_user       ON user_social_links (user_id, sort_order ASC);

-- ---------------------------------------------------------------------
-- 8. METADATA THAM CHIẾU (RBAC, HUY HIỆU, PRESET CHUẨN)
-- ---------------------------------------------------------------------
INSERT INTO roles (id, name, description) VALUES
    ('user',      'Người dùng',      'Upload, quét Dry-run, xem và lưu dataset cá nhân hoặc công khai.'),
    ('moderator', 'Kiểm duyệt viên', 'Duyệt dataset/preset cộng đồng và hỗ trợ rà soát xung đột nhãn.'),
    ('admin',     'Quản trị viên',   'Toàn quyền quản lý người dùng, phân quyền, dataset và hệ thống.')
ON CONFLICT (id) DO NOTHING;

INSERT INTO permissions (code, module, description) VALUES
    ('dataset:view',       'dataset',    'Xem danh sách và chi tiết dataset'),
    ('dataset:create',     'dataset',    'Tạo / upload dataset mới'),
    ('dataset:scan',       'dataset',    'Chạy quét trùng lặp & sức khỏe (Dry-run)'),
    ('dataset:edit_own',   'dataset',    'Sửa metadata / nhãn dataset do mình sở hữu'),
    ('dataset:edit_any',   'dataset',    'Sửa bất kỳ dataset nào'),
    ('dataset:delete_any', 'dataset',    'Xóa (soft-delete) bất kỳ dataset nào'),
    ('quarantine:apply',   'quarantine', 'Áp dụng chuyển file trùng vào quarantine'),
    ('quarantine:restore', 'quarantine', 'Khôi phục file từ quarantine (Undo manifest)'),
    ('community:publish',  'community',  'Đăng dataset hoặc preset lên Cộng đồng'),
    ('community:moderate', 'community',  'Duyệt / ẩn dataset hoặc preset trên Cộng đồng'),
    ('user:manage',        'user',       'Quản lý tài khoản và cấp/thu hồi vai trò'),
    ('system:settings',    'system',     'Thay đổi cấu hình hệ thống & xem audit log')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_code) VALUES
    ('user', 'dataset:view'),
    ('user', 'dataset:create'),
    ('user', 'dataset:scan'),
    ('user', 'dataset:edit_own'),
    ('user', 'quarantine:apply'),
    ('user', 'quarantine:restore'),
    ('user', 'community:publish'),
    ('moderator', 'dataset:view'),
    ('moderator', 'dataset:create'),
    ('moderator', 'dataset:scan'),
    ('moderator', 'dataset:edit_own'),
    ('moderator', 'dataset:edit_any'),
    ('moderator', 'quarantine:apply'),
    ('moderator', 'quarantine:restore'),
    ('moderator', 'community:publish'),
    ('moderator', 'community:moderate')
ON CONFLICT DO NOTHING;

INSERT INTO role_permissions (role_id, permission_code)
SELECT 'admin', code FROM permissions
ON CONFLICT DO NOTHING;

INSERT INTO achievements (id, title, description, icon_name, badge_color) VALUES
    ('dry-run-safe',     'Dry-run Safe',             'Hoàn thành phiên quét kiểm tra an toàn trước khi quarantine.', 'shield-check',     'from-orange-500 to-amber-400'),
    ('clean-streak',     'Clean Streak',             'Duy trì hoạt động làm sạch dataset nhiều ngày liên tiếp.',    'sparkles',         'from-amber-400 to-yellow-300'),
    ('contributor',      'Contributor',              'Đóng góp dataset hoặc preset cấu hình cho Cộng đồng.',         'award',            'from-orange-600 to-rose-400'),
    ('dataset-pioneer',  'Người tiên phong Dataset', 'Chia sẻ bộ dữ liệu sạch, đầy đủ giấy phép lên Cộng đồng.',     'database',         'from-orange-500 to-orange-300'),
    ('community-mentor', 'Cố vấn Cộng đồng',         'Viết hướng dẫn, chia sẻ preset và hỗ trợ thành viên.',         'heart-handshake',  'from-amber-500 to-orange-400'),
    ('label-guardian',   'Người giữ chuẩn nhãn',     'Rà soát và xử lý chính xác các nhóm xung đột nhãn.',           'check-circle',     'from-emerald-500 to-teal-400'),
    ('open-source-hero', 'Cống hiến mã nguồn mở',    'Đóng góp mã nguồn, benchmark hoặc báo lỗi cho VisionCleanse.',  'git-pull-request', 'from-rose-500 to-orange-400')
ON CONFLICT (id) DO NOTHING;

INSERT INTO cleaning_presets
    (id, author_id, title, tag, phash_threshold, dhash_threshold, near_mode, hash_algo, min_size, yolo_enabled, charts_enabled, is_public, sort_order)
VALUES
    ('preset-yolo-field',   NULL, 'Preset ảnh thực địa (YOLO)',                  'Phổ biến', 10, 10, 'or',  'md5',    32, TRUE,  FALSE, TRUE, 1),
    ('preset-video-frames', NULL, 'Preset cắt frame từ video',                   'Video',     6,  8, 'and', 'md5',    32, FALSE, FALSE, TRUE, 2),
    ('preset-medical',      NULL, 'Preset dataset y tế / ảnh chụp giống bố cục', 'Chặt chẽ',  4,  4, 'and', 'sha256', 64, TRUE,  FALSE, TRUE, 3)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------
-- 9. CORE BUSINESS FUNCTIONS (TRANSACTIONAL & SARGABLE)
-- ---------------------------------------------------------------------

-- 9.1. Ghi sự kiện xem / tải / sử dụng dataset + cập nhật bộ đếm nguyên tử
-- Chống race condition khi nhiều request tăng views_count / usage_count cùng lúc.
CREATE OR REPLACE FUNCTION fn_record_dataset_event(
    p_event_id   VARCHAR(64),
    p_dataset_id VARCHAR(64),
    p_user_id    VARCHAR(64),
    p_event_type VARCHAR(16),
    p_source     VARCHAR(20) DEFAULT 'direct'
) RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO dataset_events (id, dataset_id, user_id, event_type, source)
    VALUES (p_event_id, p_dataset_id, p_user_id, p_event_type, p_source);

    IF p_event_type = 'view' THEN
        UPDATE datasets
        SET views_count = views_count + 1,
            updated_at  = NOW()
        WHERE id = p_dataset_id;
    ELSIF p_event_type = 'download' THEN
        UPDATE datasets
        SET downloads_count = downloads_count + 1,
            usage_count     = usage_count + 1,
            updated_at      = NOW()
        WHERE id = p_dataset_id;
    ELSIF p_event_type = 'use' THEN
        UPDATE datasets
        SET usage_count = usage_count + 1,
            updated_at  = NOW()
        WHERE id = p_dataset_id;
    END IF;
END;
$$;

-- 9.2. Thống kê Người xem & Người sử dụng THEO THÁNG (T1..T12) — SARGable
-- Không bọc hàm lên occurred_at trong WHERE -> tận dụng idx_dataset_events_range.
CREATE OR REPLACE FUNCTION fn_get_dataset_metrics_monthly(
    p_year     INTEGER,
    p_owner_id VARCHAR(64) DEFAULT NULL
) RETURNS TABLE (
    month_num   INTEGER,
    month_label TEXT,
    views       BIGINT,
    usages      BIGINT
)
LANGUAGE sql
STABLE
AS $$
    WITH bounds AS (
        SELECT
            make_timestamptz(p_year, 1, 1, 0, 0, 0, 'UTC')     AS start_ts,
            make_timestamptz(p_year + 1, 1, 1, 0, 0, 0, 'UTC') AS end_ts
    ),
    months AS (
        SELECT generate_series(1, 12) AS m
    ),
    agg AS (
        SELECT
            EXTRACT(MONTH FROM e.occurred_at AT TIME ZONE 'UTC')::INTEGER AS m,
            COUNT(*) FILTER (WHERE e.event_type = 'view')                AS views,
            COUNT(*) FILTER (WHERE e.event_type IN ('download', 'use'))  AS usages
        FROM dataset_events e
        JOIN datasets d ON d.id = e.dataset_id
        CROSS JOIN bounds b
        WHERE e.occurred_at >= b.start_ts
          AND e.occurred_at <  b.end_ts
          AND (p_owner_id IS NULL OR d.owner_id = p_owner_id)
        GROUP BY 1
    )
    SELECT
        months.m,
        'T' || months.m::TEXT,
        COALESCE(agg.views, 0),
        COALESCE(agg.usages, 0)
    FROM months
    LEFT JOIN agg ON agg.m = months.m
    ORDER BY months.m ASC;
$$;

-- 9.3. Thống kê Người xem & Người sử dụng THEO NĂM — SARGable
CREATE OR REPLACE FUNCTION fn_get_dataset_metrics_yearly(
    p_start_year INTEGER,
    p_end_year   INTEGER,
    p_owner_id   VARCHAR(64) DEFAULT NULL
) RETURNS TABLE (
    year_num INTEGER,
    views    BIGINT,
    usages   BIGINT
)
LANGUAGE sql
STABLE
AS $$
    WITH bounds AS (
        SELECT
            make_timestamptz(p_start_year, 1, 1, 0, 0, 0, 'UTC')   AS start_ts,
            make_timestamptz(p_end_year + 1, 1, 1, 0, 0, 0, 'UTC') AS end_ts
    ),
    years AS (
        SELECT generate_series(p_start_year, p_end_year) AS y
    ),
    agg AS (
        SELECT
            EXTRACT(YEAR FROM e.occurred_at AT TIME ZONE 'UTC')::INTEGER AS y,
            COUNT(*) FILTER (WHERE e.event_type = 'view')                AS views,
            COUNT(*) FILTER (WHERE e.event_type IN ('download', 'use'))  AS usages
        FROM dataset_events e
        JOIN datasets d ON d.id = e.dataset_id
        CROSS JOIN bounds b
        WHERE e.occurred_at >= b.start_ts
          AND e.occurred_at <  b.end_ts
          AND (p_owner_id IS NULL OR d.owner_id = p_owner_id)
        GROUP BY 1
    )
    SELECT
        years.y,
        COALESCE(agg.views, 0),
        COALESCE(agg.usages, 0)
    FROM years
    LEFT JOIN agg ON agg.y = years.y
    ORDER BY years.y ASC;
$$;

-- 9.4. Khôi phục Quarantine an toàn kèm Audit Log (tránh lệch trạng thái)
CREATE OR REPLACE FUNCTION fn_restore_quarantine_entry(
    p_entry_id VARCHAR(64),
    p_actor_id VARCHAR(64),
    p_audit_id VARCHAR(64)
) RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
    v_updated INTEGER;
BEGIN
    -- Chỉ chuyển trạng thái khi bản ghi đang ở 'quarantined' (chống double-restore)
    UPDATE quarantine_entries
    SET status      = 'restored',
        restored_at = NOW()
    WHERE id = p_entry_id
      AND status = 'quarantined';

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    IF v_updated = 0 THEN
        RETURN FALSE;
    END IF;

    INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json)
    VALUES (
        p_audit_id,
        p_actor_id,
        'quarantine:restore',
        'quarantine',
        p_entry_id,
        jsonb_build_object('entry_id', p_entry_id, 'new_status', 'restored')
    );

    RETURN TRUE;
END;
$$;

-- 9.5. Ghi nhận trọn gói một phiên Quét Dry-run trong 1 TRANSACTION
-- Chống lỗi nửa vời: lỗi ở findings/diagnostics sẽ rollback toàn bộ scan_history.
CREATE OR REPLACE FUNCTION fn_record_dry_run_scan(
    p_scan_id           VARCHAR(64),
    p_user_id           VARCHAR(64),
    p_dataset_id        VARCHAR(64),
    p_dataset_name      VARCHAR(200),
    p_root_path         TEXT,
    p_report_path       TEXT,
    p_splits            VARCHAR(120),
    p_phash_thr         SMALLINT,
    p_dhash_thr         SMALLINT,
    p_hash_algo         VARCHAR(10),
    p_near_mode         VARCHAR(5),
    p_min_size          INTEGER,
    p_yolo_enabled      BOOLEAN,
    p_charts_enabled    BOOLEAN,
    p_lang              VARCHAR(5),
    p_is_clean          BOOLEAN,
    p_images_found      INTEGER,
    p_unreadable_count  INTEGER,
    p_duplicate_groups  INTEGER,
    p_groups_exact      INTEGER,
    p_groups_near       INTEGER,
    p_to_quarantine     INTEGER,
    p_label_conflicts   INTEGER,
    p_health_errors     INTEGER,
    p_health_warnings   INTEGER,
    p_diagnostics_json  JSONB DEFAULT NULL,          -- {"label_files":0,"lines_scanned":0,...}
    p_findings_json     JSONB DEFAULT '[]'::jsonb,   -- [{"id":"...","severity":"warning","check_code":"...","file_path":"...","detail":"..."}]
    p_notification_id   VARCHAR(64) DEFAULT NULL
) RETURNS VARCHAR(64)
LANGUAGE plpgsql
AS $$
DECLARE
    v_today DATE := (NOW() AT TIME ZONE 'UTC')::DATE;
    v_title VARCHAR(200);
    v_body  TEXT;
BEGIN
    INSERT INTO scan_history (
        id, user_id, dataset_id, dataset_name, root_path, report_path,
        splits, phash_threshold, dhash_threshold, hash_algo, near_mode,
        min_size, yolo_enabled, charts_enabled, lang, dry_run,
        is_clean, images_found, images_unreadable_count, duplicate_groups,
        groups_exact, groups_near, to_quarantine, label_conflicts,
        health_errors, health_warnings
    ) VALUES (
        p_scan_id, p_user_id, p_dataset_id, p_dataset_name, p_root_path, p_report_path,
        COALESCE(NULLIF(p_splits, ''), 'train,val,test'),
        p_phash_thr, p_dhash_thr, p_hash_algo, p_near_mode,
        p_min_size, p_yolo_enabled, p_charts_enabled, p_lang, TRUE,
        p_is_clean, p_images_found, p_unreadable_count, p_duplicate_groups,
        p_groups_exact, p_groups_near, p_to_quarantine, p_label_conflicts,
        p_health_errors, p_health_warnings
    );

    -- Ghi chẩn đoán nhãn YOLO/COCO (nếu có)
    IF p_diagnostics_json IS NOT NULL THEN
        INSERT INTO scan_label_diagnostics (
            scan_id, label_files, lines_scanned, malformed_lines,
            empty_label_files, empty_label_rate, unknown_class_ids_json
        ) VALUES (
            p_scan_id,
            COALESCE((p_diagnostics_json->>'label_files')::INTEGER, 0),
            COALESCE((p_diagnostics_json->>'lines_scanned')::INTEGER, 0),
            COALESCE((p_diagnostics_json->>'malformed_lines')::INTEGER, 0),
            COALESCE((p_diagnostics_json->>'empty_label_files')::INTEGER, 0),
            (p_diagnostics_json->>'empty_label_rate')::NUMERIC(5,2),
            COALESCE(p_diagnostics_json->'unknown_class_ids', '[]'::jsonb)
        )
        ON CONFLICT (scan_id) DO UPDATE SET
            label_files            = EXCLUDED.label_files,
            lines_scanned          = EXCLUDED.lines_scanned,
            malformed_lines        = EXCLUDED.malformed_lines,
            empty_label_files      = EXCLUDED.empty_label_files,
            empty_label_rate       = EXCLUDED.empty_label_rate,
            unknown_class_ids_json = EXCLUDED.unknown_class_ids_json;
    END IF;

    -- Bulk insert health findings (tránh lỗi N+1 query từ backend)
    IF jsonb_typeof(p_findings_json) = 'array' AND jsonb_array_length(p_findings_json) > 0 THEN
        INSERT INTO scan_health_findings (id, scan_id, severity, check_code, check_label, file_path, detail)
        SELECT
            f->>'id',
            p_scan_id,
            COALESCE(f->>'severity', 'warning'),
            COALESCE(f->>'check_code', 'unknown'),
            NULLIF(f->>'check_label', ''),
            COALESCE(f->>'file_path', ''),
            COALESCE(f->>'detail', '')
        FROM jsonb_array_elements(p_findings_json) AS f;
    END IF;

    -- Cộng dồn hoạt động ngày nguyên tử
    INSERT INTO user_activity_daily (user_id, activity_date, scans_count)
    VALUES (p_user_id, v_today, 1)
    ON CONFLICT (user_id, activity_date) DO UPDATE SET
        scans_count = user_activity_daily.scans_count + 1;

    -- Tạo thông báo hoàn tất / cảnh báo xung đột nhãn
    IF p_notification_id IS NOT NULL THEN
        IF p_label_conflicts > 0 THEN
            v_title := 'Quét Dry-run có xung đột nhãn cần rà soát';
            v_body  := p_dataset_name || ': ' || p_label_conflicts::TEXT || ' nhóm xung đột nhãn.';
        ELSE
            v_title := 'Hoàn tất quét Dry-run';
            v_body  := p_dataset_name || ': ' || p_images_found::TEXT || ' ảnh, ' || p_duplicate_groups::TEXT || ' nhóm trùng.';
        END IF;

        INSERT INTO notifications (id, user_id, type, title, body, target_type, target_id)
        VALUES (p_notification_id, p_user_id, 'scan', v_title, v_body, 'scan', p_scan_id);
    END IF;

    RETURN p_scan_id;
END;
$$;

-- 9.6. Đăng bài Cộng đồng (kiểm tra quyền RBAC + cập nhật bộ đếm + audit log)
CREATE OR REPLACE FUNCTION fn_publish_post(
    p_post_id    VARCHAR(64),
    p_author_id  VARCHAR(64),
    p_dataset_id VARCHAR(64),
    p_title      VARCHAR(240),
    p_content    TEXT,
    p_category   VARCHAR(24),
    p_visibility VARCHAR(16),
    p_audit_id   VARCHAR(64)
) RETURNS VARCHAR(64)
LANGUAGE plpgsql
AS $$
DECLARE
    v_has_perm BOOLEAN;
    v_today    DATE := (NOW() AT TIME ZONE 'UTC')::DATE;
BEGIN
    -- Kiểm tra quyền 'community:publish' ngay tầng DB (phòng thủ chiều sâu)
    SELECT EXISTS (
        SELECT 1
        FROM user_roles ur
        JOIN role_permissions rp ON rp.role_id = ur.role_id
        WHERE ur.user_id = p_author_id
          AND rp.permission_code = 'community:publish'
    ) INTO v_has_perm;

    IF NOT v_has_perm THEN
        RAISE EXCEPTION 'USER_FORBIDDEN: tài khoản % không có quyền community:publish', p_author_id
            USING ERRCODE = '42501';
    END IF;

    INSERT INTO posts (id, author_id, dataset_id, title, content, category, visibility, status)
    VALUES (
        p_post_id,
        p_author_id,
        p_dataset_id,
        BTRIM(p_title),
        p_content,
        COALESCE(NULLIF(p_category, ''), 'discussion'),
        COALESCE(NULLIF(p_visibility, ''), 'public'),
        'published'
    );

    -- Cập nhật nguyên tử bộ đếm bài đăng trên Profile
    INSERT INTO user_profiles (user_id, posts_count, updated_at)
    VALUES (p_author_id, 1, NOW())
    ON CONFLICT (user_id) DO UPDATE SET
        posts_count = user_profiles.posts_count + 1,
        updated_at  = NOW();

    -- Cộng dồn hoạt động ngày
    INSERT INTO user_activity_daily (user_id, activity_date, posts_count)
    VALUES (p_author_id, v_today, 1)
    ON CONFLICT (user_id, activity_date) DO UPDATE SET
        posts_count = user_activity_daily.posts_count + 1;

    -- Lưu dấu vết audit log
    INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, detail_json)
    VALUES (
        p_audit_id,
        p_author_id,
        'post:publish',
        'post',
        p_post_id,
        jsonb_build_object('category', p_category, 'visibility', p_visibility, 'dataset_id', p_dataset_id)
    );

    RETURN p_post_id;
END;
$$;

-- 9.7. Tìm kiếm người dùng & dataset (có phân quyền ACL, giới hạn RAM, không SELECT *)
CREATE OR REPLACE FUNCTION fn_search_users_and_datasets(
    p_query          TEXT,
    p_viewer_id      VARCHAR(64) DEFAULT NULL,
    p_limit_per_type INTEGER     DEFAULT 12
) RETURNS TABLE (
    result_type TEXT,
    item_id     VARCHAR(64),
    title       TEXT,
    subtitle    TEXT,
    meta_badge  TEXT,
    updated_at  TIMESTAMPTZ
)
LANGUAGE sql
STABLE
AS $$
    WITH params AS (
        SELECT
            '%' || BTRIM(COALESCE(p_query, '')) || '%' AS pattern,
            LEAST(GREATEST(COALESCE(p_limit_per_type, 12), 1), 50) AS lim
    ),
    matched_users AS (
        SELECT
            'user'::TEXT                                   AS result_type,
            u.id                                           AS item_id,
            u.display_name::TEXT                           AS title,
            ('@' || u.username)::TEXT                      AS subtitle,
            u.role::TEXT                                   AS meta_badge,
            u.updated_at                                   AS updated_at
        FROM users u
        CROSS JOIN params p
        WHERE u.status = 'active'
          AND (u.username ILIKE p.pattern OR u.display_name ILIKE p.pattern)
        ORDER BY u.updated_at DESC
        LIMIT (SELECT lim FROM params)
    ),
    matched_datasets AS (
        SELECT
            'dataset'::TEXT                                AS result_type,
            d.id                                           AS item_id,
            d.title::TEXT                                  AS title,
            COALESCE(d.author, '')::TEXT                   AS subtitle,
            d.format::TEXT                                 AS meta_badge,
            d.updated_at                                   AS updated_at
        FROM datasets d
        CROSS JOIN params p
        WHERE (
            d.visibility = 'public'
            OR (p_viewer_id IS NOT NULL AND d.owner_id = p_viewer_id)
            OR (
                p_viewer_id IS NOT NULL
                AND EXISTS (
                    SELECT 1
                    FROM dataset_access da
                    WHERE da.dataset_id = d.id
                      AND da.user_id = p_viewer_id
                )
            )
        )
          AND (d.title ILIKE p.pattern OR d.description ILIKE p.pattern OR d.author ILIKE p.pattern)
        ORDER BY d.updated_at DESC
        LIMIT (SELECT lim FROM params)
    )
    SELECT result_type, item_id, title, subtitle, meta_badge, updated_at FROM matched_users
    UNION ALL
    SELECT result_type, item_id, title, subtitle, meta_badge, updated_at FROM matched_datasets;
$$;

COMMIT;

-- =====================================================================
-- Gợi ý bảo trì vận hành định kỳ (PostgreSQL):
--   - KHÔNG chạy VACUUM FULL định kỳ (gây lock bảng độc quyền AccessExclusiveLock).
--   - Thay vào đó để autovacuum hoạt động và chạy ANALYZE sau batch import lớn.
--   - Theo dõi truy vấn chậm bằng extension pg_stat_statements.
-- =====================================================================
