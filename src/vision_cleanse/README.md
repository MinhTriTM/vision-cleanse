# `src/vision_cleanse` — Tài liệu kỹ thuật cho dev

Package lõi của **VisionCleanse** (`v0.3.0`): phát hiện ảnh trùng lặp chính xác (Ring 1) và gần đúng (Ring 2), chống rò rỉ dữ liệu giữa `train`/`val`/`test`, phát hiện xung đột nhãn, kiểm tra sức khỏe dataset, cách ly file an toàn (quarantine) và xuất báo cáo / biểu đồ / đồng bộ nhãn YOLO & COCO.

> Quy ước ngôn ngữ: code/docstring và key trong `report.json` dùng tiếng Anh; thông báo CLI hỗ trợ `vi` (mặc định) / `en` / `zh` qua `i18n.py`; giao diện `report.html` dùng tiếng Việt; tiêu đề biểu đồ PNG dùng tiếng Anh.

---

## 1. Cấu trúc module

| File | Vai trò |
| --- | --- |
| `__init__.py` | Khai báo `__version__ = "0.3.0"`, export `clean` và `t`. |
| `cli.py` | Entry point `vision-cleanse`: parse tham số, ép UTF-8 cho console Windows, gọi `clean()`, in tóm tắt. |
| `core.py` | Điều phối toàn bộ pipeline (`clean`), ưu tiên split, chọn bản giữ lại, xử lý xung đột nhãn (`resolve_group`). |
| `extractors.py` | Trích xuất đặc trưng Ring 1 (`file_hash`) và Ring 2 (`dhash`, `phash`), kích thước ảnh và phát hiện ảnh trơn (`is_blank`). |
| `matchers.py` | Tính khoảng cách Hamming, gom nhóm trùng lặp bằng `UnionFind` (`group_duplicates`). |
| `utils.py` | Đọc `data.yaml` (không cần PyYAML), nhận diện layout classic/YOLO, quét ảnh có chặn path ngoài `root`, quarantine + manifest, xuất JSON/CSV, đồng bộ COCO. |
| `health.py` | Kiểm tra sức khỏe dataset (file lỗi/trơn/nhỏ, nhãn YOLO, trùng tên khác nội dung, trùng nội bộ tập `test`). |
| `i18n.py` | Bảng thông điệp đa ngôn ngữ (`vi`, `en`, `zh`) và hàm `t()`. |
| `html_report.py` | Sinh báo cáo `report.html` tự chứa (thumbnail JPEG base64 + CSS/JS thuần) để duyệt từng nhóm trùng. |
| `charts.py` | Render tối đa 25 biểu đồ PNG (`1600×900`) từ SVG inline qua WeasyPrint + `pdftoppm`. |

---

## 2. Luồng xử lý chính

```mermaid
flowchart TD
    A["CLI (cli.py) / API clean()"] --> B["utils.discover(): nhận diện layout + lọc path an toàn"]
    B --> C["extractors: md5/sha256, pHash, dHash, size, is_blank"]
    C --> D["matchers.group_duplicates(): Union-Find"]
    D --> E["core.resolve_group(): phát hiện xung đột / chọn keeper"]
    E --> F["health.run_health_checks(): lỗi, cảnh báo, thống kê"]
    F --> G{"charts_dir?"}
    G -- Có --> H["charts.generate_charts() (chạy trước khi ghi report)"]
    G -- Không --> I{"report_dir?"}
    H --> I
    I -- Có --> J["report.html + report.json + conflict_report.csv (nếu có)"]
    I -- Không --> K{"coco_path?"}
    J --> K
    K -- Có --> L["dry-run: đếm | apply: utils.sync_coco()"]
    K -- Không --> M{"dry_run=False?"}
    L --> M
    M -- Có --> N["utils.move_to_quarantine() + manifest.json"]
    M -- Không --> O["Trả về dict report"]
    N --> O
```

