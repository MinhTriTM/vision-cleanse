# Ý tưởng mở rộng cho môn Xử lý ảnh

Tài liệu đề xuất lộ trình nâng cấp **VisionCleanse (`v0.3.0`)** từ công cụ CLI/library sang **nền tảng web làm sạch dataset ảnh trực quan**, phục vụ cả nhu cầu thực tế và mục tiêu báo cáo/đồ án môn **Xử lý ảnh**.

> Hiện trạng nền tảng đã có sẵn trong `src/vision_cleanse`: phát hiện trùng lặp Ring 1 (`md5`/`sha256`) & Ring 2 (`pHash`/`dHash` + `UnionFind`), phát hiện xung đột nhãn, kiểm tra sức khỏe cơ bản (`health.py`), bảo mật `data.yaml` (`utils.py`), quarantine kèm `manifest.json`, báo cáo tĩnh `report.html` (`html_report.py`), biểu đồ PNG (`charts.py`) và đồng bộ YOLO/COCO.

---

## 1. Kiến trúc tổng thể đề xuất

```mermaid
flowchart LR
    subgraph Input["Nguồn dữ liệu"]
        L["Local folder (Classic / YOLO / COCO)"]
        HF["Hugging Face Hub Dataset"]
        O["Folder Output từ Kaggle / Colab"]
    end

    subgraph UI["Web UI (Dashboard tương tác)"]
        CFG["Cấu hình pipeline & sinh .ipynb"]
        REV["Duyệt ảnh khả nghi & so sánh 2 bên"]
        EDT["Sửa tên lớp / gộp / remap ID hàng loạt"]
        VIZ["Trực quan hóa thống kê & biểu đồ"]
    end

    subgraph Engine["Execution Engine"]
        API["Backend API (FastAPI) → vision_cleanse.core.clean"]
        NB["File .ipynb xuất tự động (Colab / Kaggle)"]
    end

    L --> CFG
    HF --> CFG
    CFG --> API
    CFG --> NB
    NB --> O
    API --> VIZ
    API --> REV
    O --> VIZ
    O --> REV
    L --> EDT
    API --> EDT
```

### Gợi ý công nghệ gọn nhẹ (phù hợp quy mô đồ án)
- **Phương án nhanh (demo sớm):** **Streamlit** hoặc **Gradio** gọi trực tiếp hàm Python trong `vision_cleanse`.
- **Phương án chuẩn sản phẩm (UI đẹp, mượt, so sánh 2 bên tốt):** **FastAPI** (wrap `clean()`, đọc/ghi `report.json`, serve ảnh local an toàn trong phạm vi `root`) + **React + Vite + Tailwind CSS**.

---

## 2. Web giao diện thao tác người dùng

### 2.1 Quản lý Input dữ liệu (Local & Hugging Face)
- **Local:** chọn đường dẫn thư mục dataset (tự nhận diện `classic` hay `yolo` qua `utils.detect_layout`), tùy chọn file `data.yaml` và file COCO `.json`, cảnh báo sớm nếu `data.yaml` trỏ ra ngoài `root` (giữ nguyên nguyên tắc bảo mật hiện có).
- **Hugging Face Hub:**
  - Nhập `repo_id` (ví dụ `user/dataset`), chọn `revision`/`branch`, `config` và `split`.
  - Hỗ trợ nhập token tạm thời cho dataset private (chỉ giữ trong phiên, không ghi vào log/report).
  - Cho phép **tải về cache local** để chạy ngay hoặc **chỉ lưu metadata** để nhúng thẳng vào notebook `.ipynb` chạy trên Colab/Kaggle.
- **Cấu hình trực quan:** thanh trượt chỉnh `phash_threshold`, `dhash_threshold`, `near_mode` (`or`/`and`), `hash_algo`, `min_size`, chọn `splits`, bật/tắt `dry-run` vs `apply` (vẫn mặc định `dry-run` an toàn).

### 2.2 Xuất file `.ipynb` chạy tự động trên Google Colab / Kaggle
Khi người dùng không muốn chạy local (dataset lớn, máy yếu, hoặc muốn tận dụng GPU/CPU cloud), web UI cho phép bấm **"Xuất Notebook (.ipynb)"**:
- Tự động đóng gói cấu hình đã chọn trên UI thành JSON ngay trong cell cấu hình của notebook.
- Sinh sẵn các cell chuẩn theo nền tảng đích:
  - **Google Colab:** cài `vision-cleanse[charts]` + `poppler-utils`, mount Google Drive (hoặc tải từ Hugging Face Hub), chạy pipeline, hiển thị inline các biểu đồ quan trọng, nén output thành `.zip` để tải về hoặc đẩy ngược lại Drive.
  - **Kaggle:** tự nhận đường dẫn `/kaggle/input/<dataset>`, xuất kết quả sang `/kaggle/working/vision_cleanse_output/`, nén thành file `.zip` ở tab Output.
