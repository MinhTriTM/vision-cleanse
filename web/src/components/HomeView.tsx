import { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bookmark,
  Cloud,
  Compass,
  Database,
  GitCompareArrows,
  HardDrive,
  Image as ImageIcon,
  TrendingUp,
  X,
} from "lucide-react";
import type { CleanReport } from "../types";

interface HomeViewProps {
  report: CleanReport | null;
  recentCount: number;
  savedCount: number;
  onStartDeviceUpload: () => void;
  onStartDriveUpload: () => void;
  onOpenCommunity: () => void;
  onOpenDataset: () => void;
}

const WEEK_DAYS = ["M", "T", "W", "T", "F", "S", "S"];

export default function HomeView({
  report,
  recentCount,
  savedCount,
  onStartDeviceUpload,
  onStartDriveUpload,
  onOpenCommunity,
  onOpenDataset,
}: HomeViewProps) {
  const [showStats, setShowStats] = useState(true);
  const [showSuggestions, setShowSuggestions] = useState(true);

  const imagesFound = report?.images_found ?? 0;
  const dupGroups = report?.duplicate_groups ?? 0;
  const conflicts = report?.label_conflicts ?? 0;
  const toQuarantine = report?.to_quarantine ?? 0;

  // Clean ratio shown inside the Kaggle-style circular ring
  const cleanPct =
    imagesFound > 0
      ? Math.max(0, Math.min(100, Math.round(((imagesFound - toQuarantine) / imagesFound) * 100)))
      : 0;

  const ringRadius = 40;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - cleanPct / 100);

  const stats = [
    {
      label: "Datasets",
      value: recentCount,
      delta: recentCount > 0 ? recentCount : null,
      sub: "đã quét",
      icon: Database,
    },
    {
      label: "Ảnh đã quét",
      value: imagesFound,
      delta: imagesFound > 0 ? imagesFound : null,
      sub: "tổng cộng",
      icon: ImageIcon,
    },
    {
      label: "Nhóm trùng",
      value: dupGroups,
      delta: null,
      sub: "phát hiện",
      icon: GitCompareArrows,
    },
    {
      label: "Xung đột nhãn",
      value: conflicts,
      delta: null,
      sub: "cần rà soát",
      icon: AlertTriangle,
    },
    {
      label: "Đã lưu",
      value: savedCount,
      delta: null,
      sub: "mục đánh dấu",
      icon: Bookmark,
    },
  ];

  const cards = [
    {
      title: "Upload dataset từ thiết bị",
      desc: "Quét nhanh thư mục Classic hoặc YOLO trực tiếp trên máy tính",
      icon: HardDrive,
      onClick: onStartDeviceUpload,
      gradient:
        "from-orange-500 via-orange-400 to-amber-200 dark:from-orange-500/90 dark:via-orange-400/80 dark:to-amber-300/70",
    },
    {
      title: "Import từ Google Drive",
      desc: "Kết nối thư mục Drive hoặc copy lệnh chạy tự động trên Colab",
      icon: Cloud,
      onClick: onStartDriveUpload,
      gradient:
        "from-orange-400 via-amber-300 to-orange-100 dark:from-orange-400/90 dark:via-amber-300/80 dark:to-orange-200/70",
    },
    {
      title: "Khám phá preset Cộng đồng",
      desc: "Tham khảo ngưỡng pHash/dHash chuẩn cho nhiều bài toán thị giác",
      icon: Compass,
      onClick: onOpenCommunity,
      gradient:
        "from-amber-400 via-orange-300 to-amber-100 dark:from-amber-400/90 dark:via-orange-300/80 dark:to-amber-200/70",
    },
  ];

  return (
    <div className="space-y-8">
      {/* Hero row: greeting + 3 Kaggle-style metric widgets */}
      <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
        <div>
          <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-orange-200/80 bg-orange-50 px-3 py-1 text-xs font-bold text-orange-700 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300">
            <img src="/logo.png" alt="VisionCleanse" className="h-4 w-4 rounded-sm object-contain" />
            <span>VisionCleanse Workspace</span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-4xl">
            Chào mừng trở lại!
          </h1>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            Tiếp tục công việc làm sạch dataset hoặc bắt đầu một phiên quét mới.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-8 sm:gap-10">
          {/* Login streak / Sessions */}
          <div className="flex flex-col items-center text-center">
            <span className="mb-3 text-xs font-bold text-slate-700 dark:text-slate-300">
              Phiên hoạt động
            </span>
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {recentCount}
            </span>
            <span className="mt-1 text-[11px] leading-tight text-slate-500 dark:text-slate-400">
              {recentCount > 0 ? "lần quét gần nhất" : "Bắt đầu hôm nay"}
            </span>
          </div>

          {/* Circular Tier / Clean progress ring */}
          <button
            type="button"
            onClick={onOpenDataset}
            className="group flex flex-col items-center text-center"
            title="Xem chi tiết Dataset"
          >
            <span className="mb-2 text-xs font-bold text-slate-700 dark:text-slate-300">
              Độ sạch dataset
            </span>
            <div className="relative flex h-24 w-24 items-center justify-center">
              <svg className="h-24 w-24 -rotate-90" viewBox="0 0 96 96">
                <circle
                  cx="48"
                  cy="48"
                  r={ringRadius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="6"
                  className="text-slate-200 dark:text-slate-700"
                />
                <circle
                  cx="48"
                  cy="48"
                  r={ringRadius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  className="text-orange-500 transition-all duration-700"
                />
              </svg>
              <div className="absolute flex flex-col items-center">
                <span className="text-lg font-extrabold text-slate-900 dark:text-white">
                  {cleanPct}%
                </span>
                <span className="text-[10px] text-slate-500 underline decoration-slate-400 underline-offset-2 group-hover:text-orange-600 dark:text-slate-400">
                  {report ? "ảnh giữ lại" : "chưa quét"}
                </span>
              </div>
            </div>
          </button>

          {/* Mini dot activity grid */}
          <div className="flex flex-col items-center text-center">
            <span className="mb-3 text-xs font-bold text-slate-700 dark:text-slate-300">
              Hoạt động gần đây
            </span>
            <div className="grid grid-cols-7 gap-x-2 gap-y-1.5">
              {WEEK_DAYS.map((d, i) => (
                <span
                  key={`${d}-${i}`}
                  className="text-[10px] font-medium text-slate-400 dark:text-slate-500"
                >
                  {d}
                </span>
              ))}
              {Array.from({ length: 28 }).map((_, idx) => {
                const isActive =
                  idx === 21 || (recentCount > 0 && idx >= 28 - Math.min(recentCount, 6));
                return (
                  <span
                    key={idx}
                    className={`h-1.5 w-1.5 rounded-full ${
                      isActive
                        ? "bg-orange-500"
                        : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  />
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Horizontal Stats Strip + Hide/Show toggle */}
      <div>
        {showStats && (
          <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-5">
            {stats.map(({ label, value, delta, sub, icon: Icon }) => (
              <div key={label} className="space-y-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-orange-200 bg-orange-50 text-orange-600 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                    {label}
                  </span>
                </div>
                <div className="border-l-2 border-orange-200 pl-3.5 dark:border-orange-500/30">
                  <div className="flex items-baseline gap-2">
                    <span className="text-xl font-bold text-slate-900 dark:text-white">
                      {value}
                    </span>
                    {delta !== null && (
                      <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                        <TrendingUp className="h-3 w-3" /> {delta}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{sub}</p>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-4 flex justify-end border-b border-slate-200 pb-2 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setShowStats((v) => !v)}
            className="text-xs font-semibold text-slate-500 transition hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
          >
            {showStats ? "Ẩn thống kê" : "Hiện thống kê"}
          </button>
        </div>
      </div>

      {/* Dismissible 3-card quick-start row */}
      {showSuggestions && (
        <div className="space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                Bắt đầu nhanh: Chọn công việc hôm nay
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Chọn nguồn dữ liệu hoặc khám phá bộ cấu hình gợi ý để bắt đầu làm sạch.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowSuggestions(false)}
              title="Ẩn gợi ý"
              aria-label="Ẩn gợi ý"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="grid gap-5 md:grid-cols-3">
            {cards.map(({ title, desc, icon: Icon, onClick, gradient }) => (
              <button
                key={title}
                type="button"
                onClick={onClick}
                className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-left shadow-sm transition hover:-translate-y-0.5 hover:border-orange-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-600"
              >
                <div
                  className={`relative h-28 w-full bg-gradient-to-br ${gradient} p-5`}
                >
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-orange-600 shadow-md transition group-hover:scale-105">
                    <Icon className="h-5 w-5" />
                  </div>
                </div>

                <div className="flex flex-1 flex-col p-5">
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                    {title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    {desc}
                  </p>
                  <div className="mt-6 flex items-center justify-between text-sm font-bold text-orange-600 dark:text-orange-400">
                    <span>Bắt đầu</span>
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
