import { useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  Bookmark,
  Check,
  Cloud,
  Copy,
  FileArchive,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Loader2,
  Play,
  SlidersHorizontal,
  UploadCloud,
} from "lucide-react";
import { uploadDatasetZip } from "../api";
import type { ScanRequest, ScanSource } from "../types";

export interface SavedDatasetOption {
  id: string;
  title: string;
  subtitle: string;
  reportPath?: string;
}

interface Props {
  isScanning: boolean;
  error: string;
  defaultReportDir: string;
  source: ScanSource;
  savedItems: SavedDatasetOption[];
  onSourceChange: (source: ScanSource) => void;
  onOpenSaved: (item: SavedDatasetOption) => void;
  onSubmit: (payload: ScanRequest) => void;
}

export default function ScanForm({
  isScanning,
  error,
  defaultReportDir,
  source,
  savedItems,
  onSourceChange,
  onOpenSaved,
  onSubmit,
}: Props) {
  const [root, setRoot] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [driveUrl, setDriveUrl] = useState("");
  const [driveLocalPath, setDriveLocalPath] = useState("");
  const [copiedColab, setCopiedColab] = useState(false);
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

  const activeRoot = source === "drive" ? driveLocalPath.trim() : root.trim();

  const colabSnippet = `# Chạy trên Google Colab với Google Drive
!pip install -q vision-cleanse[charts]
from google.colab import drive
drive.mount('/content/drive')

# Thay đường dẫn thư mục dataset của bạn trên Drive:
!vision-cleanse "/content/drive/MyDrive/your_dataset" \\
  --splits ${selectedSplits.join(" ") || "train val test"} \\
  --phash-threshold ${phash} --dhash-threshold ${dhash} \\
  --near-mode ${nearMode} --hash-algo ${hashAlgo} --lang ${lang}${yolo ? " --yolo" : ""}${charts ? " --charts" : ""}`;

  const copyColab = async () => {
    try {
      await navigator.clipboard.writeText(colabSnippet);
      setCopiedColab(true);
      window.setTimeout(() => setCopiedColab(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleZipChange = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setUploadStatus(null);
    try {
      const res = await uploadDatasetZip(file);
      setRoot(res.root);
      setUploadStatus({
        msg: `Đã tải lên "${res.filename}" (${res.files_extracted} file). Đường dẫn đã tự điền — bấm Chạy xem trước (Dry-run)!`,
        kind: "ok",
      });
    } catch (err) {
      setUploadStatus({
        msg: err instanceof Error ? err.message : "Tải lên file .zip thất bại.",
        kind: "err",
      });
    } finally {
      setUploading(false);
      if (zipInputRef.current) zipInputRef.current.value = "";
    }
  };

  const handleFolderSelected = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const first = files[0] as File & { webkitRelativePath?: string };
    const topFolder = first.webkitRelativePath?.split("/")[0] || "dataset";
    setUploadStatus({
      msg: `Đã chọn thư mục "${topFolder}" (${files.length} file). Trình duyệt ẩn đường dẫn tuyệt đối — hãy dán đường dẫn đầy đủ vào ô bên dưới hoặc nén .zip để tải trực tiếp.`,
      kind: "ok",
    });
    if (!root.trim()) setRoot(topFolder);
    if (folderInputRef.current) folderInputRef.current.value = "";
  };

  const handleRun = (apply: boolean) => {
    if (!activeRoot || selectedSplits.length === 0) return;
    onSubmit({
      root: activeRoot,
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
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {source === "drive"
              ? "Import từ Google Drive"
              : source === "saved"
                ? "Import từ đã lưu"
                : "Import từ thiết bị"}
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {source === "drive"
              ? "Quét thư mục đồng bộ từ Google Drive hoặc sao chép lệnh chạy trực tiếp trên Google Colab."
              : source === "saved"
                ? "Chọn một dataset hoặc báo cáo bạn đã đánh dấu lưu để mở lại nhanh."
                : "Nhập đường dẫn thư mục dataset (Classic hoặc YOLO) và tinh chỉnh ngưỡng phát hiện trùng lặp."}
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => onSourceChange("device")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              source === "device"
                ? "bg-orange-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <HardDrive className="h-3.5 w-3.5" /> Thiết bị
          </button>
          <button
            type="button"
            onClick={() => onSourceChange("drive")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              source === "drive"
                ? "bg-orange-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <Cloud className="h-3.5 w-3.5" /> Google Drive
          </button>
          <button
            type="button"
            onClick={() => onSourceChange("saved")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              source === "saved"
                ? "bg-orange-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <Bookmark className="h-3.5 w-3.5" /> Đã lưu
          </button>
        </div>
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

      {source === "saved" ? (
        <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center gap-2 text-slate-800 dark:text-slate-100">
            <Bookmark className="h-5 w-5 text-orange-600" />
            <h3 className="text-base font-bold">Danh sách dataset đã lưu</h3>
          </div>
          {savedItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 px-6 py-10 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
              Chưa có dataset nào trong mục <b>Đã lưu</b>. Hãy quét một dataset rồi bấm nút <b>Lưu</b> ở trang Dataset.
            </div>
          ) : (
            <div className="space-y-3">
              {savedItems.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/50"
                >
                  <div>
                    <p className="text-sm font-bold text-slate-800 dark:text-slate-100">{item.title}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{item.subtitle}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenSaved(item)}
                    className="rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-orange-700"
                  >
                    Mở dataset
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
      <>
      {/* Section 1: Paths */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex items-center gap-2 text-slate-800 dark:text-slate-100">
          {source === "drive" ? (
            <Cloud className="h-5 w-5 text-orange-600" />
          ) : (
            <FolderSearch className="h-5 w-5 text-orange-600" />
          )}
          <h3 className="text-base font-bold">
            {source === "drive" ? "1. Nguồn Google Drive" : "1. Đường dẫn dữ liệu trên thiết bị"}
          </h3>
        </div>

        <div className="grid gap-4">
          {source === "drive" ? (
            <>
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Link thư mục Google Drive (lưu tham chiếu / chia sẻ)
                </span>
                <input
                  type="url"
                  value={driveUrl}
                  onChange={(e) => setDriveUrl(e.target.value)}
                  placeholder="https://drive.google.com/drive/folders/..."
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:bg-slate-900"
                />
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Đường dẫn đã sync trên máy (Google Drive for Desktop — dùng để quét trực tiếp)
                </span>
                <input
                  type="text"
                  value={driveLocalPath}
                  onChange={(e) => setDriveLocalPath(e.target.value)}
                  placeholder="VD: G:\My Drive\datasets\my_yolo_dataset"
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:bg-slate-900"
                />
              </label>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-700 dark:bg-slate-800/60">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    Chưa sync Drive về máy? Copy lệnh chạy nhanh trên Google Colab:
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyColab()}
                    className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {copiedColab ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" /> Đã copy
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> Copy lệnh
                      </>
                    )}
                  </button>
                </div>
                <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-slate-900 p-3 text-[11px] leading-relaxed text-slate-100">
                  {colabSnippet}
                </pre>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              {/* Hidden file inputs */}
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip"
                className="hidden"
                onChange={(e) => void handleZipChange(e.target.files?.[0])}
              />
              <input
                ref={folderInputRef}
                type="file"
                multiple
                webkitdirectory=""
                className="hidden"
                onChange={(e) => handleFolderSelected(e.target.files)}
              />

              {/* Upload / Browse Dropzone */}
              <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-orange-300/80 bg-orange-50/40 px-5 py-7 text-center transition hover:border-orange-500 dark:border-orange-500/40 dark:bg-orange-500/5">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-600 text-white shadow-sm">
                  {uploading ? (
                    <Loader2 className="h-6 w-6 animate-spin" />
                  ) : (
                    <UploadCloud className="h-6 w-6" />
                  )}
                </div>
                <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  {uploading
                    ? "Đang tải lên và giải nén dataset..."
                    : "Tải dataset lên từ máy tính"}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Hỗ trợ nén <b>.zip</b> (tối đa 500 MB) hoặc chọn thư mục Classic / YOLO
                </p>

                <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => zipInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-orange-700 disabled:opacity-50"
                  >
                    <FileArchive className="h-4 w-4" />
                    Tải lên file .zip
                  </button>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => folderInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl border border-orange-300 bg-white px-4 py-2 text-xs font-bold text-orange-700 transition hover:bg-orange-50 disabled:opacity-50 dark:border-orange-500/40 dark:bg-slate-900 dark:text-orange-300 dark:hover:bg-orange-500/10"
                  >
                    <FolderOpen className="h-4 w-4" />
                    Chọn thư mục
                  </button>
                </div>

                {uploadStatus && (
                  <p
                    className={`mt-3 max-w-xl rounded-lg px-3 py-1.5 text-xs font-medium ${
                      uploadStatus.kind === "ok"
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                        : "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300"
                    }`}
                  >
                    {uploadStatus.msg}
                  </p>
                )}
              </div>

              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Hoặc dán đường dẫn thư mục gốc dataset (bắt buộc)
                </span>
                <input
                  type="text"
                  value={root}
                  onChange={(e) => setRoot(e.target.value)}
                  placeholder="VD: K:\datasets\my_yolo_dataset"
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:bg-slate-900"
                />
              </label>
            </div>
          )}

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
            disabled={isScanning || !activeRoot || selectedSplits.length === 0}
            onClick={() => handleRun(false)}
            className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            Chạy xem trước (Dry-run)
          </button>

          <button
            type="button"
            disabled={isScanning || !activeRoot || selectedSplits.length === 0}
            onClick={() => handleRun(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-orange-300 bg-white px-5 py-2.5 text-sm font-bold text-orange-700 transition hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-orange-500/40 dark:bg-slate-900 dark:text-orange-400 dark:hover:bg-orange-500/10"
          >
            <Archive className="h-4 w-4" />
            Áp dụng Quarantine (--apply)
          </button>
        </div>
      </div>
      </>
      )}
    </div>
  );
}