### Hợp đồng an toàn (Safety Contract)
- **Mặc định dry-run**: không di chuyển file nếu không truyền `--apply` (`dry_run=False`).
- **Không bao giờ xóa cứng**: file bị loại chỉ được `shutil.move` vào thư mục quarantine giữ nguyên cấu trúc thư mục tương đối, kèm `manifest.json` để hoàn tác.
- **Không tự giải quyết xung đột nhãn**: nếu một nhóm trùng có nhiều hơn 1 tập nhãn khác nhau, toàn bộ nhóm được giữ lại và ghi vào `conflict_report.csv`.
- **Bảo vệ tập đánh giá**: ưu tiên split `test > val/validation > train/training > khác`.
- **Chọn keeper tất định (deterministic)**: trong cùng split, giữ ảnh theo thứ tự: độ phân giải lớn nhất (`w * h`) → dung lượng lớn nhất → đường dẫn nhỏ nhất theo thứ tự từ điển.
- **`data.yaml` là input không tin cậy**: đường dẫn tuyệt đối, `../` hoặc symlink trỏ ra ngoài `root` bị bỏ qua kèm cảnh báo (trừ khi bật `--allow-external-splits`).

---

## 3. Các giải thuật cốt lõi

### 3.1 Trích xuất đặc trưng (`extractors.py`)
- **Ring 1 — Hash chính xác (`file_hash`)**: đọc file theo stream từng chunk `1 MB`, băm `md5` (mặc định) hoặc `sha256`.
- **Ring 2 — dHash (`dhash`)**: chuyển grayscale → resize `LANCZOS` về `(hash_size+1, hash_size)` (mặc định `9×8`) → so sánh bit `pixels[:, 1:] > pixels[:, :-1]` → đóng gói thành số nguyên `64-bit`. Bền vững với nén JPEG nặng nhưng chỉ bắt gradient ngang.
- **Ring 2 — pHash (`phash`)**: chuyển grayscale → resize về `(hash_size * highfreq_factor, ...)` (mặc định `32×32`) → nhân ma trận DCT-II trực giao (`dct @ pixels @ dct.T`, ma trận DCT được cache bằng `lru_cache(maxsize=8)`) → lấy khối tần số thấp `[:8, :8]` → đặt ngưỡng theo `median` → số nguyên `64-bit`. Bổ trợ dHash ở cấu trúc tần số thấp toàn cục.
- **Ảnh trơn (`is_blank`)**: resize grayscale `32×32`, nếu `std < 1.0` thì đánh dấu `blank=True`. Ảnh trơn không có cấu trúc cho pHash/dHash (dHash luôn = 0, pHash nhiễu float), nên bị loại khỏi cạnh `near` (vẫn nhóm `exact` nếu trùng byte).

### 3.2 Gom nhóm trùng lặp (`matchers.py`)
- **Khoảng cách Hamming (`hamming`)**: `(a ^ b).bit_count()` (có fallback `bin(a ^ b).count("1")` cho Python `< 3.10`).
- **Quy tắc nối cạnh (`near_mode`)**: duyệt cặp `O(n²)` với `dp = hamming(phash) <= phash_threshold` và `dd = hamming(dhash) <= dhash_threshold`:
  - `"or"` (mặc định): `dp or dd` — ưu tiên recall (bắt được ảnh nén mạnh bị trôi pHash).
  - `"and"`: `dp and dd` — chặt hơn, giảm dương tính giả trên bộ ảnh cùng bố cục.
  - Nếu một trong hai ảnh có `blank=True` thì `near = False`.
  - Hai ảnh được nối bằng `UnionFind` (path halving) nếu cùng `md5` **hoặc** `near`.
- **Phân loại nhóm**: `method = "exact"` khi mọi thành viên chung đúng 1 `md5`, ngược lại là `"near"`.

### 3.3 Giải quyết nhóm & phát hiện xung đột (`core.py`)
- Với mỗi nhóm, lấy tập `class_sets = {m["classes"] for m in members if m.get("classes")}`. Thành viên không có nhãn không tự gây xung đột.
- `len(class_sets) > 1` → xung đột nhãn, giữ toàn bộ nhóm (`removed = []`).
- Ngược lại → sort theo `_keeper_key`:
  `(_split_rank(split), -(w * h), -size, str(path))`
  Giữ `ordered[0]`, phần còn lại gán lý do `duplicate_in_lower_priority_split` hoặc `duplicate_within_same_split`.

