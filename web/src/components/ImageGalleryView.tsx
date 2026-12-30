import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Grid3X3,
  ImageOff,
  LayoutGrid,
  List,
  Loader2,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  fetchGallery,
  imageUrl,
  thumbUrl,
  type GalleryCategory,
  type GalleryItem,
  type GalleryResponse,
  type GallerySort,
} from "../api";

interface Props {
  scanId?: string | null;
  editable?: boolean;
  skippedPaths?: Set<string>;
  onToggleSkip?: (path: string) => void;
  onApplyQuarantine?: () => void;
}

type ViewMode = "grid" | "compact" | "table";

const CATEGORIES: {
  id: GalleryCategory;
  label: string;
  activeCls: string;
  dotCls: string;
}[] = [
  { id: "all", label: "Tất cả", activeCls: "bg-slate-900 text-white dark:bg-orange-600", dotCls: "bg-slate-400" },
  { id: "kept", label: "Giữ lại", activeCls: "bg-emerald-600 text-white", dotCls: "bg-emerald-500" },
  { id: "removed", label: "Quarantine", activeCls: "bg-amber-600 text-white", dotCls: "bg-amber-500" },
  { id: "conflict", label: "Xung đột nhãn", activeCls: "bg-red-600 text-white", dotCls: "bg-red-500" },
  { id: "blank", label: "Ảnh trơn", activeCls: "bg-slate-700 text-white", dotCls: "bg-slate-500" },
  { id: "tiny", label: "Quá nhỏ", activeCls: "bg-orange-600 text-white", dotCls: "bg-orange-500" },
  { id: "corrupt", label: "Hỏng / Lỗi", activeCls: "bg-rose-600 text-white", dotCls: "bg-rose-500" },
  { id: "issue", label: "Cần rà soát", activeCls: "bg-orange-500 text-white", dotCls: "bg-amber-400" },
];

function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function formatNum(n: number): string {
  return n.toLocaleString("vi-VN");
}

function statusMeta(item: GalleryItem, isSkipped: boolean) {
  if (isSkipped) {
    return {
      label: "GIỮ CẢ",
      badge: "bg-sky-600 text-white",
      ring: "border-sky-400/80 dark:border-sky-500/70",
    };
  }
  switch (item.status) {
    case "kept":
      return {
        label: "GIỮ LẠI",
        badge: "bg-emerald-600 text-white",
        ring: "border-slate-200/80 hover:border-emerald-400 dark:border-slate-800 dark:hover:border-emerald-500/70",
      };
    case "removed":
      return {
        label: "QUARANTINE",
        badge: "bg-amber-600 text-white",
        ring: "border-amber-300 hover:border-amber-500 dark:border-amber-500/50",
      };
    case "conflict":
      return {
        label: "XUNG ĐỘT",
        badge: "bg-red-600 text-white",
        ring: "border-red-300 hover:border-red-500 dark:border-red-500/50",
      };
    case "corrupt":
      return {
        label: "HỎNG",
        badge: "bg-rose-600 text-white",
        ring: "border-rose-300 hover:border-rose-500 dark:border-rose-500/50",
      };
  }
}

function GalleryThumb({
  path,
  alt,
  size,
  className,
}: {
  path: string;
  alt: string;
  size: 128 | 256 | 320;
  className: string;
}) {
  const [broken, setBroken] = useState(false);
  if (broken) {
    return (
      <div className={`flex flex-col items-center justify-center bg-slate-100 text-slate-400 dark:bg-slate-800 ${className}`}>
        <ImageOff className="h-5 w-5" />
      </div>
    );
  }
  return (
    <img
      src={thumbUrl(path, size)}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setBroken(true)}
      className={className}
    />
  );
}

