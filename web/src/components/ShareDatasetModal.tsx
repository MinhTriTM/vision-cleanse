import { useEffect, useState, type FormEvent } from "react";
import { Loader2, Share2, Trash2, UserPlus, X } from "lucide-react";
import {
  fetchDatasetShares,
  revokeDatasetShare,
  shareDatasetWithUser,
} from "../api";
import type { DatasetCardData, DatasetShareItem } from "../types";

interface ShareDatasetModalProps {
  dataset: DatasetCardData | null;
  onClose: () => void;
  onNotify?: (msg: string, kind?: "ok" | "err") => void;
}

export default function ShareDatasetModal({
  dataset,
  onClose,
  onNotify,
}: ShareDatasetModalProps) {
  const [identifier, setIdentifier] = useState("");
  const [accessLevel, setAccessLevel] = useState<"viewer" | "editor">("viewer");
  const [shares, setShares] = useState<DatasetShareItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!dataset) return;
    setError("");
    setIdentifier("");
    setAccessLevel("viewer");
    if (dataset.id.startsWith("current-")) {
      setShares([]);
      return;
    }
    let active = true;
    setLoading(true);
    fetchDatasetShares(dataset.id)
      .then((res) => {
        if (active) setShares(res.items);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Không tải được danh sách chia sẻ.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [dataset]);

  useEffect(() => {
    if (!dataset) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dataset, onClose]);

  if (!dataset) return null;

  const isUnsavedLocal = dataset.id.startsWith("current-");

  const handleShare = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = identifier.trim();
    if (!trimmed) {
      setError("Vui lòng nhập username hoặc email người nhận.");
      return;
    }
    if (isUnsavedLocal) {
      setError("Dataset quét cục bộ chưa lưu vào cơ sở dữ liệu nên chưa thể chia sẻ.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const added = await shareDatasetWithUser(dataset.id, {
        identifier: trimmed,
        access_level: accessLevel,
      });
      setShares((prev) => [
        added,
        ...prev.filter((s) => s.user_id !== added.user_id),
      ]);
      setIdentifier("");
      onNotify?.(`Đã chia sẻ "${dataset.title}" cho @${added.username}!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể chia sẻ dataset.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async (item: DatasetShareItem) => {
    setError("");
    try {
      await revokeDatasetShare(dataset.id, item.user_id);
      setShares((prev) => prev.filter((s) => s.user_id !== item.user_id));
      onNotify?.(`Đã thu hồi quyền của @${item.username}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thu hồi được quyền.");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Chia sẻ dataset"
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-50 text-orange-600 dark:bg-orange-500/15 dark:text-orange-400">
              <Share2 className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Chia sẻ dataset
              </h2>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                {dataset.title}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          {error && (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:bg-red-500/15 dark:text-red-300">
              {error}
            </p>
          )}

          <form onSubmit={(e) => void handleShare(e)} className="flex flex-wrap gap-2">
            <input
              type="text"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="Username hoặc email người nhận..."
              className="min-w-[180px] flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-orange-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <select
              value={accessLevel}
              onChange={(e) => setAccessLevel(e.target.value as "viewer" | "editor")}
              className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
            </select>
            <button
              type="submit"
              disabled={submitting || isUnsavedLocal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-orange-700 disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <UserPlus className="h-3.5 w-3.5" />
              )}
              Chia sẻ
            </button>
          </form>

          <div>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Người được chia sẻ ({shares.length})
            </h3>
            {loading ? (
              <div className="flex items-center justify-center py-6 text-xs text-slate-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-orange-600" />
                Đang tải...
              </div>
            ) : shares.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                Chưa chia sẻ cho tài khoản nào.
              </p>
            ) : (
              <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
                {shares.map((item) => (
                  <div
                    key={item.user_id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-bold text-slate-800 dark:text-slate-100">
                        {item.display_name}
                      </p>
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        @{item.username}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="rounded-full bg-orange-50 px-2 py-0.5 text-[10px] font-bold uppercase text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                        {item.access_level}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleRevoke(item)}
                        title="Thu hồi quyền"
                        aria-label="Thu hồi quyền"
                        className="rounded-lg p-1 text-slate-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
