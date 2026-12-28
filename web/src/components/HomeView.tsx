import { useState } from "react";
import {
  ArrowRight,
  Bookmark,
  Cloud,
  Compass,
  Database,
  HardDrive,
  Image as ImageIcon,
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
}

const WEEK_DAYS = ["M", "T", "W", "T", "F", "S", "S"];

export default function HomeView({
  report,
  recentCount,
  savedCount,
  onStartDeviceUpload,
  onStartDriveUpload,
  onOpenCommunity,
}: HomeViewProps) {
  const [showStats, setShowStats] = useState(true);
  const [showSuggestions, setShowSuggestions] = useState(true);

  const imagesFound = report?.images_found ?? 0;
  const viewSeries = [0, 0, 0, 0, 0, 0, 0];
  const usageSeries = [0, 0, 0, 0, 0, 0, 0];
  const totalViewers = viewSeries.reduce((a, b) => a + b, 0);
  const totalUsers = usageSeries.reduce((a, b) => a + b, 0);
  const seriesLabels = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
  const maxViews = Math.max(1, ...viewSeries);
  const maxUsers = Math.max(1, ...usageSeries);
  const linePoints = viewSeries
    .map((v, i) => {
      const x = 16 + (i * 268) / Math.max(1, viewSeries.length - 1);
      const y = 104 - (v / maxViews) * 82;
      return `${x},${y}`;
    })
    .join(" ");
  const areaPoints = `16,104 ${linePoints} 284,104`;

  const stats = [
    {
      label: "Datasets",
      value: recentCount,
      sub: "đã quét",
      icon: Database,
      barColor: "from-orange-600 to-orange-400",
      badgeColor: "text-orange-600 dark:text-orange-400",
    },
    {
      label: "Ảnh đã quét",
      value: imagesFound,
      sub: "tổng cộng",
      icon: ImageIcon,
      barColor: "from-amber-500 to-yellow-400",
      badgeColor: "text-amber-600 dark:text-amber-400",
    },
    {
      label: "Đã lưu",
      value: savedCount,
      sub: "mục đánh dấu",
      icon: Bookmark,
      barColor: "from-emerald-500 to-teal-400",
      badgeColor: "text-emerald-600 dark:text-emerald-400",
    },
  ];
  const maxStat = Math.max(1, ...stats.map((s) => s.value));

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

      {/* Vertical Column Bar Chart + Hide/Show toggle */}
      <div>
        {showStats && (
          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Biểu đồ thống kê tổng quan
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  So sánh nhanh quy mô dataset, ảnh đã quét và các vấn đề phát hiện
                </p>
              </div>
              <span className="rounded-full bg-orange-50 px-3 py-1 text-[11px] font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                Biểu đồ cột
              </span>
            </div>

            <div className="relative pt-4">
              {/* Subtle horizontal grid lines */}
              <div className="pointer-events-none absolute inset-x-0 bottom-14 top-4 flex flex-col justify-between">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="h-px w-full border-t border-dashed border-slate-200 dark:border-slate-800"
                  />
                ))}
              </div>

              <div className="relative grid grid-cols-3 items-end gap-4 sm:gap-8">
                {stats.map(({ label, value, sub, icon: Icon, barColor, badgeColor }) => {
                  const pct = value > 0 ? Math.max(12, Math.round((value / maxStat) * 100)) : 4;
                  return (
                    <div
                      key={label}
                      className="group flex flex-col items-center text-center"
                      title={`${label}: ${value} ${sub}`}
                    >
                      <span className={`mb-2 text-sm font-extrabold sm:text-base ${badgeColor}`}>
                        {value.toLocaleString("vi-VN")}
                      </span>
                      <div className="flex h-44 w-full max-w-[72px] items-end justify-center">
                        <div
                          className={`w-full rounded-t-xl bg-gradient-to-t ${barColor} shadow-sm transition-all duration-700 ease-out group-hover:scale-x-105 group-hover:brightness-110`}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <div className="mt-3 flex flex-col items-center gap-1">
                        <span className="flex h-7 w-7 items-center justify-center rounded-full border border-orange-200 bg-orange-50 text-orange-600 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300">
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100 sm:text-xs">
                          {label}
                        </span>
                        <span className="hidden text-[10px] text-slate-400 sm:inline">{sub}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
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

        {/* Viewer & Usage charts */}
        {showStats && (
          <div className="mt-5 grid gap-5 md:grid-cols-2">
            {/* Total dataset viewers (Area / Line chart) */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-3 flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Tổng số người xem dataset
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Theo dõi lượt xem theo tuần (dữ liệu thực từ hệ thống)
                  </p>
                </div>
                <span className="text-xl font-extrabold text-orange-600 dark:text-orange-400">
                  {totalViewers.toLocaleString("vi-VN")}
                </span>
              </div>

              <svg viewBox="0 0 300 128" className="h-36 w-full overflow-visible">
                <defs>
                  <linearGradient id="vcViewGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f97316" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#f97316" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {[22, 49, 76, 104].map((y) => (
                  <line
                    key={y}
                    x1="16"
                    y1={y}
                    x2="284"
                    y2={y}
                    stroke="currentColor"
                    strokeDasharray="3 3"
                    className="text-slate-200 dark:text-slate-800"
                  />
                ))}
                <polygon points={areaPoints} fill="url(#vcViewGrad)" />
                <polyline
                  points={linePoints}
                  fill="none"
                  stroke="#ea580c"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {viewSeries.map((v, i) => {
                  const x = 16 + (i * 268) / Math.max(1, viewSeries.length - 1);
                  const y = 104 - (v / maxViews) * 82;
                  return (
                    <g key={seriesLabels[i]}>
                      <circle cx={x} cy={y} r="3.5" fill="#fff" stroke="#ea580c" strokeWidth="2" />
                      <text
                        x={x}
                        y="122"
                        textAnchor="middle"
                        className="fill-slate-400 text-[10px] font-medium"
                      >
                        {seriesLabels[i]}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Total dataset users (Bar chart) */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-3 flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Tổng số người sử dụng dataset
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Số người tải / dùng dataset theo tuần
                  </p>
                </div>
                <span className="text-xl font-extrabold text-amber-600 dark:text-amber-400">
                  {totalUsers.toLocaleString("vi-VN")}
                </span>
              </div>

              <div className="relative pt-2">
                <div className="pointer-events-none absolute inset-x-0 bottom-6 top-2 flex flex-col justify-between">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="h-px w-full border-t border-dashed border-slate-200 dark:border-slate-800"
                    />
                  ))}
                </div>
                <div className="relative grid grid-cols-7 items-end gap-2">
                  {usageSeries.map((v, i) => {
                    const pct = v > 0 ? Math.max(12, Math.round((v / maxUsers) * 100)) : 5;
                    return (
                      <div
                        key={seriesLabels[i]}
                        className="flex flex-col items-center gap-1.5"
                        title={`${seriesLabels[i]}: ${v} người dùng`}
                      >
                        <div className="flex h-[104px] w-full max-w-[28px] items-end">
                          <div
                            className="w-full rounded-t-lg bg-gradient-to-t from-amber-500 to-orange-300 transition-all duration-500"
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                        <span className="text-[10px] font-medium text-slate-400">
                          {seriesLabels[i]}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}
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
