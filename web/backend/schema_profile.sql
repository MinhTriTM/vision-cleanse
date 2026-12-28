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

-- =====================================================================
-- Mở rộng quản lý đầy đủ thông tin trên trang Profile kiểu GitHub
-- (Dataset/dự án ghim, liên kết xã hội, huy hiệu, thống kê theo năm)
-- =====================================================================

-- 5. Dataset / dự án được ghim trên Profile (tối đa 4-6 mục nổi bật)
CREATE TABLE IF NOT EXISTS user_pinned_items (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL,
    dataset_id  TEXT,                              -- NULL nếu là dự án/repo ngoài
    title       TEXT NOT NULL,                     -- vd: 'vision-cleanse'
    description TEXT NOT NULL DEFAULT '',
    visibility  TEXT NOT NULL DEFAULT 'Public'
                CHECK (visibility IN ('Public', 'Internal', 'Private')),
    forked_from TEXT,                              -- vd: 'MinhTriTM/vision-cleanse'
    tag_label   TEXT NOT NULL DEFAULT 'YOLO',      -- vd: 'Python · YOLO'
    dot_color   TEXT NOT NULL DEFAULT 'bg-orange-500',
    target_url  TEXT,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE SET NULL
);

-- 6. Liên kết mạng xã hội / học thuật hiển thị cột trái Profile
CREATE TABLE IF NOT EXISTS user_social_links (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    platform   TEXT NOT NULL
               CHECK (platform IN ('github', 'orcid', 'facebook', 'linkedin', 'scholar', 'kaggle', 'website')),
    label      TEXT NOT NULL,                      -- Text hiển thị gọn trên UI
    url        TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 7. Danh mục huy hiệu (Achievements)
CREATE TABLE IF NOT EXISTS achievements (
    id          TEXT PRIMARY KEY,                  -- vd: 'dry-run-safe'
    title       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    icon_name   TEXT NOT NULL DEFAULT 'award',
    badge_color TEXT NOT NULL DEFAULT 'from-orange-500 to-amber-400'
);

-- 8. Huy hiệu đã mở khóa của từng user
CREATE TABLE IF NOT EXISTS user_achievements (
    user_id        TEXT NOT NULL,
    achievement_id TEXT NOT NULL,
    level_count    INTEGER NOT NULL DEFAULT 1,     -- Số lần đạt (vd: x2)
    unlocked_at    TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, achievement_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (achievement_id) REFERENCES achievements(id) ON DELETE CASCADE
);

-- 9. Thống kê tổng hợp theo năm (cho bộ lọc 2026 / 2025 & biểu đồ 4 trục)
CREATE TABLE IF NOT EXISTS user_activity_summary (
    user_id        TEXT NOT NULL,
    year           INTEGER NOT NULL,
    scans_total    INTEGER NOT NULL DEFAULT 0,     -- Trục 'Quét ảnh'
    dedup_total    INTEGER NOT NULL DEFAULT 0,     -- Trục 'Xử lý trùng'
    reviews_total  INTEGER NOT NULL DEFAULT 0,     -- Trục 'Kiểm duyệt'
    posts_total    INTEGER NOT NULL DEFAULT 0,     -- Trục 'Bài đăng'
    updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, year),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pinned_items_user  ON user_pinned_items(user_id, sort_order ASC);
CREATE INDEX IF NOT EXISTS idx_social_links_user  ON user_social_links(user_id, sort_order ASC);
CREATE INDEX IF NOT EXISTS idx_achievements_user  ON user_achievements(user_id);

-- Dữ liệu mẫu mở rộng
INSERT OR IGNORE INTO user_pinned_items (
    id, user_id, dataset_id, title, description, visibility, forked_from, tag_label, dot_color, sort_order
) VALUES
('pin-1', 'local', NULL, 'vision-cleanse',
 'Phát hiện trùng lặp (MD5, pHash, dHash) và ngăn rò rỉ train/val/test cho dataset Computer Vision.',
 'Public', 'MinhTriTM/vision-cleanse', 'Python · YOLO', 'bg-orange-500', 1),
('pin-2', 'local', 'sample-vn-traffic', 'vn-traffic-detection',
 'Dataset nhận diện phương tiện giao thông đô thị VN gắn nhãn theo chuẩn YOLOv8.',
 'Public', NULL, 'YOLO · 12.4k ảnh', 'bg-amber-500', 2),
('pin-3', 'local', 'sample-rice-leaf', 'rice-leaf-classifier',
 'Phân loại bệnh lá lúa kèm bảng mô tả song ngữ Việt–Anh phục vụ thực nghiệm môn Xử lý ảnh.',
 'Public', NULL, 'Classification', 'bg-emerald-500', 3),
('pin-4', 'local', 'sample-crowdhuman-mini', 'crowdhuman-benchmark',
 'Tập kiểm thử mật độ người đông định dạng COCO JSON để đánh giá ngưỡng pHash/dHash.',
 'Internal', NULL, 'COCO · JSON', 'bg-sky-500', 4);

INSERT OR IGNORE INTO user_social_links (id, user_id, platform, label, url, sort_order) VALUES
('soc-1', 'local', 'github',   'github.com/diamondboyy06', 'https://github.com/diamondboyy06', 1),
('soc-2', 'local', 'linkedin', 'in/le-tuan-kiet-it',       'https://linkedin.com/in/le-tuan-kiet-it', 2);

INSERT OR IGNORE INTO achievements (id, title, description, icon_name, badge_color) VALUES
('dry-run-safe',     'Dry-run Safe',             'Hoàn thành phiên quét kiểm tra an toàn trước khi quarantine.', 'shield-check',    'from-orange-500 to-amber-400'),
('clean-streak',     'Clean Streak',             'Duy trì hoạt động làm sạch dataset nhiều ngày liên tiếp.',    'sparkles',        'from-amber-400 to-yellow-300'),
('contributor',      'Contributor',              'Đóng góp dataset hoặc preset cấu hình cho Cộng đồng.',         'award',           'from-orange-600 to-rose-400'),
('dataset-pioneer',  'Người tiên phong Dataset', 'Chia sẻ bộ dữ liệu sạch, đầy đủ giấy phép lên Cộng đồng.',     'database',        'from-orange-500 to-orange-300'),
('community-mentor', 'Cố vấn Cộng đồng',         'Viết hướng dẫn, chia sẻ preset và hỗ trợ thành viên.',         'heart-handshake', 'from-amber-500 to-orange-400'),
('label-guardian',   'Người giữ chuẩn nhãn',     'Rà soát và xử lý chính xác các nhóm xung đột nhãn.',           'check-circle',    'from-emerald-500 to-teal-400'),
('open-source-hero', 'Cống hiến mã nguồn mở',    'Đóng góp mã nguồn, benchmark hoặc báo lỗi cho VisionCleanse.',  'git-pull-request','from-rose-500 to-orange-400');

INSERT OR IGNORE INTO user_achievements (user_id, achievement_id, level_count) VALUES
('local', 'dry-run-safe',     2),
('local', 'clean-streak',     1),
('local', 'contributor',      1),
('local', 'dataset-pioneer',  1),
('local', 'community-mentor', 1),
('local', 'label-guardian',   3),
('local', 'open-source-hero', 1);

INSERT OR IGNORE INTO user_activity_summary (
    user_id, year, scans_total, dedup_total, reviews_total, posts_total
) VALUES
('local', 2026, 80, 20, 12, 5),
('local', 2025, 24, 9,  4,  2);
