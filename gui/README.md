# VisionCleanse GUI (Flet)

Giao diện desktop/web bằng **Flet** mô phỏng bố cục và phong cách của **ViVu App** (`GREY_100`, thanh header trắng có pill cam, sidebar trái cố định `250px`, thẻ trắng bo góc có shadow nhẹ, bảng màu nhấn `ORANGE_700` / `ORANGE_50`).

> Lõi `vision_cleanse` vẫn giữ nguyên chỉ cần `Pillow` + `numpy`; `flet` hoàn toàn tách riêng trong thư mục `gui/`.

## Cài đặt & Chạy

```bash
# Nếu máy chưa có flet:
pip install flet Pillow numpy

# Chạy ứng dụng (dùng Python có cài sẵn flet, Pillow, numpy):
python gui/main.py
```

Trên máy hiện tại có nhiều bản Python, nếu `python` mặc định trỏ vào MSYS2 thì chạy bằng:

```powershell
& "C:\Users\LOQ\AppData\Local\Python\bin\python.exe" gui/main.py
```

## Các màn hình

1. **Thống kê:** KPI cards kiểu ViVu App, biểu đồ thanh ngang phân bố vấn đề, tóm tắt chẩn đoán nhãn YOLO.
2. **Quét dataset:** Chọn thư mục dataset (Classic / YOLO), chỉnh `pHash` / `dHash`, `near_mode` (`or` / `and`), `hash_algo`, `min_size`, `lang`, `--yolo`, `--charts`. Mặc định luôn là **Dry-run**; nút **Áp dụng Quarantine** có hộp thoại xác nhận.
3. **Nhóm trùng lặp:** Lọc (`exact` / `near` / `Chỉ xung đột`), tìm kiếm, phân trang, so sánh 2 bên (**Giữ lại** viền xanh lá, **Quarantine** viền cam).
4. **Xung đột nhãn:** Hiển thị các nhóm khác class (giữ nguyên, không tự xóa).
5. **Sức khỏe ảnh:** Bảng `DataTable` lọc theo `error` / `warning`.
6. **Biểu đồ:** Tự hiển thị toàn bộ PNG trong `<report_dir>/charts` khi đã chạy với `--charts`.
7. **Quarantine:** Đọc `manifest.json` và khôi phục toàn bộ file về vị trí gốc (Undo).
