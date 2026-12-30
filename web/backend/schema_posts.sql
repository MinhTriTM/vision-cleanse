-- =====================================================================
-- VisionCleanse — SQL Schema cho Bài đăng (Cộng đồng / Thảo luận / Chia sẻ)
-- Chạy sau schema_users.sql và schema_datasets.sql.
-- Tương thích SQLite (dùng trực tiếp với Python sqlite3) và dễ chuyển
-- sang PostgreSQL / MySQL.
-- =====================================================================

PRAGMA foreign_keys = ON;

-- 1. Bảng bài đăng chính: posts
CREATE TABLE IF NOT EXISTS posts (
    id             TEXT PRIMARY KEY,               -- UUID hoặc slug
    author_id      TEXT NOT NULL,                  -- Người đăng (users.id)
    dataset_id     TEXT,                           -- Tùy chọn: gắn kèm 1 dataset liên quan
    title          TEXT NOT NULL,                  -- Tiêu đề bài đăng
    content        TEXT NOT NULL,                  -- Nội dung (Markdown / văn bản)
    category       TEXT NOT NULL DEFAULT 'discussion'
                   CHECK (category IN ('discussion', 'showcase', 'preset', 'question', 'guide')),
    visibility     TEXT NOT NULL DEFAULT 'public'
                   CHECK (visibility IN ('public', 'unlisted', 'private')),
    status         TEXT NOT NULL DEFAULT 'published'
                   CHECK (status IN ('draft', 'pending', 'published', 'hidden', 'deleted')),

    -- Chỉ số tương tác (cache để hiển thị nhanh trên feed)
    views_count    INTEGER NOT NULL DEFAULT 0,
    likes_count    INTEGER NOT NULL DEFAULT 0,
    comments_count INTEGER NOT NULL DEFAULT 0,
    saves_count    INTEGER NOT NULL DEFAULT 0,

    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE SET NULL
);

-- 2. Ảnh / media đính kèm bài đăng
CREATE TABLE IF NOT EXISTS post_media (
    id         TEXT PRIMARY KEY,
    post_id    TEXT NOT NULL,
    media_url  TEXT NOT NULL,
    caption    TEXT DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
);

-- 3. Tags của bài đăng
CREATE TABLE IF NOT EXISTS post_tags (
    post_id TEXT NOT NULL,
    tag     TEXT NOT NULL,
    PRIMARY KEY (post_id, tag),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
);

-- 4. Bình luận (hỗ trợ trả lời lồng nhau qua parent_id)
CREATE TABLE IF NOT EXISTS post_comments (
    id         TEXT PRIMARY KEY,
    post_id    TEXT NOT NULL,
    author_id  TEXT NOT NULL,
    parent_id  TEXT,                               -- NULL nếu là bình luận gốc
    content    TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'visible'
               CHECK (status IN ('visible', 'hidden', 'deleted')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (parent_id) REFERENCES post_comments(id) ON DELETE CASCADE
);

-- 5. Lượt thích bài đăng
CREATE TABLE IF NOT EXISTS post_likes (
    user_id    TEXT NOT NULL,
    post_id    TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, post_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
);

-- 6. Lưu / Bookmark bài đăng (đồng bộ với tab "Đã lưu")
CREATE TABLE IF NOT EXISTS saved_posts (
    user_id  TEXT NOT NULL,
    post_id  TEXT NOT NULL,
    saved_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, post_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
);

-- 7. Preset cấu hình làm sạch dataset (hiển thị ở mục Cộng đồng & Landing Page)
CREATE TABLE IF NOT EXISTS cleaning_presets (
    id              TEXT PRIMARY KEY,
    author_id       TEXT,                          -- NULL nếu là preset chuẩn hệ thống
    title           TEXT NOT NULL,
    tag             TEXT NOT NULL DEFAULT 'Chung',
    phash_threshold INTEGER NOT NULL DEFAULT 10,
    dhash_threshold INTEGER NOT NULL DEFAULT 10,
    near_mode       TEXT NOT NULL DEFAULT 'or'
                    CHECK (near_mode IN ('or', 'and')),
    hash_algo       TEXT NOT NULL DEFAULT 'md5'
                    CHECK (hash_algo IN ('md5', 'sha256')),
    min_size        INTEGER NOT NULL DEFAULT 32,
    yolo_enabled    INTEGER NOT NULL DEFAULT 0,
    charts_enabled  INTEGER NOT NULL DEFAULT 0,
    is_public       INTEGER NOT NULL DEFAULT 1,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL
);

-- Chỉ mục tối ưu bảng tin, tìm kiếm & lọc
CREATE INDEX IF NOT EXISTS idx_posts_author        ON posts(author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_category      ON posts(category, status);
CREATE INDEX IF NOT EXISTS idx_posts_dataset       ON posts(dataset_id);
CREATE INDEX IF NOT EXISTS idx_post_tags_tag       ON post_tags(tag);
CREATE INDEX IF NOT EXISTS idx_comments_post       ON post_comments(post_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_cleaning_presets    ON cleaning_presets(is_public, sort_order ASC);

-- Danh mục preset chuẩn tham chiếu (metadata cấu hình, không phải dữ liệu ảo của người dùng)
INSERT OR IGNORE INTO cleaning_presets
    (id, author_id, title, tag, phash_threshold, dhash_threshold, near_mode, hash_algo, min_size, yolo_enabled, charts_enabled, is_public, sort_order)
VALUES
    ('preset-yolo-field',   NULL, 'Preset ảnh thực địa (YOLO)',                 'Phổ biến', 10, 10, 'or',  'md5',    32, 1, 0, 1, 1),
    ('preset-video-frames', NULL, 'Preset cắt frame từ video',                  'Video',     6,  8, 'and', 'md5',    32, 0, 0, 1, 2),
    ('preset-medical',      NULL, 'Preset dataset y tế / ảnh chụp giống bố cục','Chặt chẽ',  4,  4, 'and', 'sha256', 64, 1, 0, 1, 3);

-- Truy vấn mẫu: lấy feed bài đăng công khai kèm tên tác giả, dataset đính kèm và tags
-- SELECT p.id, p.title, p.category, p.likes_count, p.comments_count,
--        u.display_name AS author_name,
--        d.title AS dataset_title,
--        GROUP_CONCAT(pt.tag, ', ') AS tags
-- FROM posts p
-- JOIN users u           ON u.id = p.author_id
-- LEFT JOIN datasets d   ON d.id = p.dataset_id
-- LEFT JOIN post_tags pt ON pt.post_id = p.id
-- WHERE p.status = 'published' AND p.visibility = 'public'
-- GROUP BY p.id
-- ORDER BY p.created_at DESC;
