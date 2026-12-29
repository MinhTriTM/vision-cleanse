import { useState } from "react";
import { AlertTriangle, ArrowLeftRight, ImageOff, Maximize2 } from "lucide-react";
import { imageUrl } from "../api";
import type { DuplicateGroup } from "../types";

interface Props {
  group: DuplicateGroup;
  removalReasons: Record<string, string>;
  onZoom: (src: string, title: string) => void;
}

function fileName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function ImageTile({
  path,
  role,
  reason,
  onZoom,
}: {
  path: string;
  role: "kept" | "removed";
  reason?: string;
  onZoom: (src: string, title: string) => void;
}) {
  const [broken, setBroken] = useState(false);
  const isKept = role === "kept";
  const src = imageUrl(path);
  const name = fileName(path);

  return (
    <div
      className={`group relative flex w-56 flex-col overflow-hidden rounded-xl border-2 bg-white shadow-sm transition hover:shadow-md dark:bg-slate-900 ${
        isKept
          ? "border-emerald-500/80 dark:border-emerald-500/70"
          : "border-amber-500/80 dark:border-amber-500/70"
      }`}
    >
      <div className="relative h-40 w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
        {broken ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-2 text-center text-slate-400">
            <ImageOff className="h-7 w-7" />
            <span className="text-[11px]">Không tải được ảnh</span>
          </div>
        ) : (
          <>
            <img
              src={src}
              alt={name}
              loading="lazy"
              onError={() => setBroken(true)}
              className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
            />
            <button
              type="button"
              onClick={() => onZoom(src, name)}
              title="Phóng to ảnh"
              className="absolute right-2 top-2 rounded-lg bg-black/55 p-1.5 text-white opacity-0 backdrop-blur-sm transition hover:bg-black/75 group-hover:opacity-100"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </>
        )}
        <span
          className={`absolute left-2 top-2 rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide text-white shadow-sm ${
            isKept ? "bg-emerald-600" : "bg-amber-600"
          }`}
        >
          {isKept ? "GIỮ LẠI" : "QUARANTINE"}
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-1 p-2.5">
        <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100" title={name}>
          {name}
        </p>
        {reason && (
          <p className="line-clamp-2 text-[11px] font-medium text-amber-700 dark:text-amber-400">
            Lý do: {reason}
          </p>
        )}
        <p className="mt-auto line-clamp-2 break-all text-[10px] text-slate-500 dark:text-slate-400" title={path}>
          {path}
        </p>
      </div>
    </div>
  );
}

export default function DuplicateGroupCard({ group, removalReasons, onZoom }: Props) {
  const isConflict = group.conflict;
  const isExact = group.method === "exact";

  return (
    <div
      className={`rounded-2xl border bg-white p-5 shadow-sm transition dark:bg-slate-900 ${
        isConflict
          ? "border-red-300 dark:border-red-500/40"
          : "border-slate-200/80 dark:border-slate-800"
      }`}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2">
          {isConflict ? (
            <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400" />
          ) : (
            <ArrowLeftRight className="h-5 w-5 text-orange-600 dark:text-orange-400" />
          )}
          <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">
            Nhóm #{group.group_id}
          </h3>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
              isExact
                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                : "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
            }`}
          >
            {group.method}
          </span>
          {isConflict && (
            <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-[11px] font-bold text-red-700 dark:bg-red-500/15 dark:text-red-300">
              XUNG ĐỘT NHÃN — GIỮ NGUYÊN
            </span>
          )}
        </div>
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
          {group.kept.length} giữ · {group.removed.length} loại
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
            Giữ lại ({group.kept.length})
          </p>
          <div className="flex flex-wrap gap-3">
            {group.kept.slice(0, 12).map((p) => (
              <ImageTile key={p} path={p} role="kept" onZoom={onZoom} />
            ))}
          </div>
          {group.kept.length > 12 && (
            <p className="mt-2 text-xs font-medium text-slate-500 dark:text-slate-400">
              +{group.kept.length - 12} ảnh khác trong nhóm (xem đầy đủ trong báo cáo tải về).
            </p>
          )}
        </div>

        {group.removed.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400">
              Chuyển quarantine ({group.removed.length})
            </p>
            <div className="flex flex-wrap gap-3">
              {group.removed.slice(0, 12).map((p) => (
                <ImageTile
                  key={p}
                  path={p}
                  role="removed"
                  reason={removalReasons[p]}
                  onZoom={onZoom}
                />
              ))}
            </div>
            {group.removed.length > 12 && (
              <p className="mt-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                +{group.removed.length - 12} ảnh khác chờ cách ly.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
