import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  FileArchive,
  FileJson,
  FolderTree,
  HardDrive,
  Loader2,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  UploadCloud,
  Zap,
} from "lucide-react";
import { uploadCocoJson, uploadDatasetZip, type CleaningPreset } from "../api";
import type { ScanRequest, ScanSource } from "../types";

export interface SavedDatasetOption {
  id: string;
  title: string;
  subtitle: string;
  reportPath?: string;
}

type PresetMode = "safe" | "balanced" | "strict";

interface Props {
  isScanning: boolean;
  error: string;
  defaultReportDir: string;
  defaultLang?: "vi" | "en" | "zh";
  appliedPreset?: CleaningPreset | null;
  source: ScanSource;
  savedItems: SavedDatasetOption[];
  onSourceChange: (source: ScanSource) => void;
  onOpenSaved: (item: SavedDatasetOption) => void;
  onSubmit: (payload: ScanRequest) => void;
}

const PRESETS: Record<
  PresetMode,
  {
    label: string;
    note: string;
    phash: number;
    dhash: number;
    nearMode: "or" | "and";
    hashAlgo: "md5" | "sha256";
    icon: typeof ShieldCheck;
  }
> = {
  safe: {
    label: "An toàn",
    note: "Chỉ lọc trùng tuyệt đối",
    phash: 0,
    dhash: 0,
    nearMode: "and",
    hashAlgo: "sha256",
    icon: ShieldCheck,
  },
  balanced: {
    label: "Cân bằng",
    note: "Khuyên dùng mặc định",
    phash: 10,
    dhash: 10,
    nearMode: "or",
    hashAlgo: "md5",
    icon: Sparkles,
  },
  strict: {
    label: "Chặt",
    note: "Lọc mạnh ảnh gần giống",
    phash: 14,
    dhash: 14,
    nearMode: "or",
    hashAlgo: "md5",
    icon: Zap,
  },
};

