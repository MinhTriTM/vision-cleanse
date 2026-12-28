import { useState } from "react";
import { AlertCircle, Archive, FolderSearch, Loader2, Play, SlidersHorizontal } from "lucide-react";
import type { ScanRequest } from "../types";

interface Props {
  isScanning: boolean;
  error: string;
  defaultReportDir: string;
  onSubmit: (payload: ScanRequest) => void;
}

export default function ScanForm({ isScanning, error, defaultReportDir, onSubmit }: Props) {
  const [root, setRoot] = useState("");
  const [reportDir, setReportDir] = useState(defaultReportDir);
  const [cocoPath, setCocoPath] = useState("");
  const [splits, setSplits] = useState<Record<string, boolean>>({
    train: true,
    val: true,
    test: true,
  });
  const [phash, setPhash] = useState(10);
  const [dhash, setDhash] = useState(10);
  const [nearMode, setNearMode] = useState<"or" | "and">("or");
  const [hashAlgo, setHashAlgo] = useState<"md5" | "sha256">("md5");
  const [lang, setLang] = useState<"vi" | "en" | "zh">("vi");
  const [minSize, setMinSize] = useState(32);
  const [yolo, setYolo] = useState(false);
  const [charts, setCharts] = useState(false);

  const selectedSplits = Object.entries(splits)
    .filter(([, on]) => on)
    .map(([name]) => name);

  const handleRun = (apply: boolean) => {
    if (!root.trim() || selectedSplits.length === 0) return;
    onSubmit({
      root: root.trim(),
      splits: selectedSplits,
      phash_threshold: phash,
      dhash_threshold: dhash,
      hash_algo: hashAlgo,
      near_mode: nearMode,
      apply,
      report_dir: reportDir.trim() || undefined,
      coco_path: cocoPath.trim() || undefined,
      lang,
      min_size: minSize,
      yolo,
      charts,
    });
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Cấu hình &amp; Quét dataset
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Nhập đường dẫn thư mục dataset (Classic hoặc YOLO) và tinh chỉnh ngưỡng phát hiện trùng lặp.
        </p>
      </div>

      {isScanning && (
        <div className="flex items-center gap-3 rounded-2xl border border-orange-200 bg-orange-50 px-5 py-4 text-orange-800 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-300">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span className="text-sm font-semibold">
            Đang quét ảnh, tính hash pHash/dHash và kiểm tra sức khỏe dataset...
          </span>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Section 1: Paths */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex items-center gap-2 text-slate-800 dark:text-slate-100">
          <FolderSearch className="h-5 w-5 text-orange-600" />
          <h3 className="text-base font-bold">1. Đường dẫn dữ liệu</h3>
        </div>

        <div className="grid gap-4">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Thư mục gốc dataset (bắt buộc)
            </span>
            <input
              type="text"
              value={root}
              onChange={(e) => setRoot(e.target.value)}
              placeholder="VD: K:\datasets\my_yolo_dataset"
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:bg-slate-900"
            />
          </label>

          <div className="grid gap-4 md:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Thư mục xuất báo cáo (tùy chọn)
              </span>
              <input
                type="text"
                value={reportDir}
                onChange={(e) => setReportDir(e.target.value)}
                placeholder="Mặc định: <root>/vision_cleanse_report"
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:bg-slate-900"
              />
            </label>

            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                File COCO JSON để đồng bộ (tùy chọn)
              </span>
              <input
                type="text"
                value={cocoPath}
                onChange={(e) => setCocoPath(e.target.value)}
                placeholder="VD: K:\datasets\annotations.json"
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:bg-slate-900"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Section 2: Algorithm parameters */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex items-center gap-2 text-slate-800 dark:text-slate-100">
          <SlidersHorizontal className="h-5 w-5 text-orange-600" />
          <h3 className="text-base font-bold">2. Tham số thuật toán</h3>
        </div>

        <div className="mb-5 flex flex-wrap items-center gap-3">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Splits:
          </span>
          {(["train", "val", "test"] as const).map((sp) => (
            <button
              key={sp}
              type="button"
              onClick={() => setSplits((prev) => ({ ...prev, [sp]: !prev[sp] }))}
              className={`rounded-full px-4 py-1.5 text-xs font-bold transition ${
                splits[sp]
                  ? "bg-orange-600 text-white shadow-sm"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              {sp}
            </button>
          ))}
        </div>

        <div className="mb-5 grid gap-6 md:grid-cols-2">
          <div>
            <div className="mb-2 flex justify-between text-xs font-semibold">
              <span className="text-slate-700 dark:text-slate-200">Ngưỡng pHash (Hamming)</span>
              <span className="rounded-md bg-orange-50 px-2 py-0.5 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                ≤ {phash}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={32}
              value={phash}
              onChange={(e) => setPhash(Number(e.target.value))}
              className="h-2 w-full cursor-pointer accent-orange-600"
            />
          </div>

          <div>
            <div className="mb-2 flex justify-between text-xs font-semibold">
              <span className="text-slate-700 dark:text-slate-200">Ngưỡng dHash (Hamming)</span>
              <span className="rounded-md bg-orange-50 px-2 py-0.5 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                ≤ {dhash}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={32}
              value={dhash}
              onChange={(e) => setDhash(Number(e.target.value))}
              className="h-2 w-full cursor-pointer accent-orange-600"
            />
          </div>
        </div>

        <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Quy tắc near
            </span>
            <select
              value={nearMode}
              onChange={(e) => setNearMode(e.target.value as "or" | "and")}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="or">OR (mặc định)</option>
              <option value="and">AND (chặt hơn)</option>
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Hash exact (Vòng 1)
            </span>
            <select
              value={hashAlgo}
              onChange={(e) => setHashAlgo(e.target.value as "md5" | "sha256")}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="md5">MD5</option>
              <option value="sha256">SHA-256</option>
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Ngôn ngữ báo cáo
            </span>
            <select
              value={lang}
              onChange={(e) => setLang(e.target.value as "vi" | "en" | "zh")}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="vi">Tiếng Việt</option>
              <option value="en">English</option>
              <option value="zh">中文</option>
            </select>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Kích thước tối thiểu (px)
            </span>
            <input
              type="number"
              min={1}
              max={4096}
              value={minSize}
              onChange={(e) => setMinSize(Math.max(1, Number(e.target.value) || 32))}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </label>
        </div>

        <div className="mb-6 flex flex-wrap gap-6">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={yolo}
              onChange={(e) => setYolo(e.target.checked)}
              className="h-4 w-4 rounded accent-orange-600"
            />
            Ép bật kiểm tra nhãn YOLO (--yolo)
          </label>
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={charts}
              onChange={(e) => setCharts(e.target.checked)}
              className="h-4 w-4 rounded accent-orange-600"
            />
            Xuất biểu đồ PNG (--charts, cần extra [charts])
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5 dark:border-slate-800">
          <button
            type="button"
            disabled={isScanning || !root.trim() || selectedSplits.length === 0}
            onClick={() => handleRun(false)}
            className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            Chạy xem trước (Dry-run)
          </button>

          <button
            type="button"
            disabled={isScanning || !root.trim() || selectedSplits.length === 0}
            onClick={() => handleRun(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-orange-300 bg-white px-5 py-2.5 text-sm font-bold text-orange-700 transition hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-orange-500/40 dark:bg-slate-900 dark:text-orange-400 dark:hover:bg-orange-500/10"
          >
            <Archive className="h-4 w-4" />
            Áp dụng Quarantine (--apply)
          </button>
        </div>
      </div>
    </div>
  );
}
