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
    author             TEXT NOT NULL,                 -- Tác giả / tổ chức duy trì
    version            TEXT NOT NULL DEFAULT 'v1.0',  -- Phiên bản hiện tại
    created_at         TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at         TEXT NOT NULL DEFAULT (datetime('now')),

    -- Đánh giá nhanh (tăng độ tin cậy)
    license            TEXT NOT NULL DEFAULT 'Nội bộ', -- CC BY 4.0 | MIT | Apache-2.0 | Nội bộ
    is_labeled         INTEGER NOT NULL DEFAULT 0,     -- 0 = chưa gán nhãn, 1 = đã gán nhãn
    missing_rate       REAL DEFAULT 0.0,               -- Tỷ lệ thiếu dữ liệu (%), vd: 0.4
    quality_score      INTEGER CHECK (quality_score BETWEEN 0 AND 100), -- Điểm độ sạch 0..100

    -- Tín hiệu cộng đồng
    downloads_count    INTEGER NOT NULL DEFAULT 0,
    stars_count        INTEGER NOT NULL DEFAULT 0,
    notebooks_count    INTEGER NOT NULL DEFAULT 0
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

-- Chỉ mục tối ưu tìm kiếm & lọc
CREATE INDEX IF NOT EXISTS idx_datasets_format    ON datasets(format);
CREATE INDEX IF NOT EXISTS idx_datasets_license   ON datasets(license);
CREATE INDEX IF NOT EXISTS idx_datasets_quality   ON datasets(quality_score DESC);
CREATE INDEX IF NOT EXISTS idx_datasets_updated   ON datasets(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_dataset_tags_tag   ON dataset_tags(tag);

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
