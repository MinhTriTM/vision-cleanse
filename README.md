# VisionCleanse

![VisionCleanse — ảnh lộn xộn được soi trùng lặp rồi xếp gọn vào thư mục, ảnh trùng vào quarantine](assets/banner-v2.png)

[![PyPI version](https://img.shields.io/pypi/v/vision-cleanse.svg)](https://pypi.org/project/vision-cleanse/)
[![CI](https://github.com/MinhTriTM/vision-cleanse/actions/workflows/ci.yml/badge.svg)](https://github.com/MinhTriTM/vision-cleanse/actions/workflows/ci.yml)
[![Python 3.10+](https://img.shields.io/badge/python-3.10+-blue.svg)](https://www.python.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Phiên bản hiện tại: **0.3.0**. ([English](README.en.md) · [中文](README.zh.md))

Làm sạch dataset Computer Vision: phát hiện trùng lặp và ngăn rò rỉ
dữ liệu giữa Train / Val / Test.

## MVP gồm những gì

- **Vòng 1 — Exact match:** MD5 (hoặc SHA-256) cho file copy-paste y hệt.
- **Vòng 2 — Perceptual hash:** pHash và dHash tự cài đặt bằng Pillow +
  numpy (không cần gói `imagehash`). Bắt resize, đổi định dạng, nén
  lại JPEG. Không bắt crop sâu hay xoay — đó là vòng sau.
- **Logic split:** ưu tiên giữ `test > val > train`. Trùng trong cùng
  một split thì giữ ảnh có độ phân giải cao nhất, rồi file lớn nhất,
  rồi tên file nhỏ nhất (tất định, chạy lại ra cùng kết quả).
- **Xung đột nhãn:** cùng ảnh (hoặc ảnh rất giống) nhưng khác class thì
  **không tự xóa** — ghi vào `conflict_report.csv` để rà soát tay.
- **An toàn xóa:** mặc định là **dry-run** (chỉ báo cáo, không đụng
  file). Khi chạy `--apply`, file bị loại được **chuyển vào thư mục
  quarantine** (giữ nguyên cấu trúc thư mục) kèm `manifest.json`,
  không bao giờ xóa thẳng.
- **Đồng bộ annotation:** file nhãn YOLO `.txt` nằm cạnh ảnh được
  chuyển cùng ảnh vào quarantine. File COCO JSON (nếu truyền `--coco`)
  được xuất bản đã lọc, file gốc không bao giờ bị ghi đè.
- **Kiểm tra sức khỏe dataset (0.2.0):** ngoài trùng lặp, còn kiểm
  tra file rỗng 0 byte, file hỏng, ảnh trơn/đơn sắc, ảnh quá nhỏ,
  file lạ trong thư mục split, ảnh thiếu nhãn YOLO, nhãn YOLO mồ
  côi/sai định dạng/rỗng, trùng tên file khác nội dung, và trùng
  lặp trong nội bộ tập test. Kiểm tra YOLO tự bật khi thấy file
  `.txt` (hoặc ép bằng `--yolo`).
- **Ba ngôn ngữ (0.2.0):** thông báo CLI và tên các kiểm tra có
  tiếng Việt, tiếng Anh và tiếng Trung qua `--lang vi|en|zh`
  (mặc định `vi`). Key trong `report.json` luôn giữ tiếng Anh để
  máy đọc được.

## Kết luận "dataset sạch" nghĩa là gì

Khi báo cáo ghi `"clean": true`, nghĩa là **mọi kiểm tra đã bật đều
đạt** (không lỗi, không cảnh báo). Đây không phải cam kết tuyệt đối:
trùng gần đúng vốn là bài toán mờ và không công cụ nào bắt được lỗi
nhãn về mặt ngữ nghĩa. Báo cáo liệt kê đầy đủ từng kiểm tra đã chạy
nên kết luận này kiểm chứng được.

## Cài đặt

```bash
pip install -e .
```

Chỉ cần Pillow và numpy. Test dùng `unittest` có sẵn trong Python,
không cần pytest:

```bash
python -m unittest discover -s tests -v
```

(Nếu chưa `pip install -e .`, chạy với `PYTHONPATH=src`.)

## Dùng từ dòng lệnh

```bash
# Xem trước (dry-run, mặc định): không file nào bị di chuyển
vision-cleanse /path/to/dataset

# Chạy thật: chuyển file trùng vào quarantine
vision-cleanse /path/to/dataset --apply

# Thông báo tiếng Anh, kiểm tra YOLO luôn bật
vision-cleanse /path/to/dataset --apply --lang en --yolo

# Kèm đồng bộ COCO
vision-cleanse /path/to/dataset --apply --coco /path/to/annotations.json

# Luật near chặt hơn: chỉ gộp khi CẢ pHash VÀ dHash đều trong ngưỡng
vision-cleanse /path/to/dataset --near-mode and
```

Cấu trúc dataset kỳ vọng:

```
dataset_root/                  <-- Thư mục gốc (root)
│
├── images/                    <-- Chứa toàn bộ ảnh
│   ├── train/                 <-- Ảnh dùng để huấn luyện
│   │   ├── img1.jpg
│   │   └── img2.jpg
│   └── val/                   <-- Ảnh dùng để đánh giá/validation
│       └── img3.jpg
│
├── labels/                    <-- Chứa file nhãn dạng .txt tương ứng với từng ảnh
│   ├── train/                 <-- Nhãn của tập train
│   │   ├── img1.txt
│   │   └── img2.txt
│   └── val/                   <-- Nhãn của tập val
│       └── img3.txt
│
└── data.yaml                  <-- File cấu hình đường dẫn và các lớp (classes)

```

Tập `test` là tùy chọn: dataset chỉ có `train`/`val` vẫn chạy đủ
chức năng, và khi không có test thì ưu tiên giữ là `val > train`.

Các split không tồn tại sẽ được bỏ qua kèm cảnh báo. Báo cáo ghi ra
`vision_cleanse_report/report.json` và (nếu có xung đột nhãn)
`vision_cleanse_report/conflict_report.csv`.

## Dùng từ Python

```python
from vision_cleanse import clean

report = clean("/path/to/dataset", dry_run=True)
print(report["duplicate_groups"], report["to_quarantine"])

# Chạy thật
report = clean("/path/to/dataset", dry_run=False,
               quarantine_dir="/path/to/quarantine")
```

## Chạy nhanh Giao diện Web (FastAPI + React/TypeScript)

Yêu cầu: **Python 3.10+** và **Node.js 20+**.

### 1. Cài đặt dependency

```bash
# Cài package lõi + backend FastAPI
pip install -e . -r web/backend/requirements.txt

# Cài frontend React/Vite
cd web
npm ci
```

### 2. Chạy đồng thời 2 terminal

- **Terminal 1 — Backend API (`http://127.0.0.1:8000`)**:
  ```bash
  python web/backend/server.py
  ```
- **Terminal 2 — Frontend Web (`http://localhost:5173`)**:
  ```bash
  cd web
  npm run dev
  ```

> **Lưu ý khi chạy ở máy mới:**
> - Phải bật cả **backend FastAPI** và **frontend Vite**; nếu chỉ bật frontend sẽ gặp lỗi **`HTTP 500`** từ proxy `/api`.
> - Database SQLite (`web/backend/data/vision_cleanse.db`) nằm trong `.gitignore` nên sẽ tự khởi tạo sạch theo 5 file `web/backend/schema_*.sql` — hãy tự đăng ký tài khoản mới khi dùng lần đầu.
> - Nếu muốn triển khai trên **PostgreSQL 16+**, dùng schema và hàm nghiệp vụ tại [`web/backend/schema_postgres.sql`](web/backend/schema_postgres.sql).

### 3. Kiểm tra nhanh

```bash
# Unit test backend
python -m unittest discover -s web/backend/tests -v

# Type-check & build production frontend
cd web && npm run build
```

## Bố cục dataset hỗ trợ

Hai bố cục được tự nhận diện:

- **Classic:** `train/<class>/a.jpg` (hoặc `train/a.jpg`), nhãn YOLO
  `.txt` nằm cạnh ảnh.
- **YOLO:** `images/train/a.jpg` + `labels/train/a.txt` + `data.yaml`
  (tên class lấy từ `names` trong `data.yaml`). Khi quét ở chế độ
  này, file nhãn được chuyển vào quarantine giữ nguyên cây `labels/`.

## Biểu đồ

```bash
pip install vision-cleanse[charts]
vision-cleanse /path/to/dataset --charts
```

Xuất 25 biểu đồ PNG vào `<report-dir>/charts` (xem `docs/charts.md`):
tổng quan split/class, phân phối kích thước file, chiều ảnh, tỉ lệ,
diện tích; với nhãn YOLO: số box mỗi ảnh, box mỗi class, phân phối
w/h/diện tích box, scatter và heatmap tâm box, heatmap class × split;
và kết quả làm sạch: nhóm trùng theo phương pháp, file loại theo
split/lý do, vấn đề sức khỏe theo kiểm tra/mức độ, kept vs quarantined.
Biểu đồ nào không có dữ liệu sẽ được bỏ qua và ghi rõ lý do trong
`report.json` (không vẽ biểu đồ rỗng giả).

Toàn bộ ảnh mẫu từ dataset demo (23 biểu đồ, sơ đồ pipeline và ảnh minh họa — mô tả từng biểu đồ ở `docs/charts.md`):

![Số ảnh mỗi split](docs/assets/charts/split_sizes.png)

![Tỉ lệ mỗi split](docs/assets/charts/split_share.png)

![Số ảnh mỗi class](docs/assets/charts/class_images.png)

![Số ảnh mỗi class xếp chồng theo split](docs/assets/charts/class_split_stacked.png)

![Phân phối kích thước file](docs/assets/charts/file_size_hist.png)

![Phân phối chiều rộng ảnh](docs/assets/charts/width_hist.png)

![Phân phối chiều cao ảnh](docs/assets/charts/height_hist.png)

![Phân phối tỉ lệ w/h](docs/assets/charts/aspect_hist.png)

![Phân phối diện tích ảnh](docs/assets/charts/area_hist.png)

![Số box mỗi ảnh](docs/assets/charts/instances_per_image.png)

![Số box mỗi class](docs/assets/charts/boxes_per_class.png)

![Phân phối chiều rộng box](docs/assets/charts/box_width_hist.png)

![Phân phối chiều cao box](docs/assets/charts/box_height_hist.png)

![Phân phối diện tích box](docs/assets/charts/box_area_hist.png)

![Scatter tâm box](docs/assets/charts/box_centers_scatter.png)

![Heatmap tâm box](docs/assets/charts/box_centers_heatmap.png)

![Scatter w vs h của box](docs/assets/charts/box_wh_scatter.png)

![Heatmap box theo class × split](docs/assets/charts/class_split_heatmap.png)

![Nhóm trùng theo phương pháp](docs/assets/charts/dup_by_method.png)

![Venn nhóm trùng theo split](docs/assets/charts/duplicate_groups_venn.png)

![File bị loại theo split](docs/assets/charts/removals_by_split.png)

![File bị loại theo lý do](docs/assets/charts/removals_by_reason.png)

![Kept vs quarantined mỗi split](docs/assets/charts/kept_vs_quarantined.png)

![Sơ đồ luồng pipeline](docs/assets/pipeline.png)

![Hai ảnh gần giống nhau: một ảnh được giữ, một ảnh vào quarantine](docs/assets/illustrations/duplicates_concept.png)

![Ba thư mục TRAIN, VAL, TEST với lá chắn bảo vệ tập TEST khỏi rò rỉ](docs/assets/illustrations/splits_protection.png)

### Gallery: CrowdHuman 15.000 ảnh (chạy thật trên Kaggle)

Kết quả scale test trên dataset `menhari/crowd-human-crowd-detection` (17,60 GB, YOLO 1 class `person`): 15.000 ảnh (train 12.000, val 1.500, test 1.500), 176 nhóm trùng near, 114 file quarantine, 64 xung đột nhãn, health 1.019 cảnh báo / 0 lỗi. Chi tiết ở `docs/benchmark.md`. Đợt chạy này có 23/25 biểu đồ — 2 biểu đồ theo class bị skip vì tập class vượt 30, từ phiên bản này đã gộp thành top 30 + "other" thay vì bỏ qua.

![Số ảnh mỗi split (CrowdHuman)](docs/assets/crowdhuman/split_sizes.png)

![Tỉ lệ mỗi split (CrowdHuman)](docs/assets/crowdhuman/split_share.png)

![Số ảnh mỗi class (CrowdHuman)](docs/assets/crowdhuman/class_images.png)

![Phân phối kích thước file (CrowdHuman)](docs/assets/crowdhuman/file_size_hist.png)

![Phân phối chiều rộng ảnh (CrowdHuman)](docs/assets/crowdhuman/width_hist.png)

![Phân phối chiều cao ảnh (CrowdHuman)](docs/assets/crowdhuman/height_hist.png)

![Phân phối tỉ lệ w/h (CrowdHuman)](docs/assets/crowdhuman/aspect_hist.png)

![Phân phối diện tích ảnh (CrowdHuman)](docs/assets/crowdhuman/area_hist.png)

![Số box mỗi ảnh (CrowdHuman)](docs/assets/crowdhuman/instances_per_image.png)

![Số box mỗi class (CrowdHuman)](docs/assets/crowdhuman/boxes_per_class.png)

![Phân phối chiều rộng box (CrowdHuman)](docs/assets/crowdhuman/box_width_hist.png)

![Phân phối chiều cao box (CrowdHuman)](docs/assets/crowdhuman/box_height_hist.png)

![Phân phối diện tích box (CrowdHuman)](docs/assets/crowdhuman/box_area_hist.png)

![Scatter tâm box (CrowdHuman)](docs/assets/crowdhuman/box_centers_scatter.png)

![Heatmap tâm box (CrowdHuman)](docs/assets/crowdhuman/box_centers_heatmap.png)

![Scatter w vs h của box (CrowdHuman)](docs/assets/crowdhuman/box_wh_scatter.png)

![Nhóm trùng theo phương pháp (CrowdHuman)](docs/assets/crowdhuman/dup_by_method.png)

![Venn nhóm trùng theo split (CrowdHuman)](docs/assets/crowdhuman/duplicate_groups_venn.png)

![File bị loại theo split (CrowdHuman)](docs/assets/crowdhuman/removals_by_split.png)

![File bị loại theo lý do (CrowdHuman)](docs/assets/crowdhuman/removals_by_reason.png)

![Kept vs quarantined mỗi split (CrowdHuman)](docs/assets/crowdhuman/kept_vs_quarantined.png)

![Vấn đề sức khỏe theo kiểm tra (CrowdHuman)](docs/assets/crowdhuman/health_by_check.png)

![Vấn đề sức khỏe theo mức độ (CrowdHuman)](docs/assets/crowdhuman/health_by_severity.png)

## Ngưỡng

Một cặp ảnh được coi là trùng gần đúng khi pHash **hoặc** dHash nằm
trong ngưỡng (mặc định 10 trên hash 64-bit). Hai hash bổ sung nhau:
dHash đọc dấu gradient ngang nên rất ổn định trước nhiễu JPEG (đo
thực tế: khoảng cách 0 ngay cả ở JPEG quality 30, kể cả ảnh trơn
mà pHash trôi tới 16), còn pHash đọc cấu trúc tần số toàn cục nên
bắt được những thay đổi mà dHash mù (dHash chỉ so sánh trái-phải).
Luật OR thiên về recall; vì file chỉ bị chuyển vào quarantine kèm
báo cáo chứ không bị xóa thẳng nên người dùng vẫn rà soát được.
Hiệu chỉnh bằng `--phash-threshold` / `--dhash-threshold` sau khi đo
trên tập của bạn.

## Giới hạn của MVP (nói thẳng)

- Chưa bắt crop sâu, xoay, lật, đổi màu mạnh — các biến đổi này cần
  vòng đặc trưng sâu và xác minh hình học (SIFT + RANSAC) ở giai đoạn sau.
- Gom nhóm gần đúng hiện chạy pairwise O(n²). Với dataset rất lớn,
  hãy chạy theo từng split trước hoặc chờ vòng FAISS.
- Không có cam kết "sạch 100%": trùng gần đúng là bài toán mờ. Hãy đo
  precision/recall trên các biến thể tự sinh trước khi tin ngưỡng mặc định.
- File hỏng hoặc không đọc được sẽ bị bỏ qua và liệt kê trong
  `images_unreadable`, không làm crash pipeline.