- Bổ sung tùy chọn **tạo thumbnail thu nhỏ** trong folder output (ví dụ `preview_thumbs/` + mapping trong `report.json`) để khi mang folder từ Colab/Kaggle về mở trên web local vẫn **xem được ảnh đối chiếu** mà không cần tải lại toàn bộ dataset gốc dung lượng lớn.

### 2.3 Xem output chi tiết & duyệt ảnh khả nghi (Human-in-the-loop)
Nâng cấp từ `html_report.py` tĩnh hiện tại thành màn hình duyệt tương tác:
- **Duyệt hàng chờ ảnh khả nghi:** lọc theo loại vấn đề (`near`, `exact`, `conflict`, `blank`, `tiny`, `corrupt`, `invalid_label`, `empty_label`, `missing_label`, `unknown_class`, `blur`, ...).
- **So sánh song song 2 bên (Side-by-side Comparison):**
  - Hiển thị ảnh **Keeper (giữ lại)** bên trái và ảnh **Nghi trùng / Loại bỏ** bên phải.
  - Hỗ trợ **đồng bộ zoom/pan**, thanh trượt **overlay/swipe** (kéo chồng ảnh để soi sai khác pixel), và chế độ **Difference Map** (`|A - B|` khuếch đại) trực tiếp phục vụ bài học Xử lý ảnh.
  - Hiển thị bảng thông số đối chiếu: `split`, `resolution`, `file size`, `label`, `pHash Hamming`, `dHash Hamming`, `reason`, và **vẽ đè bounding box YOLO** lên ảnh để phát hiện lệch nhãn ngay bằng mắt.
  - Cho phép người dùng **quyết định lại**: giữ cả hai (false positive), hoán đổi Keeper, loại bỏ thủ công, hoặc giải quyết xung đột nhãn trực tiếp ngay trên UI trước khi bấm `Apply Quarantine`.
  - Hỗ trợ phím tắt nhanh (`←`/`→` chuyển cặp, `K` giữ, `D` quarantine, `S` đổi keeper, `Space` bật/tắt diff).

### 2.4 Nhập & xem lại folder output từ Kaggle / Google Colab
- Cho phép kéo-thả hoặc chọn thư mục / file `.zip` kết quả từ Kaggle hoặc Colab.
- Tự động đọc và kiểm tra tính hợp lệ của `report.json`, `conflict_report.csv`, `manifest.json`, `charts/*.png` (và `preview_thumbs/` nếu có).
- Hiển thị dashboard trực quan, đồng nhất giao diện với bản chạy local:
  - Thẻ KPI tổng quan (tổng ảnh, nhóm `exact`/`near`, số file cần quarantine, xung đột nhãn, lỗi/cảnh báo sức khỏe, tỷ lệ nhãn rỗng).
  - Bộ sưu tập biểu đồ tương tác (phân bố split, kích thước/tỷ lệ ảnh, mật độ & tâm bbox, Venn rò rỉ `train`/`val`/`test`, kept vs quarantined).
  - **So sánh nhiều lần chạy (Run Comparison):** mở 2 `report.json` (ví dụ `near_mode=or` vs `and`, hoặc threshold `6` vs `10` vs `14`) để xem trực quan độ chênh lệch số nhóm phát hiện và số file bị loại.

### 2.5 Chỉnh sửa tên lớp (Class Name) và Class ID nhanh hàng loạt
Giải quyết trực tiếp các lỗi dataset thực tế (lỗi `unknown_class` trong `health.py`, gộp dataset từ nhiều nguồn bị lệch ID/tên lớp):
- Bảng quản lý lớp trực quan hiển thị: `ID`, `Tên hiện tại`, `Số ảnh`, `Số box`, `Phân bố theo split`, kèm **ảnh mẫu minh họa** cho từng lớp.
- Các thao tác hàng loạt (Batch Operations):
  - **Đổi tên lớp** (cập nhật `data.yaml` / `categories` trong COCO JSON / tên thư mục nếu layout `classic`).
  - **Remap / hoán đổi Class ID** (kéo-thả đổi thứ tự ID hoặc gán lại theo bảng ánh xạ `old_id → new_id`).
  - **Gộp nhiều lớp thành một (Merge classes)** (ví dụ `car`, `auto`, `sedan` → `car`).
  - **Xóa lớp** kèm 2 chế độ rõ ràng: chỉ xóa dòng annotation thuộc lớp đó, hoặc di chuyển luôn ảnh chỉ chứa lớp đó vào quarantine.
  - **Tìm & thay thế / chuẩn hóa tên lớp** (lowercase, trim khoảng trắng, snake_case, xử lý trùng tên).
