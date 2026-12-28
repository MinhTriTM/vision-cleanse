-- =====================================================================
-- VisionCleanse — SQL Schema cho Profile (Hồ sơ người dùng mở rộng)
-- Chạy sau schema_users.sql.
-- Tương thích SQLite (dùng trực tiếp với Python sqlite3) và dễ chuyển
-- sang PostgreSQL / MySQL.
-- =====================================================================

PRAGMA foreign_keys = ON;

-- 1. Hồ sơ chi tiết (1-1 với users)
CREATE TABLE IF NOT EXISTS user_profiles (
    user_id         TEXT PRIMARY KEY,
    full_name       TEXT,                          -- Họ tên đầy đủ
    headline        TEXT DEFAULT '',               -- Dòng giới thiệu ngắn (vd: 'SV KTPM · Quan tâm Xử lý ảnh')
    cover_url       TEXT,                          -- Ảnh bìa trang profile
    location        TEXT,                          -- Thành phố / Quốc gia
    website_url     TEXT,
    github_url      TEXT,
    kaggle_url      TEXT,
    scholar_url     TEXT,
    is_public       INTEGER NOT NULL DEFAULT 1,    -- 1 = công khai profile, 0 = riêng tư

    -- Thống kê cache hiển thị trên Profile & Trang chủ
    followers_count INTEGER NOT NULL DEFAULT 0,
    following_count INTEGER NOT NULL DEFAULT 0,
    datasets_count  INTEGER NOT NULL DEFAULT 0,
    posts_count     INTEGER NOT NULL DEFAULT 0,

    updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 2. Kỹ năng / lĩnh vực quan tâm (Object Detection, Medical Imaging, NLP...)
CREATE TABLE IF NOT EXISTS user_skills (
    user_id TEXT NOT NULL,
    skill   TEXT NOT NULL,
    PRIMARY KEY (user_id, skill),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 3. Theo dõi giữa người dùng (Follow)
CREATE TABLE IF NOT EXISTS user_follows (
    follower_id TEXT NOT NULL,
    followee_id TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (follower_id, followee_id),
    CHECK (follower_id <> followee_id),
    FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (followee_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 4. Hoạt động hàng ngày (phục vụ lưới chấm M T W T F S S trên Trang chủ kiểu Kaggle)
CREATE TABLE IF NOT EXISTS user_activity_daily (
    user_id        TEXT NOT NULL,
    activity_date  TEXT NOT NULL,                  -- ISO date: 'YYYY-MM-DD'
    scans_count    INTEGER NOT NULL DEFAULT 0,
    uploads_count  INTEGER NOT NULL DEFAULT 0,
    posts_count    INTEGER NOT NULL DEFAULT 0,
    reviews_count  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, activity_date),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Chỉ mục tối ưu truy vấn
CREATE INDEX IF NOT EXISTS idx_user_skills_skill       ON user_skills(skill);
CREATE INDEX IF NOT EXISTS idx_user_follows_followee   ON user_follows(followee_id);
CREATE INDEX IF NOT EXISTS idx_user_activity_date      ON user_activity_daily(user_id, activity_date DESC);

-- =====================================================================
-- Dữ liệu mẫu
-- =====================================================================

INSERT OR IGNORE INTO user_profiles (
    user_id, full_name, headline, location, github_url, is_public,
    followers_count, following_count, datasets_count, posts_count
) VALUES
(
    'local',
    'Người dùng VisionCleanse',
    'Làm sạch & kiểm định chất lượng dataset Computer Vision',
    'Việt Nam',
    'https://github.com/diamondboyy06',
    1, 12, 5, 2, 1
),
(
    'u-admin-001',
    'Quản trị viên VisionCleanse',
    'Xây dựng công cụ & benchmark dedup cho thị giác máy tính',
    'Việt Nam',
    'https://github.com/MinhTriTM',
    1, 48, 9, 3, 1
);

INSERT OR IGNORE INTO user_skills (user_id, skill) VALUES
('local', 'Computer Vision'),
('local', 'YOLO'),
('local', 'Image Processing'),
('u-admin-001', 'Perceptual Hash'),
('u-admin-001', 'Dataset Curation');

INSERT OR IGNORE INTO user_activity_daily (
    user_id, activity_date, scans_count, uploads_count, posts_count, reviews_count
) VALUES
('local', date('now', '-2 days'), 2, 1, 0, 1),
('local', date('now', '-1 days'), 1, 1, 1, 0),
('local', date('now'),            3, 1, 0, 2);

-- Truy vấn mẫu: lấy đầy đủ profile + skills của user
-- SELECT u.id, u.username, u.display_name, u.avatar_url, u.bio,
--        p.full_name, p.headline, p.location, p.github_url,
--        p.followers_count, p.following_count, p.datasets_count, p.posts_count,
--        GROUP_CONCAT(s.skill, ', ') AS skills
-- FROM users u
-- LEFT JOIN user_profiles p ON p.user_id = u.id
-- LEFT JOIN user_skills s   ON s.user_id = u.id
-- WHERE u.id = 'local'
-- GROUP BY u.id;
