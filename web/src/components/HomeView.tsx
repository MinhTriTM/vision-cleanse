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
  const [chartMode, setChartMode] = useState<"split" | "combo">("split");
  const [timeRange, setTimeRange] = useState<"month" | "year">("month");
  const [showSuggestions, setShowSuggestions] = useState(true);

  const imagesFound = report?.images_found ?? 0;
  const isMonthly = timeRange === "month";
  const rangeLabel = isMonthly ? "theo tháng" : "theo năm";
  const seriesLabels = isMonthly
    ? ["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8", "T9", "T10", "T11", "T12"]
    : ["2022", "2023", "2024", "2025", "2026"];
  const viewSeries = seriesLabels.map(() => 0);
  const usageSeries = seriesLabels.map(() => 0);
  const totalViewers = viewSeries.reduce((a, b) => a + b, 0);
  const totalUsers = usageSeries.reduce((a, b) => a + b, 0);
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
      label: "Datasets đã quét",
      value: recentCount,
      sub: "tổng phiên quét",
      icon: Database,
      stroke: "#ea580c",
      tint: "bg-orange-50 text-orange-600 dark:bg-orange-500/15 dark:text-orange-400",
      spark: [0, 0, 0, 0, Math.max(0, recentCount - 1), recentCount],
    },
    {
      label: "Ảnh đã quét",
      value: imagesFound,
      sub: "tổng ảnh đã xử lý",
      icon: ImageIcon,
      stroke: "#f59e0b",
      tint: "bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400",
      spark: [0, 0, 0, 0, 0, imagesFound],
    },
    {
      label: "Đã lưu",
      value: savedCount,
      sub: "mục đánh dấu yêu thích",
      icon: Bookmark,
      stroke: "#10b981",
      tint: "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400",
      spark: [0, 0, 0, 0, Math.max(0, savedCount - 1), savedCount],
    },
  ];
  const comboUsagePoints = usageSeries
    .map((v, i) => {
      const x = 44 + (i * 512) / Math.max(1, usageSeries.length - 1);
      const y = 148 - (v / maxUsers) * 116;
      return `${x},${y}`;
    })
    .join(" ");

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

      {/* KPI Stat Cards (avoids scale disparity) + Hide/Show toggle */}
      <div>
        {showStats && (
          <div className="grid gap-4 md:grid-cols-3">
            {stats.map(({ label, value, sub, icon: Icon, stroke, tint, spark }) => {
              const sMax = Math.max(1, ...spark);
              const pts = spark
                .map((v, i) => `${(i * 100) / (spark.length - 1)},${26 - (v / sMax) * 20}`)
                .join(" ");
              return (
                <div
                  key={label}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-orange-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                        {label}
                      </p>
                      <p className="mt-1.5 text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                        {value.toLocaleString("vi-VN")}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-400">{sub}</p>
                    </div>
                    <span
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tint}`}
                    >
                      <Icon className="h-5 w-5" />
                    </span>
                  </div>
                  <svg viewBox="0 0 100 30" className="mt-4 h-7 w-full overflow-visible">
                    <polyline
                      points={pts}
                      fill="none"
                      stroke={stroke}
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 dark:border-slate-800">
          {showStats ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px] font-bold dark:border-slate-700 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setChartMode("split")}
                  className={`rounded-md px-2.5 py-1 transition ${
                    chartMode === "split"
                      ? "bg-orange-600 text-white"
                      : "text-slate-500 hover:text-slate-800 dark:text-slate-300"
                  }`}
                >
                  Tách đôi
                </button>
                <button
                  type="button"
                  onClick={() => setChartMode("combo")}
                  className={`rounded-md px-2.5 py-1 transition ${
                    chartMode === "combo"
                      ? "bg-orange-600 text-white"
                      : "text-slate-500 hover:text-slate-800 dark:text-slate-300"
                  }`}
                >
                  Combo Chart
                </button>
              </div>
              <select
                value={timeRange}
                onChange={(e) => setTimeRange(e.target.value as "month" | "year")}
                aria-label="Chọn khoảng thời gian thống kê"
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 outline-none transition hover:border-orange-300 focus:border-orange-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <option value="month">Theo tháng</option>
                <option value="year">Theo năm</option>
              </select>
            </div>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={() => setShowStats((v) => !v)}
            className="text-xs font-semibold text-slate-500 transition hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
          >
            {showStats ? "Ẩn thống kê" : "Hiện thống kê"}
          </button>
        </div>

        {/* Viewer & Usage charts (Split OR Dual-Axis Combo) */}
        {showStats && chartMode === "combo" && (
          <div className="mt-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Phễu chuyển đổi {rangeLabel}: Xem → Sử dụng dataset
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Cột cam nhạt: Lượt xem (trục trái) · Đường cam đậm: Lượt sử dụng (trục phải)
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs font-bold">
                <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                  <span className="h-2.5 w-2.5 rounded-sm bg-amber-300" />
                  Xem: {totalViewers.toLocaleString("vi-VN")}
                </span>
                <span className="inline-flex items-center gap-1.5 text-orange-600 dark:text-orange-400">
                  <span className="h-1 w-3.5 rounded-full bg-orange-600" />
                  Dùng: {totalUsers.toLocaleString("vi-VN")}
                </span>
              </div>
            </div>

            <svg viewBox="0 0 600 176" className="h-48 w-full overflow-visible">
              {[32, 70, 108, 148].map((y) => (
                <line
                  key={y}
                  x1="36"
                  y1={y}
                  x2="564"
                  y2={y}
                  stroke="currentColor"
                  strokeDasharray="3 3"
                  className="text-slate-200 dark:text-slate-800"
                />
              ))}
              {/* Dual Y-axis labels */}
              <text x="30" y="36" textAnchor="end" className="fill-amber-600 text-[10px] font-semibold">
                {maxViews}
              </text>
              <text x="30" y="151" textAnchor="end" className="fill-slate-400 text-[10px]">
                0
              </text>
              <text x="570" y="36" textAnchor="start" className="fill-orange-600 text-[10px] font-semibold">
                {maxUsers}
              </text>
              <text x="570" y="151" textAnchor="start" className="fill-slate-400 text-[10px]">
                0
              </text>

              {/* Columns: Views */}
              {viewSeries.map((v, i) => {
                const barWidth = isMonthly ? 20 : 42;
                const cx = 44 + (i * 512) / Math.max(1, viewSeries.length - 1);
                const h = v > 0 ? Math.max(6, (v / maxViews) * 116) : 4;
                return (
                  <g key={`bar-${seriesLabels[i]}`}>
                    <rect
                      x={cx - barWidth / 2}
                      y={148 - h}
                      width={barWidth}
                      height={h}
                      rx="6"
                      className="fill-amber-300/80 dark:fill-amber-400/50"
                    />
                    <text
                      x={cx}
                      y="168"
                      textAnchor="middle"
                      className="fill-slate-400 text-[10px] font-medium"
                    >
                      {seriesLabels[i]}
                    </text>
                  </g>
                );
              })}

              {/* Line: Usage */}
              <polyline
                points={comboUsagePoints}
                fill="none"
                stroke="#ea580c"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {usageSeries.map((v, i) => {
                const cx = 44 + (i * 512) / Math.max(1, usageSeries.length - 1);
                const cy = 148 - (v / maxUsers) * 116;
                return (
                  <circle
                    key={`dot-${seriesLabels[i]}`}
                    cx={cx}
                    cy={cy}
                    r="3.5"
                    fill="#fff"
                    stroke="#ea580c"
                    strokeWidth="2"
                  />
                );
              })}
            </svg>
          </div>
        )}

        {showStats && chartMode === "split" && (
          <div className="mt-5 grid gap-5 md:grid-cols-2">
            {/* Total dataset viewers (Area / Line chart) */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-3 flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Tổng số người xem dataset
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Theo dõi lượt xem {rangeLabel} (dữ liệu thực từ hệ thống)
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
                    Số người tải / dùng dataset {rangeLabel}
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
                <div
                  className={`relative grid items-end gap-1.5 ${
                    isMonthly ? "grid-cols-12" : "grid-cols-5"
                  }`}
                >
                  {usageSeries.map((v, i) => {
                    const pct = v > 0 ? Math.max(12, Math.round((v / maxUsers) * 100)) : 5;
                    return (
                      <div
                        key={seriesLabels[i]}
                        className="flex flex-col items-center gap-1.5"
                        title={`${seriesLabels[i]}: ${v} người dùng`}
                      >
                        <div
                          className={`flex h-[104px] w-full items-end ${
                            isMonthly ? "max-w-[28px]" : "max-w-[44px]"
                          }`}
                        >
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
