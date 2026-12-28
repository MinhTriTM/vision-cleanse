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
  const dupGroups = report?.duplicate_groups ?? 0;
  const groupsExact = report?.groups_exact ?? 0;
  const groupsNear = report?.groups_near ?? 0;
  const conflicts = report?.label_conflicts ?? 0;
  const toQuarantine = report?.to_quarantine ?? 0;
  const keptImages = Math.max(0, imagesFound - toQuarantine);
  const nonConflictGroups = Math.max(0, dupGroups - conflicts);
  const conflictPct = dupGroups > 0 ? Math.round((conflicts / dupGroups) * 100) : 0;
  const keptPct = imagesFound > 0 ? Math.round((keptImages / imagesFound) * 100) : 0;
  const quarantinePct = imagesFound > 0 ? 100 - keptPct : 0;

  const healthErrors = report?.health?.counts?.errors ?? 0;
  const healthWarnings = report?.health?.counts?.warnings ?? 0;
  const healthTotal = healthErrors + healthWarnings;
  const errPct = healthTotal > 0 ? Math.round((healthErrors / healthTotal) * 100) : 0;
  const warnPct = healthTotal > 0 ? 100 - errPct : 0;

  const pctStroke = (value: number, total: number, circumference: number) =>
    total > 0 ? circumference * (value / total) : 0;
  const donutR = 34;
  const donutC = 2 * Math.PI * donutR;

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
      label: "Nhóm trùng",
      value: dupGroups,
      sub: "phát hiện",
      icon: GitCompareArrows,
      barColor: "from-orange-500 to-amber-300",
      badgeColor: "text-orange-500 dark:text-orange-300",
    },
    {
      label: "Xung đột nhãn",
      value: conflicts,
      sub: "cần rà soát",
      icon: AlertTriangle,
      barColor: "from-rose-500 to-orange-400",
      badgeColor: "text-rose-600 dark:text-rose-400",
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

              <div className="relative grid grid-cols-5 items-end gap-3 sm:gap-6">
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

        {/* Part-of-whole breakdown charts (Donut + Stacked bar) */}
        {showStats && (
          <div className="mt-5 grid gap-5 lg:grid-cols-3">
            {/* Donut 1: Xung đột nhãn trong tổng nhóm trùng */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Xung đột nhãn / Tổng nhóm trùng
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Cho biết bao nhiêu phần nhóm trùng bị lệch nhãn
              </p>
              <div className="mt-4 flex items-center gap-4">
                <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
                  <svg className="h-24 w-24 -rotate-90" viewBox="0 0 88 88">
                    <circle cx="44" cy="44" r={donutR} fill="none" strokeWidth="10" className="stroke-slate-100 dark:stroke-slate-800" />
                    {dupGroups > 0 && (
                      <>
                        <circle
                          cx="44"
                          cy="44"
                          r={donutR}
                          fill="none"
                          strokeWidth="10"
                          className="stroke-orange-300"
                          strokeDasharray={`${pctStroke(nonConflictGroups, dupGroups, donutC)} ${donutC}`}
                        />
                        <circle
                          cx="44"
                          cy="44"
                          r={donutR}
                          fill="none"
                          strokeWidth="10"
                          className="stroke-rose-500"
                          strokeDasharray={`${pctStroke(conflicts, dupGroups, donutC)} ${donutC}`}
                          strokeDashoffset={-pctStroke(nonConflictGroups, dupGroups, donutC)}
                        />
                      </>
                    )}
                  </svg>
                  <div className="absolute text-center">
                    <div className="text-base font-extrabold text-slate-900 dark:text-white">
                      {conflictPct}%
                    </div>
                    <div className="text-[9px] text-slate-400">xung đột</div>
                  </div>
                </div>
                <ul className="min-w-0 flex-1 space-y-1.5 text-xs">
                  <li className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                      <span className="h-2.5 w-2.5 rounded-full bg-rose-500" /> Xung đột
                    </span>
                    <b className="text-slate-900 dark:text-white">{conflicts}</b>
                  </li>
                  <li className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                      <span className="h-2.5 w-2.5 rounded-full bg-orange-300" /> Trùng exact/near
                    </span>
                    <b className="text-slate-900 dark:text-white">{nonConflictGroups}</b>
                  </li>
                  <li className="flex items-center justify-between gap-2 border-t border-slate-100 pt-1 text-[11px] text-slate-500 dark:border-slate-800">
                    <span>Trong đó exact / near</span>
                    <span>
                      {groupsExact} / {groupsNear}
                    </span>
                  </li>
                </ul>
              </div>
            </div>

            {/* Donut 2: Ảnh giữ lại vs Quarantine trong tổng ảnh */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Cơ cấu ảnh trong tổng đã quét
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Tỷ lệ ảnh giữ lại so với ảnh chuyển quarantine
              </p>
              <div className="mt-4 flex items-center gap-4">
                <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
                  <svg className="h-24 w-24 -rotate-90" viewBox="0 0 88 88">
                    <circle cx="44" cy="44" r={donutR} fill="none" strokeWidth="10" className="stroke-slate-100 dark:stroke-slate-800" />
                    {imagesFound > 0 && (
                      <>
                        <circle
                          cx="44"
                          cy="44"
                          r={donutR}
                          fill="none"
                          strokeWidth="10"
                          className="stroke-emerald-500"
                          strokeDasharray={`${pctStroke(keptImages, imagesFound, donutC)} ${donutC}`}
                        />
                        <circle
                          cx="44"
                          cy="44"
                          r={donutR}
                          fill="none"
                          strokeWidth="10"
                          className="stroke-amber-500"
                          strokeDasharray={`${pctStroke(toQuarantine, imagesFound, donutC)} ${donutC}`}
                          strokeDashoffset={-pctStroke(keptImages, imagesFound, donutC)}
                        />
                      </>
                    )}
                  </svg>
                  <div className="absolute text-center">
                    <div className="text-base font-extrabold text-slate-900 dark:text-white">
                      {keptPct}%
                    </div>
                    <div className="text-[9px] text-slate-400">giữ lại</div>
                  </div>
                </div>
                <ul className="min-w-0 flex-1 space-y-1.5 text-xs">
                  <li className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Giữ lại
                    </span>
                    <b className="text-slate-900 dark:text-white">
                      {keptImages} ({keptPct}%)
                    </b>
                  </li>
                  <li className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                      <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Quarantine
                    </span>
                    <b className="text-slate-900 dark:text-white">
                      {toQuarantine} ({quarantinePct}%)
                    </b>
                  </li>
                  <li className="flex items-center justify-between gap-2 border-t border-slate-100 pt-1 text-[11px] text-slate-500 dark:border-slate-800">
                    <span>Tổng ảnh quét</span>
                    <b>{imagesFound}</b>
                  </li>
                </ul>
              </div>
            </div>

            {/* Stacked Bar: Lỗi vs Cảnh báo trong tổng health */}
            <div className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Phân bổ sức khỏe dataset
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Tỷ lệ Lỗi nghiêm trọng / Cảnh báo trong tổng vấn đề
                </p>
              </div>
              <div className="my-4 space-y-2">
                <div className="flex h-4 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  {healthTotal > 0 && (
                    <>
                      <div
                        className="h-full bg-red-500 transition-all duration-500"
                        style={{ width: `${errPct}%` }}
                        title={`Lỗi: ${healthErrors} (${errPct}%)`}
                      />
                      <div
                        className="h-full bg-amber-400 transition-all duration-500"
                        style={{ width: `${warnPct}%` }}
                        title={`Cảnh báo: ${healthWarnings} (${warnPct}%)`}
                      />
                    </>
                  )}
                </div>
                <div className="flex justify-between text-xs font-semibold">
                  <span className="text-red-600 dark:text-red-400">
                    Lỗi: {healthErrors} ({errPct}%)
                  </span>
                  <span className="text-amber-600 dark:text-amber-400">
                    Cảnh báo: {healthWarnings} ({warnPct}%)
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Tổng cộng: <b>{healthTotal}</b> phát hiện sức khỏe
              </p>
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