export default function ScanForm({
  isScanning,
  error,
  defaultReportDir,
  defaultLang = "vi",
  appliedPreset = null,
  source,
  savedItems,
  onSourceChange,
  onOpenSaved,
  onSubmit,
}: Props) {
  const [root, setRoot] = useState("");
  const [uploadedName, setUploadedName] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);
  const [cocoFileName, setCocoFileName] = useState("");
  const [cocoPath, setCocoPath] = useState<string>("");
  const [uploadingCoco, setUploadingCoco] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [preset, setPreset] = useState<PresetMode>("balanced");

  const zipInputRef = useRef<HTMLInputElement>(null);
  const cocoInputRef = useRef<HTMLInputElement>(null);

  const [driveUrl, setDriveUrl] = useState("");
  const [driveLocalPath, setDriveLocalPath] = useState("");
  const [copiedColab, setCopiedColab] = useState(false);

  const [splits, setSplits] = useState<Record<string, boolean>>({
    train: true,
    val: true,
    test: true,
  });
  const [phash, setPhash] = useState(PRESETS.balanced.phash);
  const [dhash, setDhash] = useState(PRESETS.balanced.dhash);
  const [nearMode, setNearMode] = useState<"or" | "and">(PRESETS.balanced.nearMode);
  const [hashAlgo, setHashAlgo] = useState<"md5" | "sha256">(PRESETS.balanced.hashAlgo);
  const [lang, setLang] = useState<"vi" | "en" | "zh">(defaultLang);
  const [minSize, setMinSize] = useState(32);
  const [yolo, setYolo] = useState(false);
  const [charts, setCharts] = useState(false);

  useEffect(() => {
    if (!appliedPreset) return;
    setPhash(appliedPreset.phash_threshold);
    setDhash(appliedPreset.dhash_threshold);
    setNearMode(appliedPreset.near_mode);
    setHashAlgo(appliedPreset.hash_algo);
    setMinSize(appliedPreset.min_size);
    setYolo(appliedPreset.yolo);
    setCharts(appliedPreset.charts);
    setShowAdvanced(true);
  }, [appliedPreset]);

  const selectedSplits = Object.entries(splits)
    .filter(([, on]) => on)
    .map(([name]) => name);

  const activeRoot = source === "drive" ? driveLocalPath.trim() : root.trim();

  const applyPreset = (mode: PresetMode) => {
    setPreset(mode);
    const p = PRESETS[mode];
    setPhash(p.phash);
    setDhash(p.dhash);
    setNearMode(p.nearMode);
    setHashAlgo(p.hashAlgo);
  };

  const driveFolderComment = driveUrl.trim() ? `# Nguồn Drive: ${driveUrl.trim()}\n` : "";
  const colabSnippet = `${driveFolderComment}# Chạy trên Google Colab với Google Drive
!pip install -q vision-cleanse[charts]
from google.colab import drive
drive.mount('/content/drive')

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
      setUploadedName(`${res.filename} (${res.files_extracted} file)`);
      setUploadStatus({
        msg: `Đã tải lên "${res.filename}" — giải nén an toàn ${res.files_extracted} file. Sẵn sàng phân tích.`,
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

  const handleCocoChange = async (file: File | undefined) => {
    if (!file) return;
    setUploadingCoco(true);
    setUploadStatus(null);
    try {
      const res = await uploadCocoJson(file);
      setCocoFileName(`${res.filename} (${res.images_count} ảnh)`);
      setCocoPath(res.path);
      setUploadStatus({
        msg: `Đã đính kèm nhãn COCO "${res.filename}" (${res.images_count} mục ảnh).`,
        kind: "ok",
      });
    } catch (err) {
      setCocoFileName("");
      setCocoPath("");
      setUploadStatus({
        msg: err instanceof Error ? err.message : "Tải lên tệp COCO .json thất bại.",
        kind: "err",
      });
    } finally {
      setUploadingCoco(false);
      if (cocoInputRef.current) cocoInputRef.current.value = "";
    }
  };

  const handleRunPreview = () => {
    if (!activeRoot || selectedSplits.length === 0) return;
    onSubmit({
      root: activeRoot,
      splits: selectedSplits,
      phash_threshold: phash,
      dhash_threshold: dhash,
      hash_algo: hashAlgo,
      near_mode: nearMode,
      apply: false,
      report_dir: defaultReportDir.trim() || undefined,
      coco_path: cocoPath || undefined,
      lang,
      min_size: minSize,
      yolo,
      charts,
    });
  };

  const scanSteps = [
    "Giải nén & kiểm tra",
    "Quét trùng lặp",
    "Kiểm tra nhãn & rò rỉ",
    "Tổng hợp báo cáo",
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {source === "drive"
            ? "Import từ Google Drive"
            : source === "saved"
              ? "Import từ đã lưu"
              : "Tải lên & Làm sạch dataset"}
        </h2>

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

      {/* Step-by-step progress indicator when scanning */}
      {isScanning && (
        <div className="rounded-2xl border border-orange-200 bg-orange-50 p-5 text-orange-900 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-200">
          <div className="mb-3 flex items-center gap-2.5">
            <Loader2 className="h-5 w-5 animate-spin text-orange-600" />
            <span className="text-sm font-bold">Đang phân tích dataset...</span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {scanSteps.map((step, i) => (
              <div
                key={step}
                className={`rounded-xl px-3 py-2 text-xs font-semibold ${
                  i === 1
                    ? "bg-orange-600 text-white shadow-xs"
                    : i === 0
                      ? "bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-200"
                      : "bg-white/70 text-slate-500 dark:bg-slate-900/50 dark:text-slate-400"
                }`}
              >
                {i + 1}. {step}
              </div>
            ))}
          </div>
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
              Chưa có dataset nào trong mục <b>Đã lưu</b>.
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
          {/* Layer 1: Upload & Pre-flight Validation (NO raw local Windows path inputs) */}
          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-slate-800 dark:text-slate-100">
                {source === "drive" ? (
                  <Cloud className="h-5 w-5 text-orange-600" />
                ) : (
                  <UploadCloud className="h-5 w-5 text-orange-600" />
                )}
                <h3 className="text-base font-bold">
                  {source === "drive" ? "1. Nguồn Google Drive" : "1. Tải dataset lên"}
                </h3>
              </div>
              {source === "device" && (
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                  File tạm tự dọn sau 24 giờ
                </span>
              )}
            </div>

            {source === "drive" ? (
              <div className="grid gap-4">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Link thư mục Google Drive
                  </span>
                  <input
                    type="url"
                    value={driveUrl}
                    onChange={(e) => setDriveUrl(e.target.value)}
                    placeholder="https://drive.google.com/drive/folders/..."
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 outline-none transition focus:border-orange-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </label>

                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Thư mục đồng bộ trên máy (chỉ dùng khi chạy cục bộ)
                  </span>
                  <input
                    type="text"
                    value={driveLocalPath}
                    onChange={(e) => setDriveLocalPath(e.target.value)}
                    placeholder="VD: G:\My Drive\datasets\my_yolo_dataset"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-900 outline-none transition focus:border-orange-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </label>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                      Lệnh chạy trên Google Colab
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyColab()}
                      className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700"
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
              </div>
            ) : (
              <div className="space-y-4">
                <input
                  ref={zipInputRef}
                  type="file"
                  accept=".zip"
                  className="hidden"
                  onChange={(e) => void handleZipChange(e.target.files?.[0])}
                />
                <input
                  ref={cocoInputRef}
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => void handleCocoChange(e.target.files?.[0])}
                />

                {/* Zip Upload Dropzone */}
                <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-orange-300/80 bg-orange-50/40 px-5 py-8 text-center transition hover:border-orange-500 dark:border-orange-500/40 dark:bg-orange-500/5">
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-600 text-white shadow-sm">
                    {uploading ? (
                      <Loader2 className="h-6 w-6 animate-spin" />
                    ) : (
                      <UploadCloud className="h-6 w-6" />
                    )}
                  </div>
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                    {uploading
                      ? "Đang tải lên và giải nén an toàn..."
                      : uploadedName
                        ? `Đã chọn: ${uploadedName}`
                        : "Kéo thả hoặc tải lên file nén .zip"}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Hỗ trợ Classic / YOLO · Tự động quét file nhãn JSON bên trong (tối đa 500 MB)
                  </p>

                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => zipInputRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-orange-700 disabled:opacity-50"
                    >
                      <FileArchive className="h-4 w-4" />
                      {uploadedName ? "Chọn file .zip khác" : "Tải lên file .zip"}
                    </button>
                    <button
                      type="button"
                      disabled={uploadingCoco}
                      onClick={() => cocoInputRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:border-orange-300 hover:text-orange-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      {uploadingCoco ? (
                        <Loader2 className="h-4 w-4 animate-spin text-orange-600" />
                      ) : (
                        <FileJson className="h-4 w-4 text-orange-600" />
                      )}
                      {uploadingCoco
                        ? "Đang tải nhãn COCO..."
                        : cocoFileName
                          ? cocoFileName
                          : "Đính kèm COCO .json (tùy chọn)"}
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

                {/* Collapsible structure guide */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/40">
                  <button
                    type="button"
                    onClick={() => setShowGuide((v) => !v)}
                    className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200"
                  >
                    <span className="inline-flex items-center gap-2">
                      <FolderTree className="h-4 w-4 text-orange-600" />
                      Cấu trúc thư mục .zip hợp lệ (Classic / YOLO)
                    </span>
                    {showGuide ? (
                      <ChevronDown className="h-4 w-4 text-slate-400" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    )}
                  </button>
                  {showGuide && (
                    <div className="grid gap-3 border-t border-slate-200 p-4 text-[11px] font-mono text-slate-600 dark:border-slate-700 dark:text-slate-300 sm:grid-cols-2">
                      <pre className="rounded-lg bg-white p-3 dark:bg-slate-900">{`Classic:
