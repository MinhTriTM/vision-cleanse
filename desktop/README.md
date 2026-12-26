# VisionCleanse Desktop (GPUI + Python worker)

Ứng dụng desktop của VisionCleanse theo kiến trúc tách lớp:

- **Giao diện: GPUI (Rust)** — toàn bộ cửa sổ, sidebar, thẻ số liệu.
  Không có cách viết giao diện GPUI bằng Python, nên Rust sở hữu mọi pixel.
- **Backend/worker: Python** — app tự spawn
  `python3 -u -m vision_cleanse.worker` và nói chuyện bằng
  JSON-RPC 2.0 NDJSON trên stdin/stdout (`ping`, `version`, `scan`,
  kèm thông báo `progress`). Xem `src/vision_cleanse/worker.py`.

## Build & chạy

Yêu cầu: Rust stable (edition 2024) và Python ≥ 3.10 có package
`vision-cleanse` (hoặc chạy ngay trong repo — app tự tìm `src/` quanh
thư mục làm việc/file thực thi và đặt `PYTHONPATH`).

```bash
cd desktop
cargo build            # bản debug
cargo run              # build + mở cửa sổ 1280×800
cargo build --release  # bản phát hành: target/release/visioncleanse-desktop
```

Cài worker vào Python hệ thống (khi chạy ngoài repo):

```bash
pip install vision-cleanse   # hoặc: pip install -e ..  (từ desktop/)
```

## Biến môi trường

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `VISION_CLEANSE_PYTHON` | `python3` | Lệnh Python dùng để spawn worker (ví dụ đường dẫn tới venv: `/path/.venv/bin/python`). |
| `VISION_CLEANSE_DATASET` | `./dataset` | Thư mục dataset mà nút **Quét thử (dry-run)** sẽ quét. |

Ví dụ:

```bash
VISION_CLEANSE_DATASET=/data/my-dataset \
VISION_CLEANSE_PYTHON=/data/.venv/bin/python \
cargo run
```

Quét thử luôn là **dry-run** (`apply: false`): worker chỉ phân tích và
trả tóm tắt `images_found` / `to_quarantine` / `clean`, không di
chuyển file nào.

## Thư viện hệ thống

GPUI vẽ bằng GPU (Blade/Vulkan trên Linux/Windows, Metal trên macOS)
và cần thư viện cửa sổ/font của hệ điều hành khi build.

### Linux (Debian/Ubuntu)

```bash
sudo apt install build-essential pkg-config \
  libwayland-dev libx11-xcb-dev libxcb1-dev libxkbcommon-x11-dev \
  libfontconfig-dev libfreetype-dev libvulkan-dev \
  libasound2-dev libudev-dev
```

Fedora:

```bash
sudo dnf install gcc pkgconf-pkg-config wayland-devel libxcb-devel \
  libxkbcommon-x11-devel fontconfig-devel freetype-devel \
  vulkan-loader-devel alsa-lib-devel systemd-devel
```

Chạy cần driver GPU có Vulkan (hoặc llvmpipe) và phiên Wayland/X11.

### Windows

- Rust qua [rustup](https://rustup.rs) với toolchain MSVC
  (`x86_64-pc-windows-msvc`) + Visual Studio Build Tools (C++ workload).
- Python 3.10+ từ python.org; đặt `VISION_CLEANSE_PYTHON=python`
  nếu máy không có lệnh `python3`.
- Không cần thư viện phụ: GPUI dùng DirectX/Vulkan qua driver sẵn có.

### macOS

- Rust qua rustup + Xcode Command Line Tools (`xcode-select --install`).
- Python 3.10+ (`brew install python` hoặc python.org).
- GPUI dùng Metal; không cần thư viện phụ ngoài font hệ thống.

## Cấu trúc

```
desktop/
├── Cargo.toml      # gpui =0.3.0, gpui_platform =0.3.0 (font-kit, wayland, x11, runtime_shaders)
└── src/main.rs     # cửa sổ, sidebar 8 mục, spawn + đọc worker qua channel
```
