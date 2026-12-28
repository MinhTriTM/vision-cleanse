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

-- =====================================================================
-- Dữ liệu mẫu (khớp với 3 DatasetCard đang hiển thị ở mục Cộng đồng)
-- =====================================================================

INSERT OR IGNORE INTO datasets (
    id, title, description, thumbnail_gradient, source_path,
    samples_count, size_bytes, format, author, version,
    license, is_labeled, missing_rate, quality_score,
    downloads_count, stars_count, notebooks_count
) VALUES
(
    'sample-vn-traffic',
    'Nhận diện phương tiện giao thông VN',
    'Ảnh giao thông đô thị Hà Nội & TP.HCM gắn nhãn xe máy, ô tô, xe buýt và xe tải theo chuẩn YOLOv8.',
    'from-orange-500 via-orange-400 to-amber-200',
    'https://drive.google.com/drive/folders/vn-traffic-v2',
    12400, 3006477107, 'YOLO', 'VisionLab VN', 'v2.1',
    'CC BY 4.0', 1, 0.4, 96,
    1842, 312, 14
),
(
    'sample-rice-leaf',
    'Phân loại bệnh lá lúa (Multilingual)',
    'Bộ dữ liệu lá lúa khỏe và 5 loại bệnh phổ biến, đi kèm bảng mô tả song ngữ Việt–Anh phục vụ nghiên cứu.',
    'from-amber-400 via-orange-300 to-yellow-100',
    'https://drive.google.com/drive/folders/rice-leaf-v1',
    6850, 985661440, 'Classification', 'AgriAI Open Group', 'v1.4',
    'MIT', 1, 1.1, 91,
    926, 184, 8
),
(
    'sample-crowdhuman-mini',
    'CrowdHuman Mini (Kiểm tra trùng lặp)',
    'Tập con COCO JSON mật độ người đông dùng để benchmark pHash/dHash và rà soát xung đột nhãn.',
    'from-orange-400 via-rose-300 to-amber-200',
    'docs/assets/crowdhuman',
    3200, 1288490188, 'COCO', 'VisionCleanse Team', 'v0.3',
    'Nội bộ', 1, 2.3, 84,
    540, 97, 5
);

INSERT OR IGNORE INTO dataset_tags (dataset_id, tag) VALUES
('sample-vn-traffic', 'Object Detection'),
('sample-vn-traffic', 'Traffic'),
('sample-vn-traffic', 'YOLOv8'),
('sample-rice-leaf', 'Classification'),
('sample-rice-leaf', 'Agriculture'),
('sample-rice-leaf', 'Multilingual'),
('sample-crowdhuman-mini', 'Object Detection'),
('sample-crowdhuman-mini', 'Benchmark'),
('sample-crowdhuman-mini', 'JSON');

-- Truy vấn mẫu: lấy danh sách thẻ dataset kèm tags và trạng thái đã lưu
-- SELECT
--     d.*,
--     GROUP_CONCAT(t.tag, ', ') AS tags,
--     CASE WHEN s.dataset_id IS NOT NULL THEN 1 ELSE 0 END AS is_saved
-- FROM datasets d
-- LEFT JOIN dataset_tags t   ON t.dataset_id = d.id
-- LEFT JOIN saved_datasets s ON s.dataset_id = d.id AND s.user_id = 'local'
-- GROUP BY d.id
-- ORDER BY d.updated_at DESC;
