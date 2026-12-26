# VisionCleanse Desktop — kiến trúc tách lớp GPUI + Python

## Nguyên tắc

GPUI là framework giao diện Rust của Zed; không có cách viết thẳng
giao diện GPUI bằng Python. Vì vậy tách lớp rõ ràng:

```text
┌────────────────────────────────────────────┐
│ VisionCleanse Desktop (Rust + GPUI)        │
│ cửa sổ, điều hướng, lưới ảnh, biểu đồ,     │
│ trạng thái UI, chọn thư mục, tiến trình    │
└──────────────────┬─────────────────────────┘
                   │ JSON-RPC 2.0, newline-delimited
                   │ stdin/stdout của worker
┌──────────────────▼─────────────────────────┐
│ vision-cleanse-worker (Python)             │
│ quét dataset, hash, sức khỏe, quarantine,  │
│ báo cáo HTML/JSON/CSV, biểu đồ             │
└──────────────────┬─────────────────────────┘
                   │
┌──────────────────▼─────────────────────────┐
│ thư viện vision_cleanse (Python, PyPI)     │
│ core.clean(), health, charts, i18n         │
└────────────────────────────────────────────┘
```

## Vì sao tách lớp

- Python giữ toàn bộ logic thị giác máy tính đã kiểm chứng
  (Pillow, numpy, YOLO/COCO, quarantine an toàn, dry-run mặc định).
- Rust/GPUI cho giao diện native GPU-accelerated, nhẹ, không Electron.
- Giao thức JSON-RPC qua stdio đơn giản, debug được, worker chạy độc
  lập không cần GUI; CLI và thư viện Python không đổi.
- Sau này có thể thay GUI khác mà không đụng logic làm sạch.

## Giao thức worker

Mỗi dòng một JSON. Request: `{"jsonrpc":"2.0","id":1,"method":"scan","params":{...}}`.
Method: `ping`, `version`, `scan`. Worker trả `result` hoặc `error`
chuẩn JSON-RPC; log chỉ ghi stderr để không hỏng protocol trên stdout.
Tham số scan khớp CLI: root, splits, phash_threshold, dhash_threshold,
near_mode, hash_algo, apply, quarantine_dir, report_dir, coco, lang,
min_size, yolo, charts.

## Lộ trình

1. Worker JSON-RPC + test (Python).
2. Thiết kế GUI Stitch 10 màn hình + design system.
3. App GPUI: shell, điều hướng, gọi worker, hiển thị kết quả quét.
4. Đóng gói Windows/Linux/macOS kèm Python worker.
5. Mở PR sang MinhTriTM/vision-cleanse để anh Trí duyệt merge.
