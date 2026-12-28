import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Copy,
  FileJson,
  FolderOpen,
  GitCompareArrows,
  HardDrive,
  HeartPulse,
  Image as ImageIcon,
  Menu,
  Moon,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { chartUrl, fetchManifest, loadReportFile, restoreManifest, runScan } from "./api";
import DuplicateGroupCard from "./components/DuplicateGroupCard";
import ScanForm from "./components/ScanForm";
import type { CleanReport, ManifestEntry, ScanRequest, ScanSource, TabId } from "./types";

const NAV_ITEMS: { id: TabId; label: string; icon: typeof BarChart3 }[] = [
  { id: "stats", label: "Thống kê", icon: BarChart3 },
  { id: "scan", label: "Quét dataset", icon: FolderOpen },
  { id: "duplicates", label: "Nhóm trùng lặp", icon: GitCompareArrows },
  { id: "conflicts", label: "Xung đột nhãn", icon: AlertTriangle },
  { id: "health", label: "Sức khỏe ảnh", icon: HeartPulse },
  { id: "charts", label: "Biểu đồ", icon: ImageIcon },
  { id: "quarantine", label: "Quarantine", icon: Archive },
];

const HEADER_TABS: TabId[] = ["stats", "scan", "duplicates", "conflicts", "health"];

function StatCard({
  label,
  value,
  icon: Icon,
  accent,
}: {
  label: string;
  value: number | string;
  icon: typeof BarChart3;
  accent: string;
}) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-slate-200/70 bg-white p-5 text-center shadow-sm transition hover:-translate-y-0.5 hover:shadow-md dark:border-slate-800 dark:bg-slate-900">
      <div className={`mb-2 rounded-2xl p-2.5 ${accent}`}>
        <Icon className="h-6 w-6" />
      </div>
      <span className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
        {value}
      </span>
      <span className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
        {label}
      </span>
    </div>
  );
}