export default function ImageGalleryView({
  scanId = null,
  editable = false,
  skippedPaths,
  onToggleSkip,
  onApplyQuarantine,
}: Props) {
  const [category, setCategory] = useState<GalleryCategory>("all");
  const [split, setSplit] = useState("all");
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<GallerySort>("path_asc");
  const [page, setPage] = useState(1);
  const [pageJump, setPageJump] = useState("1");
  const [pageSize, setPageSize] = useState(60);
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [data, setData] = useState<GalleryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Lightbox inspector state (index inside current page items)
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);

  // Debounce search for 100k+ datasets
  useEffect(() => {
    const t = window.setTimeout(() => {
      setQuery(queryInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(t);
  }, [queryInput]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    fetchGallery({ scan_id: scanId, category, split, q: query, sort, page, page_size: pageSize })
      .then((res) => {
        if (!active) return;
        setData(res);
        setPageJump(String(res.page));
        setLightboxIdx(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Không tải được thư viện ảnh.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [scanId, category, split, query, sort, page, pageSize]);

  // Keyboard navigation in lightbox (ArrowLeft / ArrowRight / Escape)
  useEffect(() => {
    if (lightboxIdx === null || !data) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxIdx(null);
        setCompareMode(false);
      } else if (e.key === "ArrowRight") {
        setLightboxIdx((i) => (i === null ? null : Math.min(data.items.length - 1, i + 1)));
      } else if (e.key === "ArrowLeft") {
        setLightboxIdx((i) => (i === null ? null : Math.max(0, i - 1)));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxIdx, data]);

  const items = data?.items ?? [];
  const counts = data?.counts ?? {
    all: 0,
    kept: 0,
    removed: 0,
    conflict: 0,
    blank: 0,
    tiny: 0,
    corrupt: 0,
    issue: 0,
  };
  const totalPages = data?.total_pages ?? 1;
  const activeItem = lightboxIdx !== null ? items[lightboxIdx] ?? null : null;

  const handleCopyPath = async (p: string) => {
    try {
      await navigator.clipboard.writeText(p);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number.parseInt(pageJump, 10);
    if (Number.isFinite(num)) {
      setPage(Math.min(totalPages, Math.max(1, num)));
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Thư viện ảnh
          </h2>
          <span className="rounded-full bg-orange-50 px-3 py-1 text-xs font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
            {formatNum(counts.all)} ảnh
          </span>
        </div>
        {editable && counts.removed > 0 && onApplyQuarantine && (
          <button
            type="button"
            onClick={onApplyQuarantine}
            className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-orange-700"
          >
            <Archive className="h-4 w-4" /> Áp dụng Quarantine
          </button>
        )}
      </div>

      {/* Category Filter Pills with Live Counts */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {CATEGORIES.map((cat) => {
          const active = category === cat.id;
          const cnt = counts[cat.id];
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                setCategory(cat.id);
                setPage(1);
              }}
              className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                active
                  ? `${cat.activeCls} border-transparent shadow-sm`
                  : "border-slate-200 bg-white text-slate-700 hover:border-orange-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-orange-500/50"
              }`}
            >
              {!active && <span className={`h-2 w-2 rounded-full ${cat.dotCls}`} />}
              <span>{cat.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${
                  active
                    ? "bg-white/20 text-white"
                    : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                {formatNum(cnt)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Scale-ready Filter & View Mode Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="Tìm tên file, nhãn, thư mục..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-orange-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
        </div>

        <select
          value={split}
          onChange={(e) => {
            setSplit(e.target.value);
            setPage(1);
          }}
          aria-label="Lọc theo split"
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <option value="all">Mọi split</option>
          {(data?.splits ?? []).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <select
          value={sort}
          onChange={(e) => {
            setSort(e.target.value as GallerySort);
            setPage(1);
          }}
          aria-label="Sắp xếp"
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <option value="path_asc">Tên A → Z</option>
          <option value="path_desc">Tên Z → A</option>
          <option value="res_desc">Độ phân giải cao</option>
          <option value="size_desc">Dung lượng lớn</option>
          <option value="group_asc">Theo mã nhóm</option>
        </select>

        <select
          value={pageSize}
          onChange={(e) => {
            setPageSize(Number(e.target.value));
            setPage(1);
          }}
          aria-label="Số ảnh mỗi trang"
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <option value={36}>36 / trang</option>
          <option value={60}>60 / trang</option>
          <option value={96}>96 / trang</option>
          <option value={120}>120 / trang</option>
        </select>

        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            title="Lưới vừa"
            onClick={() => setViewMode("grid")}
            className={`rounded-lg p-1.5 transition ${
              viewMode === "grid"
                ? "bg-white text-orange-600 shadow-xs dark:bg-slate-700 dark:text-orange-400"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
            }`}
          >
            <LayoutGrid className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Lưới dày (tối ưu số lượng lớn)"
            onClick={() => setViewMode("compact")}
            className={`rounded-lg p-1.5 transition ${
              viewMode === "compact"
                ? "bg-white text-orange-600 shadow-xs dark:bg-slate-700 dark:text-orange-400"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
            }`}
          >
            <Grid3X3 className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Bảng chi tiết"
            onClick={() => setViewMode("table")}
            className={`rounded-lg p-1.5 transition ${
              viewMode === "table"
                ? "bg-white text-orange-600 shadow-xs dark:bg-slate-700 dark:text-orange-400"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400"
            }`}
          >
            <List className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="flex items-center gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Body */}
      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200/80 bg-white py-20 text-sm font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-900">
          <Loader2 className="h-5 w-5 animate-spin text-orange-600" />
          <span>Đang nạp trang ảnh...</span>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
          {data?.scan_id
            ? "Không có ảnh nào khớp bộ lọc hiện tại."
            : "Chạy quét dataset để lập chỉ mục và duyệt nhanh hàng trăm nghìn ảnh."}
        </div>
      ) : viewMode === "table" ? (
        <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 font-bold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400">
              <tr>
                <th className="px-3 py-2.5">Ảnh</th>
                <th className="px-3 py-2.5">Tên file</th>
                <th className="px-3 py-2.5">Trạng thái</th>
                <th className="px-3 py-2.5">Split</th>
                <th className="px-3 py-2.5">Nhãn</th>
                <th className="px-3 py-2.5">Kích thước</th>
                <th className="px-3 py-2.5">Dung lượng</th>
                <th className="px-3 py-2.5">Nhóm / Lý do</th>
                {editable && <th className="px-3 py-2.5 text-right">Thao tác</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {items.map((item, idx) => {
                const isSkipped = Boolean(skippedPaths?.has(item.path));
                const meta = statusMeta(item, isSkipped);
                return (
                  <tr
                    key={`${item.path}-${idx}`}
                    onClick={() => {
                      setCompareMode(false);
                      setLightboxIdx(idx);
                    }}
                    className="cursor-pointer transition hover:bg-orange-50/50 dark:hover:bg-slate-800/50"
                  >
                    <td className="px-3 py-2">
                      {item.status === "corrupt" ? (
                        <div className="flex h-9 w-12 items-center justify-center rounded-md bg-rose-50 text-rose-500 dark:bg-rose-500/15">
                          <ImageOff className="h-4 w-4" />
                        </div>
                      ) : (
                        <GalleryThumb
                          path={item.path}
                          alt={item.filename}
                          size={128}
                          className="h-9 w-12 rounded-md object-cover"
                        />
                      )}
                    </td>
                    <td className="max-w-[260px] truncate px-3 py-2 font-semibold text-slate-800 dark:text-slate-100" title={item.path}>
                      {item.filename}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${meta.badge}`}>
                        {meta.label}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-medium text-slate-600 dark:text-slate-300">{item.split || "—"}</td>
                    <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{item.label || "—"}</td>
                    <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-300">
                      {item.width && item.height ? `${item.width}×${item.height}` : "—"}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-500 dark:text-slate-400">
                      {item.size_bytes ? formatBytes(item.size_bytes) : "—"}
                    </td>
                    <td className="max-w-[220px] truncate px-3 py-2 text-slate-500 dark:text-slate-400">
                      {item.group_id !== null ? `#${item.group_id}` : ""} {item.reason || ""}
                    </td>
                    {editable && (
                      <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                        {item.status === "removed" && onToggleSkip && (
                          <button
                            type="button"
                            onClick={() => onToggleSkip(item.path)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            {isSkipped ? "Cách ly lại" : "Giữ cả"}
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          className={
            viewMode === "compact"
              ? "grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6 xl:grid-cols-8 2xl:grid-cols-10"
              : "grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"
          }
        >
          {items.map((item, idx) => {
            const isSkipped = Boolean(skippedPaths?.has(item.path));
            const meta = statusMeta(item, isSkipped);
            return (
              <div
                key={`${item.path}-${idx}`}
                onClick={() => {
                  setCompareMode(false);
                  setLightboxIdx(idx);
                }}
                className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-white shadow-xs transition hover:-translate-y-0.5 hover:shadow-md dark:bg-slate-900 ${meta.ring}`}
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                  {item.status === "corrupt" ? (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-rose-500">
                      <ImageOff className="h-6 w-6" />
                      {viewMode === "grid" && <span className="text-[10px] font-bold">File hỏng</span>}
                    </div>
                  ) : (
                    <GalleryThumb
                      path={item.path}
                      alt={item.filename}
                      size={viewMode === "compact" ? 128 : 256}
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    />
                  )}
                  <span
                    className={`absolute left-1.5 top-1.5 rounded-full px-1.5 py-0.5 text-[9px] font-extrabold tracking-wide shadow-xs ${meta.badge}`}
                  >
                    {viewMode === "compact" ? meta.label.slice(0, 4) : meta.label}
                  </span>
                  {viewMode === "grid" && item.width > 0 && (
                    <span className="absolute bottom-1.5 right-1.5 rounded-md bg-slate-950/65 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white backdrop-blur-xs">
                      {item.width}×{item.height}
                    </span>
                  )}
                </div>

                {viewMode === "grid" && (
                  <div className="flex flex-1 flex-col gap-1 p-2">
                    <p className="truncate text-[11px] font-bold text-slate-800 dark:text-slate-100" title={item.path}>
                      {item.filename}
                    </p>
                    <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                      {item.split && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold dark:bg-slate-800">
                          {item.split}
                        </span>
                      )}
                      {item.is_blank && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-slate-200 px-1.5 py-0.5 font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                          <Sparkles className="h-2.5 w-2.5" /> Trơn
                        </span>
                      )}
                      {item.is_tiny && (
                        <span className="rounded bg-orange-100 px-1.5 py-0.5 font-semibold text-orange-700 dark:bg-orange-500/20 dark:text-orange-300">
                          Nhỏ
                        </span>
                      )}
                      {item.group_id !== null && (
                        <span className="ml-auto font-mono text-[10px] text-slate-400">#{item.group_id}</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* High-Scale Pagination Bar with Jump-to-Page */}
      {data && data.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 text-xs shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <span className="font-medium text-slate-500 dark:text-slate-400">
            Hiển thị{" "}
            <b className="text-slate-800 dark:text-slate-100">
              {formatNum((data.page - 1) * data.page_size + 1)}–
              {formatNum(Math.min(data.page * data.page_size, data.total))}
            </b>{" "}
            / <b className="text-slate-800 dark:text-slate-100">{formatNum(data.total)}</b> ảnh
          </span>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={data.page <= 1}
              onClick={() => setPage(1)}
              aria-label="Trang đầu"
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ChevronsLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={data.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Trang trước"
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <form onSubmit={handleJumpSubmit} className="inline-flex items-center gap-1.5 px-1">
              <span className="text-slate-500 dark:text-slate-400">Trang</span>
              <input
                type="number"
                min={1}
                max={totalPages}
                value={pageJump}
                onChange={(e) => setPageJump(e.target.value)}
                className="w-16 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-center font-bold text-slate-900 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <span className="font-semibold text-slate-600 dark:text-slate-300">
                / {formatNum(totalPages)}
              </span>
            </form>

            <button
              type="button"
              disabled={data.page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Trang sau"
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={data.page >= totalPages}
              onClick={() => setPage(totalPages)}
              aria-label="Trang cuối"
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ChevronsRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Keyboard-Driven Lightbox Inspector + Side-by-Side Comparison */}
      {activeItem && lightboxIdx !== null && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-slate-950/90 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Xem ảnh chi tiết"
          onClick={() => {
            setLightboxIdx(null);
            setCompareMode(false);
          }}
        >
          {/* Top Bar */}
          <div
            className="mx-auto mb-3 flex w-full max-w-6xl flex-wrap items-center justify-between gap-2 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                  statusMeta(activeItem, Boolean(skippedPaths?.has(activeItem.path))).badge
                }`}
              >
                {statusMeta(activeItem, Boolean(skippedPaths?.has(activeItem.path))).label}
              </span>
              <span className="truncate text-sm font-bold">{activeItem.filename}</span>
              <span className="shrink-0 text-xs text-slate-400">
                {lightboxIdx + 1} / {items.length}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {activeItem.status === "removed" && activeItem.kept_path && (
                <button
                  type="button"
                  onClick={() => setCompareMode((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                    compareMode
                      ? "bg-orange-600 text-white"
                      : "bg-white/10 text-white hover:bg-white/20"
                  }`}
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  {compareMode ? "Đang so sánh" : "So sánh ảnh giữ lại"}
                </button>
              )}
              {editable && activeItem.status === "removed" && onToggleSkip && (
                <button
                  type="button"
                  onClick={() => onToggleSkip(activeItem.path)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {skippedPaths?.has(activeItem.path) ? "Cách ly lại" : "Giữ cả"}
                </button>
              )}
              <button
                type="button"
                aria-label="Đóng"
                onClick={() => {
                  setLightboxIdx(null);
                  setCompareMode(false);
                }}
                className="rounded-xl bg-white/10 p-1.5 text-white hover:bg-white/20"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Image Stage */}
          <div
            className="relative mx-auto flex w-full max-w-6xl flex-1 items-center justify-center gap-4 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              disabled={lightboxIdx <= 0}
              onClick={() => setLightboxIdx((i) => (i === null ? null : Math.max(0, i - 1)))}
              aria-label="Ảnh trước"
              className="rounded-full bg-white/10 p-2.5 text-white transition hover:bg-white/25 disabled:opacity-25"
            >
              <ChevronLeft className="h-6 w-6" />
            </button>

            {compareMode && activeItem.kept_path ? (
              <div className="grid flex-1 gap-4 md:grid-cols-2">
                <div className="flex flex-col items-center gap-2 rounded-2xl border border-amber-500/50 bg-slate-900 p-3">
                  <span className="rounded-full bg-amber-600 px-2.5 py-0.5 text-[10px] font-bold text-white">
                    ẢNH BỊ LOẠI ({activeItem.filename})
                  </span>
                  <img
                    src={imageUrl(activeItem.path)}
                    alt={activeItem.filename}
                    className="max-h-[60vh] rounded-xl object-contain"
                  />
                </div>
                <div className="flex flex-col items-center gap-2 rounded-2xl border border-emerald-500/50 bg-slate-900 p-3">
                  <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-bold text-white">
                    ẢNH GIỮ LẠI ({activeItem.kept_path.split(/[\\/]/).pop()})
                  </span>
                  <img
                    src={imageUrl(activeItem.kept_path)}
                    alt="Kept copy"
                    className="max-h-[60vh] rounded-xl object-contain"
                  />
                </div>
              </div>
            ) : activeItem.status === "corrupt" ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-rose-500/40 bg-slate-900 px-12 py-16 text-rose-400">
                <ImageOff className="h-12 w-12" />
                <span className="text-sm font-bold">Tệp ảnh hỏng hoặc không đọc được</span>
              </div>
            ) : (
              <img
                src={imageUrl(activeItem.path)}
                alt={activeItem.filename}
                className="max-h-[68vh] max-w-full rounded-2xl bg-slate-900 object-contain shadow-2xl"
              />
            )}

            <button
              type="button"
              disabled={lightboxIdx >= items.length - 1}
              onClick={() =>
                setLightboxIdx((i) => (i === null ? null : Math.min(items.length - 1, i + 1)))
              }
              aria-label="Ảnh tiếp theo"
              className="rounded-full bg-white/10 p-2.5 text-white transition hover:bg-white/25 disabled:opacity-25"
            >
              <ChevronRight className="h-6 w-6" />
            </button>
          </div>

          {/* Metadata Footer */}
          <div
            className="mx-auto mt-3 flex w-full max-w-6xl flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-900/90 px-4 py-2.5 text-xs text-slate-300"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>Split: <b className="text-white">{activeItem.split || "—"}</b></span>
              <span>Nhãn: <b className="text-white">{activeItem.label || "—"}</b></span>
              <span>
                Kích thước:{" "}
                <b className="text-white">
                  {activeItem.width && activeItem.height
                    ? `${activeItem.width}×${activeItem.height}`
                    : "—"}
                </b>
              </span>
              <span>Dung lượng: <b className="text-white">{activeItem.size_bytes ? formatBytes(activeItem.size_bytes) : "—"}</b></span>
              {activeItem.group_id !== null && (
                <span>Nhóm: <b className="text-orange-400">#{activeItem.group_id}</b></span>
              )}
              {activeItem.reason && (
                <span>Lý do: <b className="text-amber-300">{activeItem.reason}</b></span>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleCopyPath(activeItem.path)}
              className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 font-semibold text-white hover:bg-white/20"
            >
              {copiedPath ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedPath ? "Đã copy đường dẫn" : "Copy path"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
