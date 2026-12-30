import { useState } from "react";
import {
  Bookmark,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Globe,
  HardDrive,
  Lock,
  Scale,
  Share2,
  Star,
} from "lucide-react";
import type { DatasetCardData } from "../types";

interface DatasetCardProps {
  dataset: DatasetCardData;
  saved: boolean;
  onToggleSave: (dataset: DatasetCardData) => void;
  onViewDetail: (dataset: DatasetCardData) => void;
  onToggleStar?: (dataset: DatasetCardData) => void;
  onDownload?: (dataset: DatasetCardData) => void;
  onToggleVisibility?: (dataset: DatasetCardData) => void;
  onShare?: (dataset: DatasetCardData) => void;
}

export default function DatasetCard({
  dataset,
  saved,
  onToggleSave,
  onViewDetail,
  onToggleStar,
  onDownload,
  onToggleVisibility,
  onShare,
}: DatasetCardProps) {
  const [copied, setCopied] = useState(false);

  const qualityScore = dataset.qualityScore ?? null;
  const qualityColor =
    qualityScore === null
      ? "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
      : qualityScore >= 90
        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
        : qualityScore >= 75
          ? "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
          : "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300";

  const handleCopyPath = async () => {
    const value = dataset.path || dataset.reportPath || dataset.title;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm transition hover:-translate-y-0.5 hover:border-orange-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-orange-500/50">
      {/* Thumbnail / Preview */}
      <div
        className={`relative h-36 w-full overflow-hidden bg-gradient-to-br ${
          dataset.thumbnailGradient ?? "from-orange-500 via-orange-400 to-amber-200"
        }`}
      >
        {dataset.thumbnailUrl ? (
          <img
            src={dataset.thumbnailUrl}
            alt={dataset.title}
            loading="lazy"
            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center p-4">
            <div className="grid grid-cols-3 gap-1.5 opacity-80">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="h-9 w-12 rounded-lg border border-white/50 bg-white/25 backdrop-blur-xs"
                />
              ))}
            </div>
          </div>
        )}

        {/* Top-left format + version + visibility badges */}
        <div className="absolute left-3 top-3 flex items-center gap-1.5">
          <span className="rounded-full bg-slate-950/75 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white backdrop-blur-xs">
            {dataset.format}
          </span>
          <span className="rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-bold text-slate-800 shadow-xs">
            {dataset.version}
          </span>
          {dataset.visibility && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold shadow-xs backdrop-blur-xs ${
                dataset.visibility === "public"
                  ? "bg-emerald-600/90 text-white"
                  : "bg-slate-800/85 text-slate-100"
              }`}
            >
              {dataset.visibility === "public" ? (
                <Globe className="h-2.5 w-2.5" />
              ) : (
                <Lock className="h-2.5 w-2.5" />
              )}
              {dataset.visibility === "public" ? "Public" : "Private"}
            </span>
          )}
          {(dataset.accessLevel === "viewer" || dataset.accessLevel === "editor") && (
            <span className="rounded-full bg-orange-600/90 px-2 py-0.5 text-[10px] font-bold text-white shadow-xs">
              Được chia sẻ
            </span>
          )}
        </div>

        {/* Top-right bookmark button */}
        <button
          type="button"
          onClick={() => onToggleSave(dataset)}
          title={saved ? "Bỏ lưu dataset" : "Lưu dataset"}
          aria-label={saved ? "Bỏ lưu dataset" : "Lưu dataset"}
          className={`absolute right-3 top-3 rounded-full p-1.5 shadow-sm backdrop-blur-xs transition ${
            saved
              ? "bg-orange-600 text-white"
              : "bg-white/90 text-slate-700 hover:bg-white hover:text-orange-600"
          }`}
        >
          <Bookmark className="h-4 w-4" fill={saved ? "currentColor" : "none"} />
        </button>
      </div>

      {/* Body */}
      <div className="flex flex-1 flex-col p-4">
        {/* Core info: title + 2-line description */}
        <h3
          className="line-clamp-1 text-base font-bold text-slate-900 group-hover:text-orange-600 dark:text-white dark:group-hover:text-orange-400"
          title={dataset.title}
        >
          {dataset.title}
        </h3>
        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          {dataset.description}
        </p>

        {/* Task tags */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {dataset.tags.slice(0, 3).map((tag) => (
            <span
              key={tag}
              className="rounded-md bg-orange-50 px-2 py-0.5 text-[10px] font-semibold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300"
            >
              {tag}
            </span>
          ))}
        </div>

        {/* Scale & metadata row */}
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
          <span className="inline-flex items-center gap-1">
            <HardDrive className="h-3.5 w-3.5 text-slate-400" />
            {dataset.samplesCount} · {dataset.sizeLabel}
          </span>
          <span className="inline-flex items-center gap-1">
            <Scale className="h-3.5 w-3.5 text-slate-400" />
            {dataset.license}
          </span>
        </div>

        {/* Author + Updated */}
        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="truncate font-medium">{dataset.author}</span>
          <span className="shrink-0">{dataset.updatedAt}</span>
        </div>

        {/* Trust signals: label status, missing rate, quality score */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
              dataset.labeled
                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            <CheckCircle2 className="h-3 w-3" />
            {dataset.labeled ? "Đã gán nhãn" : "Chưa gán nhãn"}
          </span>
          {dataset.missingRate && (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              Thiếu: {dataset.missingRate}
            </span>
          )}
          {qualityScore !== null && (
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${qualityColor}`}>
              Độ sạch {qualityScore}%
            </span>
          )}
        </div>

        {/* Community signals */}
        <div className="mt-2.5 flex items-center gap-3 text-[11px] font-medium text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1" title="Lượt tải">
            <Download className="h-3.5 w-3.5" />
            {dataset.downloads.toLocaleString("vi-VN")}
          </span>
          {onToggleStar ? (
            <button
              type="button"
              onClick={() => onToggleStar(dataset)}
              title={dataset.starred ? "Bỏ sao" : "Tặng sao"}
              aria-label={dataset.starred ? "Bỏ sao dataset" : "Tặng sao dataset"}
              className={`inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 transition ${
                dataset.starred
                  ? "bg-amber-50 font-bold text-amber-600 dark:bg-amber-500/15 dark:text-amber-400"
                  : "hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-slate-800"
              }`}
            >
              <Star
                className={`h-3.5 w-3.5 ${dataset.starred ? "text-amber-500" : "text-amber-400"}`}
                fill={dataset.starred ? "currentColor" : "none"}
              />
              {dataset.stars.toLocaleString("vi-VN")}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1" title="Lượt thích / sao">
              <Star className="h-3.5 w-3.5 text-amber-500" />
              {dataset.stars.toLocaleString("vi-VN")}
            </span>
          )}
          <span className="inline-flex items-center gap-1" title="Notebook / model đang dùng">
            <FileCode2 className="h-3.5 w-3.5" />
            {dataset.notebooks}
          </span>
        </div>

        {/* CTAs */}
        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={() => onViewDetail(dataset)}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-orange-700"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Xem chi tiết
          </button>
          <button
            type="button"
            onClick={() => void handleCopyPath()}
            title="Copy đường dẫn dataset"
            className="rounded-xl border border-slate-200 p-2 text-slate-600 transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>
          {onShare && (
            <button
              type="button"
              onClick={() => onShare(dataset)}
              title="Chia sẻ cho tài khoản khác"
              aria-label="Chia sẻ cho tài khoản khác"
              className="rounded-xl border border-slate-200 p-2 text-slate-600 transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Share2 className="h-3.5 w-3.5" />
            </button>
          )}
          {onToggleVisibility && (
            <button
              type="button"
              onClick={() => onToggleVisibility(dataset)}
              title={
                dataset.visibility === "public"
                  ? "Chuyển sang Private (riêng tư)"
                  : "Chuyển sang Public (công khai)"
              }
              aria-label={
                dataset.visibility === "public"
                  ? "Chuyển sang Private"
                  : "Chuyển sang Public"
              }
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-2 text-[11px] font-bold transition ${
                dataset.visibility === "public"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              }`}
            >
              {dataset.visibility === "public" ? (
                <>
                  <Globe className="h-3.5 w-3.5" /> Public
                </>
              ) : (
                <>
                  <Lock className="h-3.5 w-3.5" /> Private
                </>
              )}
            </button>
          )}
          {onDownload && (
            <button
              type="button"
              onClick={() => onDownload(dataset)}
              title="Tải nhanh"
              className="rounded-xl border border-slate-200 p-2 text-slate-600 transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
