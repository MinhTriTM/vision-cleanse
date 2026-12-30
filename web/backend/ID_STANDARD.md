# Chuẩn Cấp ID Có Ý Nghĩa — VisionCleanse

Tài liệu quy định cấu trúc mã định danh (`ID`) thống nhất cho toàn bộ thực thể trong hệ thống **VisionCleanse** (User, Dataset, Bài đăng, Bình luận, Phiên quét, Quarantine, Ghim, Audit log).

## 1. Cấu trúc tổng quát

```text
<PREFIX>-<TAG>-<YYYYMMDD>-<RAND6>
```

| Thành phần | Độ dài | Ý nghĩa | Ví dụ |
| --- | --- | --- | --- |
| `PREFIX` | 2–3 ký tự in hoa | Loại thực thể (nhìn vào biết ngay là bảng nào) | `USR`, `DS`, `PST`, `SCN` |
| `TAG` | 2 ký tự in hoa | Phân loại phụ / vai trò / định dạng / chế độ | `AD`, `YL`, `DR` |
| `YYYYMMDD` | 8 chữ số | Ngày tạo theo UTC (sắp xếp theo thời gian tự nhiên) | `20261229` |
| `RAND6` | 6 ký tự | Chuỗi ngẫu nhiên mật mã (`secrets`), bỏ ký tự dễ nhầm (`0`, `O`, `1`, `I`, `L`) | `A7F3K2` |

**Ví dụ hoàn chỉnh:** `DS-YL-20261229-K2P9D4` → Dataset (`DS`) định dạng YOLO (`YL`), tạo ngày `29/12/2026`, mã duy nhất `K2P9D4`.

## 2. Bảng mã `PREFIX` và `TAG`

| Thực thể | `PREFIX` | Các `TAG` chuẩn | Ví dụ |
| --- | --- | --- | --- |
| Người dùng | `USR` | `US` (User), `MD` (Moderator), `AD` (Admin) | `USR-AD-20261229-A7F3K2` |
| Dataset | `DS` | `YL` (YOLO), `CC` (COCO), `CL` (Classification/Classic), `CS` (CSV/Tabular) | `DS-YL-20261229-K2P9D4` |
| Bài đăng | `PST` | `DS` (Discussion), `SC` (Showcase), `PR` (Preset), `QS` (Question), `GD` (Guide) | `PST-GD-20261229-5N2W8Q` |
| Bình luận | `CMT` | `GN` (General), `RP` (Reply) | `CMT-GN-20261229-2D7L9R` |
| Phiên quét | `SCN` | `DR` (Dry-run), `AP` (Apply) | `SCN-DR-20261229-6T1X4M` |
| Quarantine | `QRN` | `EX` (Exact dup), `NR` (Near dup) | `QRN-NR-20261229-1W6N5C` |
| Mục ghim Profile | `PIN` | `DS` (Dataset), `PR` (Project) | `PIN-DS-20261229-7K2M9F` |
| Liên kết xã hội | `SOC` | `GH` (GitHub), `OR` (ORCID), `LI` (LinkedIn), `FB` (Facebook), `WB` (Website) | `SOC-GH-20261229-4M8R2T` |
| Nhật ký kiểm toán | `AUD` | `AU` (Auth), `RB` (RBAC), `QR` (Quarantine), `SY` (System) | `AUD-SE-20261229-3Q9V5X` |

## 3. Quy tắc an toàn & kỹ thuật

1. **Không dùng số nguyên tăng dần (`1, 2, 3...`)** cho ID công khai trên API/URL để tránh lộ số lượng bản ghi và hạn chế dò ID (BOLA/IDOR).
2. **Dùng CSPRNG (`secrets.choice`)** thay cho `random` để chống đoán mã.
3. **Không chứa thông tin nhạy cảm** (email, số điện thoại, username) bên trong ID.
4. **URL-safe & không gây nhầm lẫn khi đọc/copy:** chỉ dùng `[A-Z2-9]` và dấu `-`.
5. **Tương thích ngược:** các helper `generate_id()`, `parse_id()`, `is_valid_id()` nằm tại [domain/id_generator.py](./domain/id_generator.py).