### 3.4 Bảo mật đường dẫn & nhận diện layout (`utils.py`)
- **Layout auto-detect (`detect_layout`)**:
  - `classic`: `root/<split>/[<class>/]<image>` kèm `.txt` nằm cạnh ảnh.
  - `yolo`: `root/images/<split>/` + `root/labels/<split>/` (hoặc split path khai báo trong `data.yaml`, ưu tiên resolve theo `path:` trước rồi đến thư mục chứa `data.yaml`).
- **Chặn thoát `root` (`_is_within`)**: dùng `Path.resolve().relative_to(root.resolve())`. Áp dụng ở cả 2 lớp: lúc quét (`detect_layout` / `discover`) và lúc di chuyển file (`move_to_quarantine`, ném `ValueError`).
- **Chống ghi đè khi quarantine (`_unique_dest`)**: nếu đích đã tồn tại (trường hợp fallback ngoài root), gắn suffix 8 ký tự đầu SHA-1 của đường dẫn nguồn + bộ đếm.

### 3.5 Đồng bộ COCO theo ngữ cảnh đường dẫn (`utils.py`)
- Hàm `_coco_matches` tránh 2 lỗi của cách so khớp basename cũ (bỏ sót đường dẫn có prefix thư mục và xóa nhầm ảnh trùng tên ở split khác):
  - Bắt buộc cùng `basename`.
  - Nếu `file_name` chỉ có tên file (không có thư mục): chỉ khớp khi tên đó **duy nhất** trong toàn bộ file COCO; nếu trùng lặp thì giữ nguyên và thêm cảnh báo.
  - Nếu có thư mục: khớp khi `file_name` là suffix của đường dẫn bị xóa, hoặc thư mục cha trùng nhau.
- Không bao giờ ghi đè file COCO gốc (mặc định xuất `<coco>.cleaned.json`).

### 3.6 Kiểm tra sức khỏe dataset (`health.py`)
- **Mức file** (luôn chạy): `zero_byte` (`error`), `corrupt` (`error`), `blank` (`warning`, `std < 1.0` trên ảnh gốc), `tiny` (`warning`, `max(w, h) < min_size`), `other_file` (`info`).
- **Nhãn YOLO** (tự bật khi tìm thấy `.txt` hoặc truyền `--yolo`): `missing_label` (`warning`), `orphan_label` (`warning`), `invalid_label` (`error`: lỗi UTF-8, không đủ 5 cột, `cls < 0` hoặc tọa độ ngoài `[0, 1]`), `empty_label` (`warning`), `unknown_class` (`warning`: class id vượt quá `len(names)` trong `data.yaml`, cảnh báo 1 lần/file). Xuất thêm thống kê `label_diagnostics`.
- **Mức liên file / nhóm**: `dup_basename` (`warning`: cùng tên file nhưng khác `md5`), `test_internal_dup` (`warning`: nhóm trùng có `>= 2` thành viên thuộc `test`).
- `clean = (errors == 0 and warnings == 0)` (`info` không chặn kết quả sạch).

---

## 4. Tra cứu nhanh các hàm chính