export default function App() {
  const [dark, setDark] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [scanMenuOpen, setScanMenuOpen] = useState(false);
  const [headerScanOpen, setHeaderScanOpen] = useState(false);
  const [scanSource, setScanSource] = useState<ScanSource>("device");
  const [tab, setTab] = useState<TabId>("stats");
  const [report, setReport] = useState<CleanReport | null>(null);
  const [reportDir, setReportDir] = useState<string | null>(null);
  const [charts, setCharts] = useState<string[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState("");
  const [toast, setToast] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);

  // Duplicate review filters
  const [dupMethod, setDupMethod] = useState<"all" | "exact" | "near">("all");
  const [dupConflictOnly, setDupConflictOnly] = useState(false);
  const [dupQuery, setDupQuery] = useState("");
  const [dupPage, setDupPage] = useState(1);
  const DUP_PAGE_SIZE = 10;

  // Health filter
  const [healthSeverity, setHealthSeverity] = useState<"all" | "error" | "warning">("all");

  // Modals
  const [loadModalOpen, setLoadModalOpen] = useState(false);
  const [reportPathInput, setReportPathInput] = useState("");
  const [pendingApply, setPendingApply] = useState<ScanRequest | null>(null);
  const [zoom, setZoom] = useState<{ src: string; title: string } | null>(null);

  // Quarantine state
  const [manifestPath, setManifestPath] = useState("");
  const [manifestEntries, setManifestEntries] = useState<ManifestEntry[]>([]);
  const [confirmRestore, setConfirmRestore] = useState(false);

  const showToast = (msg: string, kind: "ok" | "err" = "ok") => {
    setToast({ msg, kind });
    window.setTimeout(() => setToast(null), 3500);
  };

  const removalReasons = useMemo(() => {
    const map: Record<string, string> = {};
    for (const r of report?.removals ?? []) {
      map[r.path] = r.reason ?? "";
    }
    return map;
  }, [report]);

  const filteredGroups = useMemo(() => {
    const groups = report?.groups ?? [];
    const q = dupQuery.trim().toLowerCase();
    return groups.filter((g) => {
      if (dupMethod !== "all" && g.method !== dupMethod) return false;
      if (dupConflictOnly && !g.conflict) return false;
      if (q) {
        const hay = [String(g.group_id), ...g.kept, ...g.removed].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [report, dupMethod, dupConflictOnly, dupQuery]);

  const dupTotalPages = Math.max(1, Math.ceil(filteredGroups.length / DUP_PAGE_SIZE));
  const safeDupPage = Math.min(dupPage, dupTotalPages);
  const pagedGroups = filteredGroups.slice(
    (safeDupPage - 1) * DUP_PAGE_SIZE,
    safeDupPage * DUP_PAGE_SIZE,
  );

  const healthFindings = useMemo(() => {
    const all = report?.health?.findings ?? [];
    if (healthSeverity === "all") return all;
    return all.filter((f) => f.severity === healthSeverity);
  }, [report, healthSeverity]);

  const executeScan = async (payload: ScanRequest) => {
    setIsScanning(true);
    setScanError("");
    try {
      const res = await runScan(payload);
      setReport(res.report);
      setReportDir(res.report_dir);
      setCharts(res.charts);
      setDupPage(1);
      if (res.report.manifest) setManifestPath(res.report.manifest);
      setTab("stats");
      showToast(
        payload.apply ? "Đã áp dụng Quarantine thành công!" : "Hoàn tất quét Dry-run!",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setScanError(msg);
      showToast(`Lỗi khi quét: ${msg}`, "err");
    } finally {
      setIsScanning(false);
    }
  };

  const handleScanSubmit = (payload: ScanRequest) => {
    if (payload.apply) {
      setPendingApply(payload);
    } else {
      void executeScan(payload);
    }
  };

  const handleLoadReport = async () => {
    if (!reportPathInput.trim()) return;
    try {
      const res = await loadReportFile(reportPathInput.trim());
      setReport(res.report);
      setReportDir(res.report_dir);
      setCharts(res.charts);
      setDupPage(1);
      if (res.report.manifest) setManifestPath(res.report.manifest);
      setLoadModalOpen(false);
      setTab("stats");
      showToast("Đã mở file report.json!");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "err");
    }
  };

  const handleLoadManifest = async () => {
    if (!manifestPath.trim()) return;
    try {
      const res = await fetchManifest(manifestPath.trim());
      setManifestPath(res.manifest_path);
      setManifestEntries(res.entries);
      showToast(`Đã đọc ${res.entries.length} mục trong manifest.json`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "err");
    }
  };

  const handleRestoreAll = async () => {
    setConfirmRestore(false);
    try {
      const res = await restoreManifest(manifestPath.trim());
      showToast(
        `Đã khôi phục ${res.restored} file${res.errors.length ? ` (${res.errors.length} lỗi)` : ""}!`,
        res.errors.length ? "err" : "ok",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), "err");
    }
  };

  const badges: Partial<Record<TabId, number>> = report
    ? {
        duplicates: report.duplicate_groups,
        conflicts: report.label_conflicts,
        health: report.health?.counts?.total ?? 0,
      }
    : {};

  const statusBadge = () => {
    if (isScanning) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 px-3 py-1 text-xs font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
          Đang quét...
        </span>
      );
    }
    if (!report) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          Chưa quét dataset
        </span>
      );
    }
    if (report.clean) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5" /> Dataset sạch
        </span>
      );
    }
    const c = report.health?.counts;
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
        <AlertTriangle className="h-3.5 w-3.5" /> {c?.errors ?? 0} lỗi · {c?.warnings ?? 0} cảnh báo
      </span>
    );
  };

  const emptyState = (title: string, subtitle: string) => (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <div className="mb-4 rounded-2xl bg-orange-50 p-4 text-orange-600 dark:bg-orange-500/15 dark:text-orange-400">
        <Sparkles className="h-8 w-8" />
      </div>
      <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={() => setTab("scan")}
          className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-orange-700"
        >
          <FolderOpen className="h-4 w-4" /> Quét dataset ngay
        </button>
        <button
          type="button"
          onClick={() => setLoadModalOpen(true)}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <FileJson className="h-4 w-4" /> Mở report.json có sẵn
        </button>
      </div>
    </div>
  );

  const renderBars = () => {
    if (!report) return null;
    const rows = [
      { label: "Ảnh không đọc được", value: report.images_unreadable?.length ?? 0, color: "bg-red-500" },
      { label: "Nhóm trùng exact (MD5/SHA-256)", value: report.groups_exact, color: "bg-orange-600" },
      { label: "Nhóm trùng near (pHash/dHash)", value: report.groups_near, color: "bg-orange-400" },
      { label: "File chuyển quarantine", value: report.to_quarantine, color: "bg-amber-500" },
      { label: "Nhóm xung đột nhãn", value: report.label_conflicts, color: "bg-rose-600" },
      { label: "Phát hiện health", value: report.health?.counts?.total ?? 0, color: "bg-slate-500" },
    ];
    const maxVal = Math.max(1, ...rows.map((r) => r.value));
    return (
      <div className="space-y-3">
        {rows.map((row, i) => {
          const pct = row.value === 0 ? 1.5 : Math.max(4, (row.value / maxVal) * 100);
          return (
            <div
              key={row.label}
              className="rounded-xl border border-slate-100 bg-slate-50/80 p-3.5 dark:border-slate-800 dark:bg-slate-800/50"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-white ${row.color}`}
                  >
                    {i + 1}
                  </span>
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {row.label}
                  </span>
                </div>
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  {row.value}
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${row.color}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const renderContent = () => {
    if (tab === "scan") {
      return (
        <ScanForm
          isScanning={isScanning}
          error={scanError}
          defaultReportDir={reportDir ?? ""}
          source={scanSource}
          onSourceChange={setScanSource}
          onSubmit={handleScanSubmit}
        />
      );
    }

    if (tab === "stats") {
      if (!report) {
        return (
          <div className="space-y-5">
            <div>
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                Tổng quan VisionCleanse
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Phong cách ViVu App được nâng cấp bằng React + TypeScript + Tailwind CSS.
              </p>
            </div>
            {emptyState(
              "Chưa có dữ liệu báo cáo",
              "Chạy quét Dry-run trên thư mục dataset hoặc mở một file report.json đã xuất trước đó.",
            )}
          </div>
        );
      }

      const diag = report.health?.label_diagnostics;
      const rateTxt =
        diag && diag.empty_label_rate !== null
          ? `${(diag.empty_label_rate * 100).toFixed(1)}%`
          : "—";

      return (
        <div className="space-y-6">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Thống kê tổng quan
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {report.dry_run
                ? "Chế độ Dry-run: chỉ báo cáo, chưa di chuyển file nào."
                : "Chế độ Apply: các file trùng đã được chuyển vào quarantine."}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
            <StatCard
              label="Ảnh đã quét"
              value={report.images_found}
              icon={ImageIcon}
              accent="bg-orange-50 text-orange-600 dark:bg-orange-500/15 dark:text-orange-400"
            />
            <StatCard
              label="Nhóm exact"
              value={report.groups_exact}
              icon={Copy}
              accent="bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400"
            />
            <StatCard
              label="Nhóm near"
              value={report.groups_near}
              icon={GitCompareArrows}
              accent="bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400"
            />
            <StatCard
              label="Quarantine"
              value={report.to_quarantine}
              icon={Archive}
              accent="bg-orange-100 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300"
            />
            <StatCard
              label="Xung đột nhãn"
              value={report.label_conflicts}
              icon={AlertTriangle}
              accent="bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400"
            />
            <StatCard
              label="Lỗi / Cảnh báo"
              value={report.health?.counts?.total ?? 0}
              icon={HeartPulse}
              accent="bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400"
            />
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-orange-600" />
              <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">
                PHÂN BỐ VẤN ĐỀ PHÁT HIỆN
              </h3>
            </div>
            {renderBars()}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 text-sm shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <h4 className="mb-2 font-bold text-slate-800 dark:text-slate-100">Thông tin phiên quét</h4>
              <p className="text-slate-600 dark:text-slate-300">
                Splits đã quét:{" "}
                <span className="font-semibold">
                  {(report.splits_scanned ?? []).join(", ") || "none"}
                </span>
              </p>
              <p className="mt-1 text-slate-600 dark:text-slate-300">
                Quy tắc near:{" "}
                <span className="font-semibold uppercase">{report.near_mode ?? "or"}</span>
              </p>
              {reportDir && (
                <p className="mt-1 break-all text-xs text-slate-500 dark:text-slate-400">
                  Thư mục báo cáo: {reportDir}
                </p>
              )}
            </div>

            {diag && (
              <div className="rounded-2xl border border-slate-200/80 bg-white p-5 text-sm shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <h4 className="mb-2 font-bold text-slate-800 dark:text-slate-100">
                  Chẩn đoán nhãn YOLO
                </h4>
                <p className="text-slate-600 dark:text-slate-300">
                  {diag.label_files} file · {diag.lines_scanned} dòng ·{" "}
                  <span className="font-semibold text-red-600 dark:text-red-400">
                    {diag.malformed_lines} lỗi cú pháp
                  </span>
                </p>
                <p className="mt-1 text-slate-600 dark:text-slate-300">
                  File nhãn rỗng:{" "}
                  <span className="font-semibold">
                    {diag.empty_label_files} ({rateTxt})
                  </span>
                </p>
              </div>
            )}
          </div>
        </div>
      );
    }

    if (tab === "duplicates") {
      if (!report) {
        return emptyState(
          "Chưa có nhóm trùng lặp",
          "Quét dataset hoặc mở report.json để duyệt và so sánh 2 ảnh cạnh nhau.",
        );
      }
      return (
        <div className="space-y-5">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Duyệt nhóm trùng lặp
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Ảnh giữ lại có viền xanh lá, ảnh quarantine có viền cam kèm lý do. Bấm vào ảnh để phóng to.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <select
              value={dupMethod}
              onChange={(e) => {
                setDupMethod(e.target.value as "all" | "exact" | "near");
                setDupPage(1);
              }}
              className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="all">Tất cả phương pháp</option>
              <option value="exact">Exact (MD5/SHA)</option>
              <option value="near">Near (pHash/dHash)</option>
            </select>

            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={dupConflictOnly}
                onChange={(e) => {
                  setDupConflictOnly(e.target.checked);
                  setDupPage(1);
                }}
                className="h-4 w-4 rounded accent-red-600"
              />
              Chỉ xung đột nhãn
            </label>

            <div className="relative min-w-[220px] flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={dupQuery}
                onChange={(e) => {
                  setDupQuery(e.target.value);
                  setDupPage(1);
                }}
                placeholder="Tìm tên file hoặc mã nhóm..."
                className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2 pl-9 pr-3 text-sm outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {filteredGroups.length} nhóm
            </span>
          </div>

          {pagedGroups.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              Không có nhóm trùng lặp nào khớp bộ lọc hiện tại.
            </div>
          ) : (
            <div className="space-y-4">
              {pagedGroups.map((g) => (
                <DuplicateGroupCard
                  key={String(g.group_id)}
                  group={g}
                  removalReasons={removalReasons}
                  onZoom={(src, title) => setZoom({ src, title })}
                />
              ))}
            </div>
          )}

          {dupTotalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                disabled={safeDupPage <= 1}
                onClick={() => setDupPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <ChevronLeft className="h-4 w-4" /> Trang trước
              </button>
              <span className="text-sm font-bold text-slate-700 dark:text-slate-200">
                Trang {safeDupPage} / {dupTotalPages}
              </span>
              <button
                type="button"
                disabled={safeDupPage >= dupTotalPages}
                onClick={() => setDupPage((p) => Math.min(dupTotalPages, p + 1))}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                Trang sau <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      );
    }

    if (tab === "conflicts") {
      if (!report) {
        return emptyState(
          "Chưa có dữ liệu xung đột nhãn",
          "Quét dataset hoặc mở report.json để kiểm tra các nhóm giống nhau nhưng khác class.",
        );
      }
      const conflictGroups = report.groups.filter((g) => g.conflict);
      return (
        <div className="space-y-5">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Xung đột nhãn (Label Conflicts)
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              VisionCleanse giữ nguyên toàn bộ nhóm xung đột để con người rà soát tay, không bao giờ tự xóa.
            </p>
          </div>
          {conflictGroups.length === 0 ? (
            <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
              <CheckCircle2 className="h-6 w-6" />
              <span className="font-semibold">Không phát hiện xung đột nhãn nào!</span>
            </div>
          ) : (
            <div className="space-y-4">
              {conflictGroups.map((g) => (
                <DuplicateGroupCard
                  key={String(g.group_id)}
                  group={g}
                  removalReasons={removalReasons}
                  onZoom={(src, title) => setZoom({ src, title })}
                />
              ))}
            </div>
          )}
        </div>
      );
    }

    if (tab === "health") {
      if (!report) {
        return emptyState(
          "Chưa có dữ liệu sức khỏe ảnh",
          "Quét dataset hoặc mở report.json để xem danh sách file lỗi, ảnh trơn, ảnh quá nhỏ và lỗi nhãn.",
        );
      }
      return (
        <div className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                Sức khỏe ảnh &amp; nhãn YOLO
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Hiển thị {Math.min(healthFindings.length, 200)} / {healthFindings.length} phát hiện.
              </p>
            </div>
            <select
              value={healthSeverity}
              onChange={(e) => setHealthSeverity(e.target.value as "all" | "error" | "warning")}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            >
              <option value="all">Tất cả mức độ</option>
              <option value="error">Error (Lỗi)</option>
              <option value="warning">Warning (Cảnh báo)</option>
            </select>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Mức độ</th>
                  <th className="px-4 py-3">Kiểm tra</th>
                  <th className="px-4 py-3">Đường dẫn</th>
                  <th className="px-4 py-3">Chi tiết</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {healthFindings.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                      Không có phát hiện lỗi/cảnh báo ở bộ lọc này.
                    </td>
                  </tr>
                ) : (
                  healthFindings.slice(0, 200).map((f, i) => (
                    <tr key={`${f.path}-${i}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                            f.severity === "error"
                              ? "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300"
                              : "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                          }`}
                        >
                          {f.severity}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-100">
                        {f.check_label ?? f.check}
                      </td>
                      <td className="px-4 py-3 break-all font-mono text-xs text-slate-600 dark:text-slate-300">
                        {f.path}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                        {f.detail || "—"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (tab === "charts") {
      return (
        <div className="space-y-5">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Thư viện biểu đồ
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {reportDir ? `Nguồn: ${reportDir}/charts` : "Bật tùy chọn --charts khi quét để xem biểu đồ PNG."}
            </p>
          </div>
          {charts.length === 0 ? (
            emptyState(
              "Chưa có biểu đồ PNG",
              "Chạy quét kèm tùy chọn 'Xuất biểu đồ PNG (--charts)' hoặc mở report.json có sẵn thư mục charts.",
            )
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {charts.map((name) => {
                const src = chartUrl(name, reportDir);
                return (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setZoom({ src, title: name })}
                    className="group overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-3 text-left shadow-sm transition hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
                  >
                    <img
                      src={src}
                      alt={name}
                      loading="lazy"
                      className="h-52 w-full rounded-xl bg-slate-50 object-contain transition group-hover:scale-[1.02] dark:bg-slate-800"
                    />
                    <p className="mt-2 truncate text-xs font-bold text-slate-700 dark:text-slate-200">
                      {name.replace(/\.png$/i, "")}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    // quarantine tab
    return (
      <div className="space-y-5">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Quarantine &amp; Hoàn tác (Undo)
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Đọc manifest.json để xem danh sách file đã chuyển và khôi phục toàn bộ về vị trí gốc.
          </p>
        </div>

        <div className="flex flex-wrap gap-3 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <input
            type="text"
            value={manifestPath}
            onChange={(e) => setManifestPath(e.target.value)}
            placeholder="Đường dẫn tới manifest.json trong thư mục quarantine..."
            className="min-w-[260px] flex-1 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-sm outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <button
            type="button"
            onClick={() => void handleLoadManifest()}
            className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600"
          >
            Đọc manifest
          </button>
          <button
            type="button"
            disabled={manifestEntries.length === 0}
            onClick={() => setConfirmRestore(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-orange-700 disabled:opacity-40"
          >
            <RotateCcw className="h-4 w-4" /> Khôi phục toàn bộ
          </button>
        </div>

        {manifestEntries.length > 0 && (
          <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h3 className="mb-3 text-sm font-bold text-slate-800 dark:text-slate-100">
              {manifestEntries.length} mục trong manifest
            </h3>
            <ul className="divide-y divide-slate-100 text-xs dark:divide-slate-800">
              {manifestEntries.slice(0, 60).map((e, idx) => (
                <li key={idx} className="py-2.5">
                  <p className="font-semibold text-slate-800 dark:text-slate-100">
                    {e.image ?? e.quarantined_to}
                  </p>
                  <p className="text-slate-500 dark:text-slate-400">
                    Lý do: {e.reason ?? "—"}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={dark ? "dark" : ""}>
      <div className="flex min-h-screen flex-col bg-[#F4F5F7] text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
        {/* Top Header Bar (ViVu App style) */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-5 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSidebarOpen((open) => !open)}
              title={sidebarOpen ? "Thu gọn thanh bên" : "Mở rộng thanh bên"}
              aria-label={sidebarOpen ? "Thu gọn thanh bên" : "Mở rộng thanh bên"}
              className="hidden h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 md:inline-flex dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setTab("stats")}
              className="flex items-center gap-2.5 text-left"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-600 text-white shadow-sm">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <div className="text-base font-extrabold leading-tight text-orange-600 dark:text-orange-400">
                  VisionCleanse
                </div>
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Làm sạch dataset CV
                </div>
              </div>
            </button>
          </div>

          <nav className="hidden items-center gap-1 lg:flex">
            {HEADER_TABS.map((id) => {
              const item = NAV_ITEMS.find((n) => n.id === id)!;
              const Icon = item.icon;
              const active = tab === id;
              if (id === "scan") {
                return (
                  <div key={id} className="relative">
                    <button
                      type="button"
                      onClick={() => setHeaderScanOpen((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm transition ${
                        active
                          ? "bg-orange-50 font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300"
                          : "font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      {item.label}
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform ${
                          headerScanOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                    {headerScanOpen && (
                      <div className="absolute left-0 top-full z-40 mt-2 w-56 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                        <button
                          type="button"
                          onClick={() => {
                            setScanSource("device");
                            setTab("scan");
                            setHeaderScanOpen(false);
                            setScanMenuOpen(true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-slate-700 transition hover:bg-orange-50 hover:text-orange-700 dark:text-slate-200 dark:hover:bg-orange-500/15 dark:hover:text-orange-300"
                        >
                          <HardDrive className="h-4 w-4 shrink-0" />
                          Import từ thiết bị
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setScanSource("drive");
                            setTab("scan");
                            setHeaderScanOpen(false);
                            setScanMenuOpen(true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-slate-700 transition hover:bg-orange-50 hover:text-orange-700 dark:text-slate-200 dark:hover:bg-orange-500/15 dark:hover:text-orange-300"
                        >
                          <Cloud className="h-4 w-4 shrink-0" />
                          Import từ Google Drive
                        </button>
                      </div>
                    )}
                  </div>
                );
              }
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setHeaderScanOpen(false);
                    setTab(id);
                  }}
                  className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm transition ${
                    active
                      ? "bg-orange-50 font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300"
                      : "font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <div className="hidden sm:block">{statusBadge()}</div>
            <button
              type="button"
              onClick={() => setLoadModalOpen(true)}
              title="Mở report.json có sẵn"
              className="rounded-xl p-2 text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <FileJson className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              title="Đổi giao diện Sáng / Tối"
              className="rounded-xl p-2 text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {dark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>
          </div>
        </header>

        {/* Body: Sidebar + Content */}
        <div className="flex flex-1">
          <aside
            className={`hidden shrink-0 flex-col border-r border-slate-200 bg-white transition-all duration-200 dark:border-slate-800 dark:bg-slate-900 md:flex ${
              sidebarOpen ? "w-64 p-4" : "w-[72px] p-2.5"
            }`}
          >
            {sidebarOpen && (
              <p className="mb-2 px-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Hệ thống làm sạch
              </p>
            )}
            <div className="space-y-1">
              {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                const active = tab === id;
                const badge = badges[id];
                if (id === "scan") {
                  return (
                    <div key={id} className="space-y-1">
                      <button
                        type="button"
                        title={sidebarOpen ? undefined : label}
                        onClick={() => {
                          if (!sidebarOpen) {
                            setSidebarOpen(true);
                            setScanMenuOpen(true);
                          } else {
                            setScanMenuOpen((open) => !open);
                          }
                        }}
                        className={`flex w-full items-center rounded-xl py-2.5 text-sm transition ${
                          sidebarOpen ? "gap-3 px-3.5" : "justify-center px-2"
                        } ${
                          active
                            ? "bg-orange-50 font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300"
                            : "font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                        }`}
                      >
                        <Icon className="h-5 w-5 shrink-0" />
                        {sidebarOpen && (
                          <>
                            <span className="flex-1 text-left">{label}</span>
                            <ChevronDown
                              className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                                scanMenuOpen ? "rotate-180" : ""
                              }`}
                            />
                          </>
                        )}
                      </button>

                      {sidebarOpen && scanMenuOpen && (
                        <div className="ml-5 space-y-1 border-l-2 border-slate-100 pl-3 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={() => {
                              setScanSource("device");
                              setTab("scan");
                            }}
                            className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs transition ${
                              active && scanSource === "device"
                                ? "bg-orange-100/70 font-bold text-orange-700 dark:bg-orange-500/20 dark:text-orange-300"
                                : "font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                            }`}
                          >
                            <HardDrive className="h-4 w-4 shrink-0" />
                            <span>Import từ thiết bị</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setScanSource("drive");
                              setTab("scan");
                            }}
                            className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs transition ${
                              active && scanSource === "drive"
                                ? "bg-orange-100/70 font-bold text-orange-700 dark:bg-orange-500/20 dark:text-orange-300"
                                : "font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                            }`}
                          >
                            <Cloud className="h-4 w-4 shrink-0" />
                            <span>Import từ Drive</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                }
                return (
                  <button
                    key={id}
                    type="button"
                    title={sidebarOpen ? undefined : label}
                    onClick={() => setTab(id)}
                    className={`flex w-full items-center rounded-xl py-2.5 text-sm transition ${
                      sidebarOpen ? "gap-3 px-3.5" : "justify-center px-2"
                    } ${
                      active
                        ? "bg-orange-50 font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300"
                        : "font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                    }`}
                  >
                    <Icon className="h-5 w-5 shrink-0" />
                    {sidebarOpen && (
                      <>
                        <span className="flex-1 text-left">{label}</span>
                        {badge !== undefined && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              active
                                ? "bg-orange-200/70 text-orange-900 dark:bg-orange-500/30 dark:text-orange-100"
                                : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            }`}
                          >
                            {badge}
                          </span>
                        )}
                      </>
                    )}
                  </button>
                );
              })}
            </div>

            {sidebarOpen && (
              <div className="mt-auto rounded-2xl border border-slate-100 bg-slate-50 p-3.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                <div className="mb-1 flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" /> An toàn mặc định
                </div>
                Luôn chạy Dry-run trước. Khi Apply, file trùng được chuyển vào quarantine kèm manifest.json.
              </div>
            )}
          </aside>

          <main className="min-w-0 flex-1 p-5 sm:p-7">
            <div className="mx-auto max-w-6xl">{renderContent()}</div>
          </main>
        </div>

        {/* Toast */}
        {toast && (
          <div
            className={`fixed bottom-5 right-5 z-50 rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-lg ${
              toast.kind === "ok" ? "bg-emerald-600" : "bg-red-600"
            }`}
          >
            {toast.msg}
          </div>
        )}

        {/* Modal: Load report.json */}
        {loadModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
            <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-lg font-bold">Mở báo cáo report.json</h3>
                <button type="button" onClick={() => setLoadModalOpen(false)}>
                  <X className="h-5 w-5 text-slate-500" />
                </button>
              </div>
              <input
                type="text"
                value={reportPathInput}
                onChange={(e) => setReportPathInput(e.target.value)}
                placeholder="VD: K:\...\vision_cleanse_report\report.json"
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setLoadModalOpen(false)}
                  className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => void handleLoadReport()}
                  className="rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700"
                >
                  Mở báo cáo
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal: Confirm Apply Quarantine */}
        {pendingApply && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Xác nhận áp dụng Quarantine?
              </h3>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                Các file bị xác định là trùng lặp (và file nhãn YOLO tương ứng nếu có) sẽ được
                chuyển vào thư mục quarantine kèm manifest.json (không xóa cứng).
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingApply(null)}
                  className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const req = pendingApply;
                    setPendingApply(null);
                    void executeScan(req);
                  }}
                  className="rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-700"
                >
                  Đồng ý chuyển
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal: Confirm Restore */}
        {confirmRestore && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900">
              <h3 className="text-lg font-bold">Khôi phục toàn bộ quarantine?</h3>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                Tất cả file trong manifest.json sẽ được chuyển ngược về vị trí gốc.
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmRestore(false)}
                  className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => void handleRestoreAll()}
                  className="rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white hover:bg-orange-700"
                >
                  Khôi phục ngay
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal: Image Zoom Lightbox */}
        {zoom && (
          <div
            className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/80 p-6 backdrop-blur-xs"
            onClick={() => setZoom(null)}
          >
            <div className="mb-3 flex w-full max-w-4xl items-center justify-between text-white">
              <span className="truncate text-sm font-semibold">{zoom.title}</span>
              <button
                type="button"
                onClick={() => setZoom(null)}
                className="rounded-lg bg-white/10 p-1.5 hover:bg-white/20"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <img
              src={zoom.src}
              alt={zoom.title}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[80vh] max-w-4xl rounded-2xl bg-slate-900 object-contain shadow-2xl"
            />
          </div>
        )}
      </div>
    </div>
  );
}
