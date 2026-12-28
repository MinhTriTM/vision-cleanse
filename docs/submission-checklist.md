# Checklist demo & nộp bài — VisionCleanse Desktop

Dùng khi demo trước lớp/giám khảo hoặc nộp PR. Mọi mục dưới đây là
dry-run: **không file nào bị di chuyển** cho tới khi chạy CLI với
`--apply` (GUI hiện chỉ quét dry-run).

## Trước buổi demo

- [ ] Cài Python ≥ 3.10, kiểm tra: `python3 --version`
      (Windows: `python --version`, đặt `VISION_CLEANSE_PYTHON=python`).
- [ ] Cài worker: `pip install -e .` ở thư mục gốc repo
      (hoặc chạy trong repo, app tự tìm `src/`).
- [ ] Cài Rust stable qua rustup; kiểm tra `cargo --version`.
- [ ] Build sẵn một lần để demo không chờ biên dịch:
      `cd desktop && cargo build`
- [ ] Chuẩn bị dataset mẫu nhỏ có sẵn trùng lặp để thấy kết quả ngay,
      ví dụ cấu trúc `dataset/train/cat/a.png`, `dataset/test/cat/a_copy.png`
      (cùng nội dung), `dataset/train/cat/b.png` (khác nội dung).
- [ ] Chạy thử trọn luồng một lần trước buổi demo (mục dưới).

## Chạy demo

```bash
cd desktop
VISION_CLEANSE_DATASET=/duong/dan/dataset cargo run
```

Windows (PowerShell):

```powershell
cd desktop
$env:VISION_CLEANSE_PYTHON = "python"
$env:VISION_CLEANSE_DATASET = "C:\duong\dan\dataset"
cargo run
```

macOS/Linux: như lệnh bash ở trên; `VISION_CLEANSE_PYTHON` mặc định
là `python3`.

## Luồng trình diễn gợi ý (3–5 phút)

1. **Tổng quan**: chỉ chấm trạng thái worker (xanh = đã kết nối,
   kèm phiên bản). Giải thích kiến trúc tách lớp GPUI Rust + Python
   worker JSON-RPC NDJSON — không viết GPUI bằng Python được.
2. **Quét dataset**: bấm vào ô đường dẫn, sửa/gõ đường dẫn, Enter.
   Ô báo đỏ nếu thư mục không tồn tại hoặc thiếu split
   train/val/test; nút quét xám khi chưa hợp lệ.
3. Bấm **Quét thử (dry-run)**: nút chuyển "Đang quét…", xuất hiện
   nút **Hủy quét**. Quét lâu hơn 30 giây sẽ hiện số giây đã chạy;
   heartbeat ping mỗi ~5 giây phân biệt quét lâu với worker treo.
4. Kết quả: thẻ số liệu (ảnh tìm thấy, cần quarantine, sạch/chưa,
   nhóm trùng, xung đột nhãn).
5. **Nhóm trùng lặp / Xung đột nhãn / Sức khỏe / Quarantine**:
   bảng dòng thật từ report của worker (tối đa 50 dòng/mục).
   Nhấn mạnh: xung đột nhãn không tự xóa, cần người quyết.
6. **Cài đặt**: chỉnh ngưỡng pHash/dHash, đổi hash MD5/SHA-256,
   ngôn ngữ vi/en/zh — lưu tự động vào file config
   (`~/.config/visioncleanse/settings.json`, Windows
   `%APPDATA%\visioncleanse\settings.json`, hoặc
   `VISION_CLEANSE_CONFIG`). Mở lại app để chứng minh cài đặt còn.
7. Đóng app: worker nhận `shutdown`, hủy scan đang chạy và thoát
   sạch, không để process mồ côi.

## Kiểm chứng trước khi nộp

```bash
# Python: toàn suite (worker gồm cancel/shutdown/busy/heartbeat)
cd tests && PYTHONPATH=../src:. python3 -m unittest discover -v

# Rust: kiểm tra biên dịch + build
cd ../desktop && cargo check && cargo build
```

Ghi lại số test thật và kết quả build vào mô tả PR/bài nộp.
GUI cần chạy trực quan trên máy có màn hình (Windows/macOS/Linux
desktop) — máy CI/headless chỉ chứng minh được biên dịch.

## Troubleshooting

| Hiện tượng | Cách xử lý |
| --- | --- |
| Chấm worker đỏ, "Không chạy được worker" | Kiểm tra `VISION_CLEANSE_PYTHON` trỏ đúng Python ≥ 3.10; chạy tay `python3 -u -m vision_cleanse.worker` xem log stderr. |
| "Worker không trả lời heartbeat >15 giây" | Worker treo/crash. Đóng mở lại app; chạy worker thủ công để xem traceback. |
| Nút quét xám | Đường dẫn dataset sai hoặc thiếu thư mục split — dòng báo đỏ ngay dưới ô đường dẫn nói rõ lý do. |
| Quét rất lâu | Dataset lớn; bấm **Hủy quét** (hủy hợp tác tại checkpoint giữa các file), hoặc tăng ngưỡng/kiểm tra lại dataset. |
| Windows không có `python3` | Đặt `VISION_CLEANSE_PYTHON=python`. |
| Linux thiếu thư viện build | Cài gói hệ thống trong `desktop/README.md`. |
| Cài đặt không lưu | Kiểm tra quyền ghi thư mục config, hoặc đặt `VISION_CLEANSE_CONFIG` tới nơi ghi được. |