| Module | Hàm / Lớp | Mô tả ngắn |
| --- | --- | --- |
| `cli.py` | `build_parser()` | Khởi tạo `ArgumentParser` cho lệnh `vision-cleanse`. |
| `cli.py` | `main(argv=None)` | Chạy CLI, bắt `ChartsUnavailableError` (mã thoát `2`), in kết quả & health check (tối đa 50 findings trên console). |
| `core.py` | `clean(...)` | API chính chạy toàn pipeline và trả về dict `report`. |
| `core.py` | `resolve_group(group_id, group, records)` | Phân loại 1 nhóm thành `kept` / `removed` / `conflict`. |
| `core.py` | `_keeper_key(rec)`, `_split_rank(split)` | Khóa sắp xếp chọn ảnh giữ lại theo ưu tiên split → diện tích → dung lượng → path. |
| `extractors.py` | `file_hash(path, algo="md5")` | Stream hash file theo chunk 1 MB. |
| `extractors.py` | `image_size(path)` | Lấy `(width, height)` qua Pillow header. |
| `extractors.py` | `dhash(path, hash_size=8)` | Tính dHash 64-bit. |
| `extractors.py` | `phash(path, hash_size=8, highfreq_factor=4)` | Tính pHash 64-bit bằng DCT-II có cache (`_dct_matrix_cached`). |
| `extractors.py` | `is_blank(path)` | Kiểm tra ảnh trơn (`std < 1.0` ở kích thước `32×32`). |
| `matchers.py` | `hamming(a, b)` | Khoảng cách Hamming giữa 2 hash nguyên. |
| `matchers.py` | `UnionFind` | Cấu trúc disjoint-set (`find`, `union`, `groups`). |
| `matchers.py` | `group_duplicates(records, phash_threshold, dhash_threshold, near_mode)` | Gom nhóm `exact`/`near` theo ngưỡng Hamming và `near_mode`. |
| `utils.py` | `parse_data_yaml(path)` | Parse `names` (list/dict, block/inline), `nc`, `path`, `train`/`val`/`test`. |
| `utils.py` | `detect_layout(root, allow_external_splits)` | Nhận diện `classic` hay `yolo` và lọc path ngoài `root`. |
| `utils.py` | `discover(root, splits, allow_external_splits)` | Quét ảnh, gắn nhãn & `label_path`, trả `(records, missing, layout)`. |
| `utils.py` | `move_to_quarantine(...)` | Chuyển ảnh + nhãn `.txt` vào quarantine theo cây tương đối, chặn path ngoài `root`. |
| `utils.py` | `sync_coco(coco_path, removed_image_paths, output_path)` | Xuất bản sao COCO đã lọc ảnh/annotation tương ứng. |
| `utils.py` | `write_manifest`, `write_conflict_report`, `write_json_report` | Ghi `manifest.json`, `conflict_report.csv`, `report.json`. |
| `health.py` | `run_health_checks(...)` | Chạy tất cả rule kiểm tra và trả `findings`, `counts`, `class_distribution`, `label_diagnostics`, `clean`. |
| `i18n.py` | `normalize_lang(lang)`, `t(key, lang="vi", **kwargs)` | Chuẩn hóa mã ngôn ngữ (`vi-VN` → `vi`) và tra chuỗi bản địa hóa (fallback `en`). |
| `html_report.py` | `write_html_report(report_dir, report, records)` | Xuất `report.html` có bộ lọc `method`/`conflict`/search, tối đa `100` ảnh/nhóm và `200` findings. |
| `charts.py` | `classify_duplicate_groups(detail)` | Đếm số nhóm trùng theo 7 vùng Venn (`train`, `val`, `test` và các giao). |
| `charts.py` | `generate_charts(report, records, outdir)` | Xuất 3 nhóm PNG (Overview: 9, Boxes YOLO: 9, Cleaning: 7); chart thiếu dữ liệu ghi vào `skipped`. |

---

## 5. Lưu ý cho dev khi bảo trì / mở rộng

- **Độ phức tạp**: `group_duplicates` đang chạy `O(n²)` (phù hợp tập vừa và nhỏ; thiết kế dự kiến mở rộng vector index / FAISS và SIFT+RANSAC ở các ring sau).
- **Tránh record lỗi nửa chừng**: trong `core.py`, mọi feature phải tính xong vào biến cục bộ trước khi gọi `rec.update(...)` để file hỏng không bao giờ lọt vào bước gom nhóm với thiếu key `md5`.
- **Khác biệt nhỏ khi kiểm tra `blank`**: `extractors.is_blank` đo `std < 1.0` trên ảnh thu nhỏ `32×32`, còn `health.run_health_checks` đo trên ảnh grayscale độ phân giải gốc.
- **Ràng buộc render biểu đồ (`charts.py`)**: chỉ import `weasyprint` khi gọi `generate_charts()` (thiếu `weasyprint` hoặc `pdftoppm` sẽ ném `ChartsUnavailableError`). Template SVG **không dùng** `linearGradient` và `mix-blend-mode` (biểu đồ Venn dùng `fill-opacity="0.55"`) để tương thích WeasyPrint; scatter tự downsample tối đa `5000` box bằng `_sample()`.
- **Console Windows**: `cli.py` gọi `reconfigure(encoding="utf-8")` cho `stdout`/`stderr` để tránh lỗi `cp1252` khi in tiếng Việt.
- **Key báo cáo cố định**: không dịch key trong `report.json` để tránh phá vỡ script/chart tiêu thụ báo cáo.
