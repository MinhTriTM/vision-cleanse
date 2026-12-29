import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { fetchCommunityDatasets, recordDatasetEvent, starDataset, unstarDataset } from "../api";
import type { DatasetCardData } from "../types";
import DatasetCard from "./DatasetCard";

interface InfiniteCommunityFeedProps {
  lang?: "vi" | "en";
  readOnly?: boolean;
  savedIds?: Set<string>;
  onToggleSave?: (ds: DatasetCardData) => void;
  onViewDetail?: (ds: DatasetCardData) => void;
  onRequireAuth?: () => void;
}

export default function InfiniteCommunityFeed({
  lang = "vi",
  readOnly = false,
  savedIds = new Set(),
  onToggleSave,
  onViewDetail,
  onRequireAuth,
}: InfiniteCommunityFeedProps) {
  const en = lang === "en";
  const [items, setItems] = useState<DatasetCardData[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [initialLoaded, setInitialLoaded] = useState(false);
  const [error, setError] = useState("");
  const sentinelRef = useRef<HTMLDivElement>(null);
  const inFlightRef = useRef(false);

  const loadMore = useCallback(
    async (reset = false) => {
      if (inFlightRef.current) return;
      if (!reset && !hasMore) return;
      inFlightRef.current = true;
      setLoading(true);
      setError("");
      try {
        const res = await fetchCommunityDatasets({
          cursor: reset ? null : cursor,
          limit: 9,
        });
        setItems((prev) => (reset ? res.items : [...prev, ...res.items]));
        setCursor(res.next_cursor);
        setHasMore(res.has_more);
      } catch (err) {
        setError(err instanceof Error ? err.message : en ? "Failed to load feed." : "Không tải được danh sách.");
      } finally {
        setLoading(false);
        setInitialLoaded(true);
        inFlightRef.current = false;
      }
    },
    [cursor, hasMore, en],
  );

  // Initial page load
  useEffect(() => {
    void loadMore(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-load next page when sentinel enters viewport (IntersectionObserver).
  // Stop observing while an error is shown so we never spam the API in a loop.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !initialLoaded || !hasMore || loading || error) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadMore(false);
        }
      },
      { rootMargin: "200px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [initialLoaded, hasMore, loading, error, loadMore]);

  if (initialLoaded && items.length === 0 && !error) {
    return (
      <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-14 text-center dark:border-slate-700 dark:bg-slate-900">
        <img
          src="/logo.png"
          alt="VisionCleanse"
          className="mb-3 h-12 w-12 rounded-2xl object-contain opacity-90"
        />
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">
          {en ? "No public community datasets yet" : "Chưa có dataset cộng đồng công khai"}
        </h2>
      </div>
    );
  }

  const handleToggleStar = async (ds: DatasetCardData) => {
    if (readOnly) {
      onRequireAuth?.();
      return;
    }
    const nextStarred = !ds.starred;
    const prevStars = ds.stars;
    setItems((prev) =>
      prev.map((it) =>
        it.id === ds.id
          ? { ...it, starred: nextStarred, stars: Math.max(0, it.stars + (nextStarred ? 1 : -1)) }
          : it,
      ),
    );
    try {
      const res = nextStarred ? await starDataset(ds.id) : await unstarDataset(ds.id);
      setItems((prev) =>
        prev.map((it) =>
          it.id === ds.id ? { ...it, starred: res.starred, stars: res.stars_count } : it,
        ),
      );
    } catch {
      setItems((prev) =>
        prev.map((it) => (it.id === ds.id ? { ...it, starred: !nextStarred, stars: prevStars } : it)),
      );
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {items.map((ds) => (
          <DatasetCard
            key={ds.id}
            dataset={ds}
            saved={savedIds.has(ds.id)}
            onToggleStar={(item) => void handleToggleStar(item)}
            onToggleSave={(item) => {
              if (readOnly) {
                onRequireAuth?.();
                return;
              }
              onToggleSave?.(item);
            }}
            onViewDetail={(item) => {
              void recordDatasetEvent(item.id, "view", "community").catch(() => {});
              if (readOnly) {
                onRequireAuth?.();
                return;
              }
              onViewDetail?.(item);
            }}
          />
        ))}
      </div>

      {error && (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-4 text-center text-xs font-medium text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadMore(items.length === 0)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-red-700 shadow-xs hover:bg-red-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {en ? "Retry" : "Thử lại"}
          </button>
        </div>
      )}

      {/* Infinite scroll sentinel */}
      <div ref={sentinelRef} className="flex items-center justify-center py-4">
        {loading && (
          <span className="inline-flex items-center gap-2 text-xs font-semibold text-orange-600">
            <Loader2 className="h-4 w-4 animate-spin" />
            {en ? "Loading more datasets..." : "Đang tải thêm dataset..."}
          </span>
        )}
        {!loading && !hasMore && items.length > 0 && (
          <span className="text-xs font-medium text-slate-400">
            {en ? "You've reached the end." : "Đã hiển thị tất cả dataset."}
          </span>
        )}
      </div>
    </div>
  );
}
