# VisionCleanse Web UI (React + TypeScript + Tailwind + FastAPI)

Giao diện web hiện đại theo bố cục **ViVu App** (header trắng + pill cam, sidebar trái, card bo góc + shadow nhẹ), hỗ trợ **Dark Mode**, **phóng to ảnh (lightbox)**, **so sánh 2 ảnh cạnh nhau**, **lọc sức khỏe dataset**, **xem biểu đồ PNG**, và **Undo Quarantine từ `manifest.json`**.

## Chạy nhanh (2 cửa sổ CMD / PowerShell)

### 1. Chạy Backend (FastAPI)

```cmd
C:\Users\LOQ\AppData\Local\Python\bin\python.exe web/backend/server.py
```

Backend lắng nghe tại `http://127.0.0.1:8000` (docs: `http://127.0.0.1:8000/docs`).

### 2. Chạy Frontend (React + Vite + TypeScript)

```cmd
cd web
npm install
npm run dev
```

Mở trình duyệt tại: **`http://localhost:5173`**.