- **An toàn trước khi ghi:** hiển thị **bảng xem trước thay đổi (Dry-run diff preview)** số file/dòng sẽ bị sửa, **tự động sao lưu (backup)** nhãn trước khi áp dụng, và hỗ trợ **Undo/Rollback** qua manifest riêng.

---

## 3. Đề xuất tính năng bổ sung để làm "clean dataset" toàn diện hơn

Các tính năng dưới đây được chọn để vừa nâng cao chất lượng thực tế của phần mềm, vừa thể hiện rõ kiến thức nền tảng **Xử lý ảnh** (phù hợp đánh giá môn học):

### 3.1 Nâng cấp thuật toán phát hiện trùng lặp (Ring 3 & Ring 4)
| Hạng mục | Kỹ thuật Xử lý ảnh / CV | Giá trị mang lại |
| --- | --- | --- |
| **Chống biến đổi xoay / lật** | Tính `pHash`/`dHash` trên phiên bản gốc + lật ngang + xoay `90°/180°/270°` (invariant hash). | Bắt được ảnh bị augmentation (flip/rotate) lọt sang `val`/`test`. |
| **Ring 3 — Khớp đặc trưng cục bộ** | **ORB / SIFT + BFMatcher/FLANN + RANSAC** (tỷ lệ inlier). | Bắt được ảnh bị **crop, thay đổi phối cảnh, che khuất nhẹ** — điểm yếu đã ghi nhận của `pHash`/`dHash`. |
| **Ring 4 — Embedding ngữ nghĩa & tìm kiếm nhanh** | Vector embedding (CLIP/DINOv2/ResNet) + chỉ mục **FAISS** (thay `O(n²)` trong `matchers.py`). | Tăng tốc độ lên dataset hàng chục/trăm nghìn ảnh và bắt trùng lặp ngữ nghĩa. |
| **Cụm chuỗi video / burst shot** | So sánh thứ tự tên file/timestamp kết hợp ngưỡng hash chuỗi. | Gom cả chuỗi frame liên tiếp giống nhau vào chung 1 cụm trước khi chia `train`/`val`/`test`. |

### 3.2 Đánh giá chất lượng ảnh (Image Quality Assessment — Xử lý ảnh cổ điển)
Bổ sung các check mới vào `health.py` kèm ngưỡng cấu hình được trên UI:
- **Phát hiện ảnh mờ (Blur):** phương sai **Laplacian** (`Var(∇²I)`) hoặc toán tử **Tenengrad / Sobel gradient energy**.
- **Đánh giá phơi sáng (Exposure):** phân tích **histogram cường độ sáng** để gắn cờ ảnh cháy sáng (overexposed) hoặc thiếu sáng (underexposed).
- **Độ tương phản thấp / sương mù (Low contrast):** dựa trên khoảng percentile (vd. `P95 - P5`) hoặc độ lệch chuẩn tương phản cục bộ.
- **Ước lượng nhiễu cao (Noise / JPEG artifact):** lọc cao tần hoặc ước lượng độ lệch chuẩn phần dư Laplacian/Wavelet; phát hiện blocking artifact của ảnh nén quá nặng.
- **Sai hướng ảnh / EXIF Orientation:** kiểm tra tag EXIF `Orientation` gây hiện tượng ảnh hiển thị đúng trong viewer nhưng bị xoay 90°/180° khi thư viện huấn luyện đọc.
- **Ảnh chứa dải viền đen / letterbox bất thường:** đo tỷ lệ hàng/cột có độ lệch chuẩn thấp ở biên ảnh.

### 3.3 Kiểm tra & làm sạch Annotation (Bounding Box & Segmentation)
- **Hình học bounding box:** phát hiện box quá nhỏ (diện tích hoặc cạnh `< threshold`), box quá lớn chiếm gần toàn ảnh, box vượt biên ảnh (sau khi quy đổi từ `(x, y, w, h)`), hoặc box có tỷ lệ khung hình (aspect ratio) bất thường (IQR / Z-score outlier theo từng lớp).
- **Box trùng chồng trong cùng ảnh:** tính **IoU** giữa các box cùng lớp (gắn cờ nhãn vẽ đúp cần xem lại).
- **Chế độ sửa an toàn có duyệt:** tự cắt (clip) tọa độ vượt biên về `[0, 1]`, loại bỏ dòng nhãn trùng hệt nhau, hoặc đồng bộ xóa nhãn orphan.
- **Mở rộng sang COCO:** áp dụng các kiểm tra hình học/chồng lấn tương tự cho file COCO `.json` (hiện `health.py` mới kiểm tra sâu cho YOLO `.txt`).

