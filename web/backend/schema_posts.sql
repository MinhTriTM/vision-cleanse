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

-- Chỉ mục tối ưu bảng tin, tìm kiếm & lọc
CREATE INDEX IF NOT EXISTS idx_posts_author     ON posts(author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_category   ON posts(category, status);
CREATE INDEX IF NOT EXISTS idx_posts_dataset    ON posts(dataset_id);
CREATE INDEX IF NOT EXISTS idx_post_tags_tag    ON post_tags(tag);
CREATE INDEX IF NOT EXISTS idx_comments_post    ON post_comments(post_id, created_at ASC);

-- =====================================================================
-- Dữ liệu mẫu
-- =====================================================================

INSERT OR IGNORE INTO posts (
    id, author_id, dataset_id, title, content, category, status,
    views_count, likes_count, comments_count, saves_count
) VALUES
(
    'post-preset-yolo-field',
    'u-admin-001',
    'sample-vn-traffic',
    'Kinh nghiệm chọn ngưỡng pHash/dHash cho ảnh giao thông thực địa',
    'Với ảnh chụp ngoài trời có nhiều xe máy na ná nhau, near_mode=AND giúp giảm mạnh báo trùng giả (false positive) so với OR.',
    'guide',
    'published',
    245, 38, 6, 19
),
(
    'post-showcase-rice-leaf',
    'local',
    'sample-rice-leaf',
    'Chia sẻ kết quả làm sạch dataset bệnh lá lúa bằng VisionCleanse',
    'Sau khi chạy Dry-run và rà soát 14 nhóm xung đột nhãn, độ chính xác phân loại tăng rõ rệt khi loại bỏ rò rỉ train/val.',
    'showcase',
    'published',
    132, 21, 3, 9
);

INSERT OR IGNORE INTO post_tags (post_id, tag) VALUES
('post-preset-yolo-field', 'YOLO'),
('post-preset-yolo-field', 'pHash'),
('post-preset-yolo-field', 'dHash'),
('post-showcase-rice-leaf', 'Classification'),
('post-showcase-rice-leaf', 'Data Leakage');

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
