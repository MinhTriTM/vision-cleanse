import { useState } from "react";
import { AlertTriangle, ArrowLeftRight, ImageOff, Maximize2 } from "lucide-react";
import { imageUrl, thumbUrl } from "../api";
import type { DuplicateGroup } from "../types";

interface Props {
  group: DuplicateGroup;
  removalReasons: Record<string, string>;
  onZoom: (src: string, title: string) => void;
  editable?: boolean;
  keeperOverride?: string;
  skippedPaths?: Set<string>;
  onSelectKeeper?: (groupId: number, path: string) => void;
  onToggleSkip?: (path: string) => void;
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
  isSkipped = false,
  actions,
}: {
  path: string;
  role: "kept" | "removed";
  reason?: string;
  onZoom: (src: string, title: string) => void;
  isSkipped?: boolean;
  actions?: React.ReactNode;
}) {
  const [broken, setBroken] = useState(false);
  const isKept = role === "kept" || isSkipped;
  const previewSrc = thumbUrl(path, 320);
  const fullSrc = imageUrl(path);
  const name = fileName(path);

  return (
    <div
      className={`group relative flex w-56 flex-col overflow-hidden rounded-xl border-2 bg-white shadow-sm transition hover:shadow-md dark:bg-slate-900 ${
        isKept
          ? "border-emerald-500/80 dark:border-emerald-500/70"
          : "border-amber-500/80 dark:border-amber-500/70"
      }`}
    >
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
        {broken ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-2 text-center text-slate-400">
            <ImageOff className="h-7 w-7" />
            <span className="text-[11px]">Không tải được ảnh</span>
          </div>
        ) : (
          <>
            <img
              src={previewSrc}
              alt={name}
              loading="lazy"
              decoding="async"
              onError={() => setBroken(true)}
              className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
            />
            <button
              type="button"
              onClick={() => onZoom(fullSrc, name)}
              title="Phóng to ảnh gốc"
              className="absolute right-2 top-2 rounded-lg bg-black/55 p-1.5 text-white opacity-0 backdrop-blur-sm transition hover:bg-black/75 group-hover:opacity-100"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </>
        )}
        <span
          className={`absolute left-2 top-2 rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide text-white shadow-sm ${
            isSkipped ? "bg-sky-600" : isKept ? "bg-emerald-600" : "bg-amber-600"
          }`}
        >
          {isSkipped ? "GIỮ CẢ" : isKept ? "GIỮ LẠI" : "QUARANTINE"}
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-1 p-2.5">
        <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100" title={name}>
          {name}
        </p>
        {reason && !isSkipped && (
          <p className="line-clamp-2 text-[11px] font-medium text-amber-700 dark:text-amber-400">
            Lý do: {reason}
          </p>
        )}
        <p className="mt-auto line-clamp-2 break-all text-[10px] text-slate-500 dark:text-slate-400" title={path}>
          {path}
        </p>
        {actions && <div className="mt-2 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2 dark:border-slate-800">{actions}</div>}
      </div>
    </div>
  );
}

export default function DuplicateGroupCard({
  group,
  removalReasons,
  onZoom,
  editable = false,
  keeperOverride,
  skippedPaths,
  onSelectKeeper,
  onToggleSkip,
}: Props) {
  const [keptLimit, setKeptLimit] = useState(12);
  const [removedLimit, setRemovedLimit] = useState(12);
  const isConflict = group.conflict;
  const isExact = group.method === "exact";
  const numericGid = typeof group.group_id === "number" ? group.group_id : Number(group.group_id);
  const canEdit = editable && !isConflict && Number.isFinite(numericGid);
  const allMembers = [...group.kept, ...group.removed];
  const displayKept =
    canEdit && keeperOverride && allMembers.includes(keeperOverride)
      ? [keeperOverride]
      : group.kept;
  const displayRemoved =
    canEdit && keeperOverride && allMembers.includes(keeperOverride)
      ? allMembers.filter((p) => p !== keeperOverride)
      : group.removed;
  const effectiveRemovedCount = displayRemoved.filter((p) => !skippedPaths?.has(p)).length;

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
          {displayKept.length + (displayRemoved.length - effectiveRemovedCount)} giữ · {effectiveRemovedCount} loại
          {keeperOverride && canEdit ? " · đã đổi ảnh giữ" : ""}
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
            Giữ lại ({displayKept.length})
          </p>
          <div className="flex flex-wrap gap-3">
            {displayKept.slice(0, keptLimit).map((p) => (
              <ImageTile key={p} path={p} role="kept" onZoom={onZoom} />
            ))}
          </div>
          {displayKept.length > keptLimit && (
            <button
              type="button"
              onClick={() => setKeptLimit((n) => n + 24)}
              className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Hiện thêm (+{displayKept.length - keptLimit} ảnh)
            </button>
          )}
        </div>

        {displayRemoved.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400">
              Chuyển quarantine ({effectiveRemovedCount}/{displayRemoved.length})
            </p>
            <div className="flex flex-wrap gap-3">
              {displayRemoved.slice(0, removedLimit).map((p) => {
                const isSkipped = Boolean(skippedPaths?.has(p));
                return (
                  <ImageTile
                    key={p}
                    path={p}
                    role="removed"
                    isSkipped={isSkipped}
                    reason={keeperOverride && canEdit ? "Đã đổi ảnh giữ thủ công" : removalReasons[p]}
                    onZoom={onZoom}
                    actions={
                      canEdit ? (
                        <>
                          {onSelectKeeper && (
                            <button
                              type="button"
                              onClick={() => onSelectKeeper(numericGid, p)}
                              className="flex-1 rounded-lg bg-orange-50 px-2 py-1 text-[10px] font-bold text-orange-700 transition hover:bg-orange-600 hover:text-white dark:bg-orange-500/15 dark:text-orange-300 dark:hover:bg-orange-600 dark:hover:text-white"
                            >
                              Chọn giữ
                            </button>
                          )}
                          {onToggleSkip && (
                            <button
                              type="button"
                              onClick={() => onToggleSkip(p)}
                              className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                            >
                              {isSkipped ? "Cách ly lại" : "Giữ cả"}
                            </button>
                          )}
                        </>
                      ) : undefined
                    }
                  />
                );
              })}
            </div>
            {displayRemoved.length > removedLimit && (
              <button
                type="button"
                onClick={() => setRemovedLimit((n) => n + 24)}
                className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Hiện thêm (+{displayRemoved.length - removedLimit} ảnh)
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
