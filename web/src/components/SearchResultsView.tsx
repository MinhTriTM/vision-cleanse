import { Database, ExternalLink, Search, User, Users } from "lucide-react";
import type { SearchResultResponse } from "../api";

interface SearchResultsViewProps {
  query: string;
  results: SearchResultResponse;
  onQueryChange: (next: string) => void;
  onOpenUser: (user: SearchResultResponse["users"][number]) => void;
  onOpenDataset: (title: string) => void;
}

export default function SearchResultsView({
  query,
  results,
  onQueryChange,
  onOpenUser,
  onOpenDataset,
}: SearchResultsViewProps) {
  const safeUsers = results?.users ?? [];
  const safeDatasets = results?.datasets ?? [];
  const keyword = query.trim();

  return (
    <div className="space-y-8">
      {/* Header & inline search bar */}
      <div className="space-y-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Kết quả tìm kiếm
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {keyword ? (
              <>
                Từ khóa: <b className="text-orange-600 dark:text-orange-400">&ldquo;{keyword}&rdquo;</b> —{" "}
                <b>{safeUsers.length}</b> người dùng · <b>{safeDatasets.length}</b> dataset
              </>
            ) : (
              "Nhập từ khóa để tìm kiếm người dùng hoặc dataset."
            )}
          </p>
        </div>

        <div className="relative max-w-xl">
          <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Tìm kiếm dataset hoặc người dùng..."
            className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-900 shadow-xs outline-none transition focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
        </div>
      </div>

      {/* Section 1: Users row */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="inline-flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
            <Users className="h-5 w-5 text-orange-600" />
            Người dùng
            <span className="rounded-full bg-orange-50 px-2 py-0.5 text-xs font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
              {safeUsers.length}
            </span>
          </h3>
        </div>

        {safeUsers.length === 0 ? (
          <div className="flex items-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-6 text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
            <User className="h-5 w-5 shrink-0 text-slate-400" />
            <span>
              {keyword
                ? `Không tìm thấy người dùng nào khớp với "${keyword}".`
                : "Chưa có từ khóa tìm kiếm người dùng."}
            </span>
          </div>
        ) : (
          <div className="flex gap-4 overflow-x-auto pb-2">
            {safeUsers.map((u) => {
              const initials =
                u.display_name
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(-2)
                  .map((w) => w[0]?.toUpperCase() ?? "")
                  .join("") || "U";
              return (
                <div
                  key={u.id}
                  className="flex min-w-[260px] shrink-0 items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-orange-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-orange-500 to-amber-400 text-sm font-extrabold text-white">
                      {initials}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                        {u.display_name}
                      </p>
                      <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                        @{u.username}
                      </p>
                      <span className="mt-1 inline-block rounded-full bg-orange-50 px-2 py-0.5 text-[10px] font-bold uppercase text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                        {u.role}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenUser(u)}
                    className="shrink-0 rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-orange-600 hover:text-white dark:bg-slate-800 dark:text-slate-200"
                  >
                    Xem
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Datasets row */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="inline-flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
            <Database className="h-5 w-5 text-orange-600" />
            Dataset
            <span className="rounded-full bg-orange-50 px-2 py-0.5 text-xs font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
              {safeDatasets.length}
            </span>
          </h3>
        </div>

        {safeDatasets.length === 0 ? (
          <div className="flex items-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-6 text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
            <Database className="h-5 w-5 shrink-0 text-slate-400" />
            <span>
              {keyword
                ? `Không tìm thấy dataset nào khớp với "${keyword}".`
                : "Chưa có từ khóa tìm kiếm dataset."}
            </span>
          </div>
        ) : (
          <div className="flex gap-4 overflow-x-auto pb-2">
            {safeDatasets.map((ds) => (
              <div
                key={ds.id}
                className="flex min-w-[280px] shrink-0 flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-orange-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-orange-50 px-2.5 py-0.5 text-[10px] font-bold uppercase text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                      {ds.format}
                    </span>
                    <span className="text-[11px] font-semibold text-slate-400">{ds.version}</span>
                  </div>
                  <h4 className="mt-2.5 line-clamp-1 text-sm font-bold text-slate-900 dark:text-white">
                    {ds.title}
                  </h4>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Tác giả: {ds.author}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenDataset(ds.title)}
                  className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-orange-700"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Xem dataset
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
