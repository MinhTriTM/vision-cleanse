-- =====================================================================
-- VisionCleanse — SQL Schema cho thẻ Dataset (DatasetCard)
-- Tương thích SQLite (dùng trực tiếp với Python sqlite3) và dễ chuyển
-- sang PostgreSQL / MySQL.
-- =====================================================================

PRAGMA foreign_keys = ON;

-- 1. Bảng chính: datasets
CREATE TABLE IF NOT EXISTS datasets (
    id                 TEXT PRIMARY KEY,              -- UUID hoặc slug (vd: 'sample-vn-traffic')
    title              TEXT NOT NULL,                 -- Tên dataset
    description        TEXT NOT NULL DEFAULT '',      -- Mô tả ngắn 1-2 dòng

    -- Thumbnail / preview & đường dẫn
    thumbnail_url      TEXT,                          -- URL hoặc đường dẫn ảnh đại diện
    thumbnail_gradient TEXT,                          -- Gradient fallback trên UI
    source_path        TEXT,                          -- Đường dẫn local / Google Drive URL
    report_path        TEXT,                          -- Đường dẫn tới report.json (nếu đã quét)

    -- Quy mô & định dạng
    samples_count      INTEGER NOT NULL DEFAULT 0,    -- Số lượng ảnh / mẫu / dòng
    size_bytes         INTEGER NOT NULL DEFAULT 0,    -- Dung lượng tính theo byte (UI format MB/GB)
    format             TEXT NOT NULL DEFAULT 'YOLO',  -- YOLO | COCO | Classification | CSV | Parquet | JSON

    -- Nguồn / tác giả & phiên bản
    owner_id           TEXT,                          -- users.id (chủ sở hữu dataset)
    author             TEXT NOT NULL,                 -- Tác giả / tổ chức duy trì
    source_type        TEXT NOT NULL DEFAULT 'device_zip'
                       CHECK (source_type IN ('device_zip', 'device_folder', 'google_drive', 'saved')),
    visibility         TEXT NOT NULL DEFAULT 'private'
                       CHECK (visibility IN ('public', 'unlisted', 'private')),
    version            TEXT NOT NULL DEFAULT 'v1.0',  -- Phiên bản hiện tại
    created_at         TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at         TEXT NOT NULL DEFAULT (datetime('now')),

    -- Đánh giá nhanh (tăng độ tin cậy)
    license            TEXT NOT NULL DEFAULT 'Nội bộ', -- CC BY 4.0 | MIT | Apache-2.0 | Nội bộ
    is_labeled         INTEGER NOT NULL DEFAULT 0,     -- 0 = chưa gán nhãn, 1 = đã gán nhãn
    missing_rate       REAL DEFAULT 0.0,               -- Tỷ lệ thiếu dữ liệu (%), vd: 0.4
    quality_score      INTEGER CHECK (quality_score BETWEEN 0 AND 100), -- Điểm độ sạch 0..100

    -- Tín hiệu cộng đồng & thống kê tổng hợp
    views_count        INTEGER NOT NULL DEFAULT 0,    -- Tổng lượt xem dataset
    usage_count        INTEGER NOT NULL DEFAULT 0,    -- Tổng lượt sử dụng dataset
    downloads_count    INTEGER NOT NULL DEFAULT 0,
    stars_count        INTEGER NOT NULL DEFAULT 0,
    notebooks_count    INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL
);

-- 2. Bảng tags (loại bài toán / từ khóa: Object Detection, Classification, Multilingual...)
CREATE TABLE IF NOT EXISTS dataset_tags (
    dataset_id TEXT NOT NULL,
    tag        TEXT NOT NULL,
    PRIMARY KEY (dataset_id, tag),
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
);

-- 3. Bảng lưu / bookmark (đồng bộ với mục "Đã lưu" và "Import từ đã lưu")
CREATE TABLE IF NOT EXISTS saved_datasets (
    user_id    TEXT NOT NULL DEFAULT 'local',
    dataset_id TEXT NOT NULL,
    saved_at   TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, dataset_id),
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
);

-- 4. Bảng lượt thích / sao của cộng đồng
CREATE TABLE IF NOT EXISTS dataset_stars (
    user_id    TEXT NOT NULL,
    dataset_id TEXT NOT NULL,
    starred_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, dataset_id),
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
);

-- 5. Nhật ký sự kiện xem / tải / sử dụng dataset
-- Phục vụ biểu đồ Tổng số người xem, Tổng số người sử dụng & Phễu chuyển đổi (Theo tháng / Theo năm)
CREATE TABLE IF NOT EXISTS dataset_events (
    id          TEXT PRIMARY KEY,
    dataset_id  TEXT NOT NULL,
    user_id     TEXT,                              -- NULL nếu khách vãng lai chưa đăng nhập
    event_type  TEXT NOT NULL CHECK (event_type IN ('view', 'download', 'use')),
    source      TEXT NOT NULL DEFAULT 'direct'
                CHECK (source IN ('home', 'search', 'community', 'direct')),
    occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

-- Chỉ mục tối ưu tìm kiếm, lọc & thống kê theo tháng/năm
CREATE INDEX IF NOT EXISTS idx_datasets_owner        ON datasets(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_datasets_public_feed  ON datasets(updated_at DESC, id DESC)
    WHERE visibility = 'public';
CREATE INDEX IF NOT EXISTS idx_datasets_visibility   ON datasets(visibility);
CREATE INDEX IF NOT EXISTS idx_datasets_format       ON datasets(format);
CREATE INDEX IF NOT EXISTS idx_datasets_license      ON datasets(license);
CREATE INDEX IF NOT EXISTS idx_datasets_quality      ON datasets(quality_score DESC);
CREATE INDEX IF NOT EXISTS idx_datasets_updated      ON datasets(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_dataset_tags_tag      ON dataset_tags(tag);
CREATE INDEX IF NOT EXISTS idx_dataset_events_ds     ON dataset_events(dataset_id, event_type, occurred_at);
CREATE INDEX IF NOT EXISTS idx_dataset_events_type   ON dataset_events(event_type, occurred_at);

-- Truy vấn mẫu: thống kê người xem & người sử dụng theo tháng trong năm
-- SELECT strftime('%Y-%m', occurred_at) AS month,
--        SUM(CASE WHEN event_type = 'view' THEN 1 ELSE 0 END) AS views,
--        SUM(CASE WHEN event_type IN ('download', 'use') THEN 1 ELSE 0 END) AS usages
-- FROM dataset_events
-- WHERE strftime('%Y', occurred_at) = ?
-- GROUP BY month
-- ORDER BY month ASC;

-- Truy vấn mẫu: lấy danh sách thẻ dataset kèm tags và trạng thái đã lưu
-- SELECT
--     d.*,
--     GROUP_CONCAT(t.tag, ', ') AS tags,
--     CASE WHEN s.dataset_id IS NOT NULL THEN 1 ELSE 0 END AS is_saved
-- FROM datasets d
-- LEFT JOIN dataset_tags t   ON t.dataset_id = d.id
-- LEFT JOIN saved_datasets s ON s.dataset_id = d.id AND s.user_id = ?
-- GROUP BY d.id
-- ORDER BY d.updated_at DESC;