dataset.zip
├── train/ (class_a/, class_b/)
├── val/
└── test/`}</pre>
                      <pre className="rounded-lg bg-white p-3 dark:bg-slate-900">{`YOLO:
dataset.zip
├── data.yaml
├── images/
│   ├── train/
│   ├── val/
│   └── test/  (tùy chọn)
└── labels/
    ├── train/
    ├── val/
    └── test/  (tùy chọn)`}</pre>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Layer 2: Progressive Disclosure (Presets upfront, Advanced collapsed) */}
          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center gap-2 text-slate-800 dark:text-slate-100">
              <SlidersHorizontal className="h-5 w-5 text-orange-600" />
              <h3 className="text-base font-bold">2. Chế độ làm sạch</h3>
            </div>

            <div className="mb-5 grid gap-3 sm:grid-cols-3">
              {(Object.entries(PRESETS) as [PresetMode, (typeof PRESETS)[PresetMode]][]).map(
                ([key, item]) => {
                  const Icon = item.icon;
                  const active = preset === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => applyPreset(key)}
                      className={`flex items-start gap-3 rounded-xl border p-4 text-left transition ${
                        active
                          ? "border-orange-500 bg-orange-50 shadow-xs dark:border-orange-500 dark:bg-orange-500/15"
                          : "border-slate-200 bg-white hover:border-orange-300 dark:border-slate-700 dark:bg-slate-900"
                      }`}
                    >
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                          active
                            ? "bg-orange-600 text-white"
                            : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <div>
                        <p className="text-sm font-bold text-slate-900 dark:text-white">
                          {item.label}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {item.note}
                        </p>
                      </div>
                    </button>
                  );
                },
              )}
            </div>

            {/* Collapsible Advanced Settings */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-800/40">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200"
              >
                <span>Cài đặt nâng cao</span>
                {showAdvanced ? (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                )}
              </button>

              {showAdvanced && (
                <div className="space-y-5 border-t border-slate-200 p-4 dark:border-slate-700">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Tập dữ liệu:
                    </span>
                    {(["train", "val", "test"] as const).map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => setSplits((prev) => ({ ...prev, [sp]: !prev[sp] }))}
                        className={`rounded-full px-4 py-1.5 text-xs font-bold transition ${
                          splits[sp]
                            ? "bg-orange-600 text-white shadow-sm"
                            : "bg-white text-slate-600 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                        }`}
                      >
                        {sp}
                      </button>
                    ))}
                  </div>

                  <div className="grid gap-6 md:grid-cols-2">
                    <div>
                      <div className="mb-2 flex justify-between text-xs font-semibold">
                        <span className="text-slate-700 dark:text-slate-200">
                          Độ nhạy pHash (Hamming)
                        </span>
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
                        <span className="text-slate-700 dark:text-slate-200">
                          Độ nhạy dHash (Hamming)
                        </span>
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

                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="block">
                      <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Quy tắc ghép cặp
                      </span>
                      <select
                        value={nearMode}
                        onChange={(e) => setNearMode(e.target.value as "or" | "and")}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      >
                        <option value="or">OR (mặc định)</option>
                        <option value="and">AND (chặt hơn)</option>
                      </select>
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Thuật toán trùng tuyệt đối
                      </span>
                      <select
                        value={hashAlgo}
                        onChange={(e) => setHashAlgo(e.target.value as "md5" | "sha256")}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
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
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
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
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap gap-6">
                    <label className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={yolo}
                        onChange={(e) => setYolo(e.target.checked)}
                        className="h-4 w-4 rounded accent-orange-600"
                      />
                      Kiểm tra nhãn YOLO
                    </label>
                    <label className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={charts}
                        onChange={(e) => setCharts(e.target.checked)}
                        className="h-4 w-4 rounded accent-orange-600"
                      />
                      Tạo biểu đồ thống kê PNG
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* Safe Workflow: ONLY Preview (Dry-run) on config screen */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5 dark:border-slate-800">
              <button
                type="button"
                disabled={isScanning || !activeRoot || selectedSplits.length === 0}
                onClick={handleRunPreview}
                className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                Bắt đầu phân tích (Xem trước)
              </button>
              <span className="text-xs text-slate-400">
                Bước cách ly chỉ mở sau khi bạn xem kết quả trùng lặp.
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