### 3.4 Tái chia split chống rò rỉ dữ liệu (Leakage-free Split)
- Sau khi phát hiện cụm ảnh trùng/chuỗi frame, cung cấp công cụ **xuất bộ split mới** (`train`/`val`/`test`) theo nguyên tắc **Group-aware Stratified Split**:
  - Các ảnh cùng cụm gần giống (nếu user chọn giữ nhiều phiên bản augmentation) **luôn nằm chung 1 split**.
  - Cân bằng tỷ lệ lớp giữa các split tốt nhất có thể.
- Hiển thị biểu đồ so sánh phân bố lớp & Venn leakage **trước và sau khi clean**.

### 3.5 Khả năng hoàn tác, quản lý phiên bản & đánh giá thực nghiệm
- **One-click Restore (Undo Quarantine):** đọc `manifest.json` để khôi phục toàn bộ hoặc từng file riêng lẻ về đúng vị trí gốc.
- **Preset cấu hình & Lịch sử chạy (Run History):** lưu cấu hình theo từng loại bài toán (vd. *Dataset chụp thực địa*, *Dataset cắt từ video*, *Dataset y tế*).
- **Chế độ Benchmark trước–sau clean (phục vụ báo cáo môn học):** lưu thống kê Before/After (số ảnh, tỷ lệ trùng, tỷ lệ rò rỉ `train`/`val`/`test`, số lỗi nhãn) và cho phép ghi nhận chỉ số mô hình (Precision/Recall/mAP/F1) để minh chứng hiệu quả làm sạch.
- **Gợi ý đẩy ngược dataset sạch lên Hugging Face Hub:** đóng gói bộ dataset đã làm sạch + README dataset card tự động ghi lại quy trình lọc/ngưỡng đã dùng.

---

## 4. Lộ trình triển khai gợi ý

| Giai đoạn | Mục tiêu chính | Kết quả bàn giao |
| --- | --- | --- |
| **Giai đoạn 1 (MVP Web)** | Wrapping `clean()` bằng API/UI, input local, import folder output từ Colab/Kaggle, xem dashboard + biểu đồ. | Chạy được trên trình duyệt, xem lại mọi report cũ trực quan. |
| **Giai đoạn 2 (Duyệt & Sửa nhãn)** | Màn hình duyệt ảnh khả nghi, so sánh 2 bên (zoom, overlay box, diff map), chỉnh sửa tên lớp/ID hàng loạt có dry-run + backup. | Giải quyết trọn vẹn vòng lặp Human-in-the-loop. |
| **Giai đoạn 3 (Cloud Workflow)** | Tích hợp tải dataset từ Hugging Face Hub + trình sinh file `.ipynb` tự động cho Colab/Kaggle kèm `preview_thumbs`. | Không phụ thuộc phần cứng local, kết nối mượt Cloud ↔ Local UI. |
| **Giai đoạn 4 (Mở rộng Xử lý ảnh)** | Thêm blur/exposure/contrast/noise checks, IoU/outlier bbox, Ring 3 (ORB/SIFT + RANSAC), flip/rotate-invariant hash, group-aware split. | Nổi bật giá trị học thuật môn Xử lý ảnh. |
| **Giai đoạn 5 (Quy mô lớn)** | Ring 4 (Deep Embeddings + FAISS), undo quarantine trên UI, so sánh nhiều run, benchmark before/after. | Hoàn thiện thành công cụ chuyên nghiệp cho dataset lớn. |

---

## 5. Điểm nhấn kỹ thuật khi trình bày đồ án môn Xử lý ảnh
1. **Minh họa trực quan các phép toán kinh điển:** `DCT-II` trong `pHash`, gradient ngang trong `dHash`, `Laplacian` đo độ mờ, `Histogram` đánh giá phơi sáng, `Difference Map` & `SIFT/ORB + RANSAC` khi so sánh cặp ảnh 2 bên.
2. **Thực nghiệm định lượng rõ ràng:** so sánh `near_mode="or"` vs `"and"`, đối chiếu tốc độ/độ chính xác giữa Ring 1–2–3, và so sánh kết quả trước–sau clean trên một dataset thật (ví dụ có trùng lặp / rò rỉ `train`/`val`/`test`).
3. **Tính ứng dụng cao:** hỗ trợ đầy đủ vòng đời dữ liệu *Local / Hugging Face → Colab / Kaggle (`.ipynb`) → Import Output → Duyệt 2 bên → Sửa nhãn hàng loạt → Export dataset sạch*.
