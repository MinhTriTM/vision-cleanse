import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  BarChart3,
  Bell,
  Bookmark,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Copy,
  Database,
  Download,
  FileJson,
  FileText,
  FolderOpen,
  GitCompareArrows,
  HardDrive,
  HeartPulse,
  Home,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  LogOut,
  Menu,
  Moon,
  RotateCcw,
  Search,
  Settings,
  Sun,
  UploadCloud,
  User,
  Users,
  X,
} from "lucide-react";
import {
  chartUrl,
  downloadExportFile,
  fetchCleaningPresets,
  fetchCurrentUser,
  fetchManifest,
  fetchMyDatasets,
  fetchNotifications,
  fetchSavedDatasets,
  fetchSavedPosts,
  fetchScanHistory,
  fetchScanJob,
  fetchUserSettings,
  loadReportFile,
  logoutAccount,
  markAllNotificationsRead,
  markNotificationRead,
  removeDatasetBookmark,
  restoreManifest,
  saveDatasetBookmark,
  searchDatasetsAndUsers,
  startScanJob,
  subscribeScanJobEvents,
  unsavePost,
  updateDatasetVisibility,
  updateUserSettings,
  type CleaningPreset,
  type CommunityPost,
  type NotificationItem,
  type ScanHistoryItem,
  type ScanJobStatus,
  type SearchResultResponse,
} from "./api";
import AuthView from "./components/AuthView";
import CommunityPostsView from "./components/CommunityPostsView";
import DatasetCard from "./components/DatasetCard";
import DuplicateGroupCard from "./components/DuplicateGroupCard";
import HomeView from "./components/HomeView";
import ImageGalleryView from "./components/ImageGalleryView";
import InfiniteCommunityFeed from "./components/InfiniteCommunityFeed";
import LandingView from "./components/LandingView";
import ProfileView from "./components/ProfileView";
import ScanForm from "./components/ScanForm";
import SearchResultsView from "./components/SearchResultsView";
import ShareDatasetModal from "./components/ShareDatasetModal";
import TermsModal from "./components/TermsModal";
import type {
  AuthResponse,
  AuthUser,
  CleanReport,
  DatasetCardData,
  ManifestEntry,
  ScanRequest,
  ScanSource,
  SidebarSection,
  TabId,
} from "./types";

const TOKEN_STORAGE_KEY = "vc_auth_token";

const SIDEBAR_ITEMS: { id: SidebarSection; label: string; icon: typeof User }[] = [
  { id: "profile", label: "Profile", icon: User },
  { id: "upload", label: "Upload dataset", icon: UploadCloud },
  { id: "dataset", label: "Dataset", icon: Database },
  { id: "yourwork", label: "Your Work", icon: Briefcase },
  { id: "community", label: "Cộng đồng", icon: Users },
  { id: "settings", label: "Cài đặt", icon: Settings },
  { id: "saved", label: "Đã lưu", icon: Bookmark },
];

const DATASET_SUBTABS: { id: Exclude<TabId, "scan">; label: string; icon: typeof BarChart3 }[] = [
  { id: "stats", label: "Thống kê", icon: BarChart3 },
  { id: "gallery", label: "Thư viện ảnh", icon: LayoutGrid },
  { id: "duplicates", label: "Nhóm trùng lặp", icon: GitCompareArrows },
  { id: "conflicts", label: "Xung đột nhãn", icon: AlertTriangle },
  { id: "health", label: "Sức khỏe ảnh", icon: HeartPulse },
  { id: "charts", label: "Biểu đồ", icon: ImageIcon },
  { id: "quarantine", label: "Quarantine", icon: Archive },
];

interface BackgroundJob {
  id: string;
  name: string;
  mode: "preview" | "apply";
  status: "running" | "done" | "error";
  progress?: number;
  stage?: string;
  detail?: string;
  startedAt: string;
  finishedAt?: string;
  images?: number;
  duplicateGroups?: number;
  reportPath?: string;
  reportDir?: string;
  report?: CleanReport;
  charts?: string[];
  error?: string;
}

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
  const readInitialToken = () =>
    localStorage.getItem(TOKEN_STORAGE_KEY) ?? sessionStorage.getItem(TOKEN_STORAGE_KEY) ?? "";
  const [authToken, setAuthToken] = useState<string>(readInitialToken);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(() => Boolean(readInitialToken()));
  const [authModalMode, setAuthModalMode] = useState<"login" | "register" | null>(null);
  const [publicLang, setPublicLang] = useState<"vi" | "en">(() =>
    localStorage.getItem("vc_public_lang") === "en" ? "en" : "vi",
  );
  const handlePublicLangChange = (next: "vi" | "en") => {
    localStorage.setItem("vc_public_lang", next);
    setPublicLang(next);
  };
  const [dark, setDark] = useState<boolean>(() => localStorage.getItem("vc_dark_mode") === "1");

  useEffect(() => {
    localStorage.setItem("vc_dark_mode", dark ? "1" : "0");
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  useEffect(() => {
    if (!authToken) {
      setAuthUser(null);
      setAuthChecking(false);
      return;
    }
    let active = true;
    fetchCurrentUser(authToken)
      .then((u) => {
        if (active) setAuthUser(u);
      })
      .catch(() => {
        if (!active) return;
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        sessionStorage.removeItem(TOKEN_STORAGE_KEY);
        setAuthToken("");
        setAuthUser(null);
      })
      .finally(() => {
        if (active) setAuthChecking(false);
      });
    return () => {
      active = false;
    };
  }, [authToken]);

  const handleAuthenticated = (auth: AuthResponse, rememberMe = true) => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    if (rememberMe) {
      localStorage.setItem(TOKEN_STORAGE_KEY, auth.token);
    } else {
      sessionStorage.setItem(TOKEN_STORAGE_KEY, auth.token);
    }
    setAuthToken(auth.token);
    setAuthUser(auth.user);
    setAuthModalMode(null);
    setSection("home");
    showToast(`Chào mừng ${auth.user.display_name}!`);
  };

  const handleLogout = () => {
    const token = authToken;
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    setAuthToken("");
    setAuthUser(null);
    setNotifications([]);
    setUnreadNotifCount(0);
    setSavedPosts([]);
    setSection("home");
    if (token) void logoutAccount(token).catch(() => {});
    showToast("Đã đăng xuất.");
  };

  const requireAuth = (action?: () => void) => {
    if (!authUser) {
      showToast("Vui lòng đăng nhập để thực hiện thao tác thêm / sửa / xóa.", "err");
      setAuthModalMode("login");
      return;
    }
    action?.();
  };
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [termsOpen, setTermsOpen] = useState(false);
  const [section, setSection] = useState<SidebarSection>("home");
  const [datasetView, setDatasetView] = useState<"mine" | "analysis">("mine");
  const [communityTab, setCommunityTab] = useState<"datasets" | "posts">("datasets");
  const [myDatasetQuery, setMyDatasetQuery] = useState("");
  const [myDatasetFormat, setMyDatasetFormat] = useState("all");
  const [scanMenuOpen, setScanMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [headerSearch, setHeaderSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResultResponse>({
    datasets: [],
    users: [],
  });
  const [scanSource, setScanSource] = useState<ScanSource>("device");

  useEffect(() => {
    const q = headerSearch.trim();
    if (!q) {
      setSearchResults({ datasets: [], users: [] });
      return;
    }
    const timer = window.setTimeout(() => {
      searchDatasetsAndUsers(q)
        .then((res) => setSearchResults(res))
        .catch(() => setSearchResults({ datasets: [], users: [] }));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [headerSearch]);
  const [tab, setTab] = useState<TabId>("stats");
  const [defaultLang, setDefaultLang] = useState<"vi" | "en" | "zh">(() => {
    const saved = localStorage.getItem("vc_default_lang");
    return saved === "en" || saved === "zh" ? saved : "vi";
  });
  const handleDefaultLangChange = (next: "vi" | "en" | "zh") => {
    localStorage.setItem("vc_default_lang", next);
    setDefaultLang(next);
  };
  const [defaultDryRun, setDefaultDryRun] = useState(true);
  const [lastScanRequest, setLastScanRequest] = useState<ScanRequest | null>(null);
  const [scanHistory, setScanHistory] = useState<ScanHistoryItem[]>([]);
  const [cleaningPresets, setCleaningPresets] = useState<CleaningPreset[]>([]);
  const [appliedPreset, setAppliedPreset] = useState<CleaningPreset | null>(null);
  const [viewedUser, setViewedUser] = useState<AuthUser | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const toastTimerRef = useRef<number | null>(null);
  const jobCleanupsRef = useRef<Array<() => void>>([]);
  useEffect(() => {
    return () => {
      for (const stop of jobCleanupsRef.current) stop();
      jobCleanupsRef.current = [];
    };
  }, []);
  const [recentReports, setRecentReports] = useState<{ path: string; name: string; images: number; time: string }[]>([]);
  const [savedItems, setSavedItems] = useState<{ id: string; title: string; subtitle: string; reportPath?: string }[]>([]);
  const [savedPosts, setSavedPosts] = useState<CommunityPost[]>([]);
  const [savedTab, setSavedTab] = useState<"datasets" | "posts">("datasets");
  const [myDbDatasets, setMyDbDatasets] = useState<DatasetCardData[]>([]);
  const [visibilityOverrides, setVisibilityOverrides] = useState<Record<string, "private" | "public">>({});
  const [shareTarget, setShareTarget] = useState<DatasetCardData | null>(null);
  const [report, setReport] = useState<CleanReport | null>(null);
  const [reportDir, setReportDir] = useState<string | null>(null);
  const [charts, setCharts] = useState<string[]>([]);
  const [bgJobs, setBgJobs] = useState<BackgroundJob[]>([]);
  const [bgPanelOpen, setBgPanelOpen] = useState(false);
  const [bgPanelMinimized, setBgPanelMinimized] = useState(false);
  const [scanError, setScanError] = useState("");
  const [toast, setToast] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);

  const runningJobs = useMemo(
    () => bgJobs.filter((j) => j.status === "running"),
    [bgJobs],
  );
  const isScanning = runningJobs.length > 0;

  // Duplicate review filters & HITL decisions
  const [dupMethod, setDupMethod] = useState<"all" | "exact" | "near">("all");
  const [dupConflictOnly, setDupConflictOnly] = useState(false);
  const [dupQuery, setDupQuery] = useState("");
  const [dupPage, setDupPage] = useState(1);
  const [keeperOverrides, setKeeperOverrides] = useState<Record<number, string>>({});
  const [skippedRemovals, setSkippedRemovals] = useState<Set<string>>(() => new Set());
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
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ msg, kind });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3500);
  };

  useEffect(() => {
    fetchCleaningPresets()
      .then((res) => setCleaningPresets(res.items))
      .catch(() => setCleaningPresets([]));
  }, []);

  const refreshNotifications = () => {
    if (!authUser) return;
    fetchNotifications()
      .then((res) => {
        setNotifications(res.items);
        setUnreadNotifCount(res.unread_count);
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (!authUser) {
      setScanHistory([]);
      setNotifications([]);
      setUnreadNotifCount(0);
      setSavedPosts([]);
      return;
    }
    let active = true;
    fetchScanHistory()
      .then((res) => {
        if (active) setScanHistory(res.items);
      })
      .catch(() => {
        if (active) setScanHistory([]);
      });
    fetchNotifications()
      .then((res) => {
        if (!active) return;
        setNotifications(res.items);
        setUnreadNotifCount(res.unread_count);
      })
      .catch(() => {});
    fetchSavedDatasets()
      .then((res) => {
        if (active) {
          setSavedItems(
            res.items.map((item) => ({
              id: item.id,
              title: item.title,
              subtitle: item.subtitle,
              reportPath: item.reportPath,
            })),
          );
        }
      })
      .catch(() => {});
    fetchSavedPosts()
      .then((res) => {
        if (active) setSavedPosts(res.items);
      })
      .catch(() => {});
    fetchUserSettings()
      .then((s) => {
        if (!active) return;
        setDark(s.theme === "dark");
        setDefaultLang(s.default_lang);
        setDefaultDryRun(s.default_dry_run);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [authUser, bgJobs.length]);

  useEffect(() => {
    if (!authUser || section !== "saved") return;
    fetchSavedPosts()
      .then((res) => setSavedPosts(res.items))
      .catch(() => {});
  }, [authUser, section]);

  const persistSettings = (next: { theme: "light" | "dark"; default_lang: "vi" | "en" | "zh"; default_dry_run: boolean }) => {
    if (!authUser) return;
    void updateUserSettings(next).catch(() => {});
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (zoom) setZoom(null);
      else if (confirmRestore) setConfirmRestore(false);
      else if (pendingApply) setPendingApply(null);
      else if (loadModalOpen) setLoadModalOpen(false);
      else if (mobileMenuOpen) setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoom, confirmRestore, pendingApply, loadModalOpen, mobileMenuOpen]);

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

  const openJobResult = (job: BackgroundJob) => {
    if (job.report && job.reportDir) {
      setReport(job.report);
      setReportDir(job.reportDir);
      setCharts(job.charts ?? []);
      setDupPage(1);
      if (job.report.manifest) setManifestPath(job.report.manifest);
      setSection("dataset");
      setDatasetView("analysis");
      setTab("stats");
      return;
    }
    if (job.reportPath) {
      setReportPathInput(job.reportPath);
      setLoadModalOpen(true);
    }
  };

  const executeScan = async (payload: ScanRequest) => {
    const jobName = payload.root.split(/[\\/]/).pop() || payload.root;
    setScanError("");
    setBgPanelOpen(true);
    setBgPanelMinimized(false);
    setLastScanRequest(payload);

    let initial: ScanJobStatus;
    try {
      initial = await startScanJob(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setScanError(msg);
      showToast(`Lỗi khi khởi tạo ${jobName}: ${msg}`, "err");
      return;
    }

    const jobId = initial.job_id;
    const newJob: BackgroundJob = {
      id: jobId,
      name: initial.name || jobName,
      mode: payload.apply ? "apply" : "preview",
      status: "running",
      progress: initial.progress,
      stage: initial.stage,
      detail: initial.detail,
      startedAt: initial.started_at || new Date().toLocaleTimeString("vi-VN"),
    };
    setBgJobs((prev) => [newJob, ...prev.slice(0, 19)]);
    showToast(`Đã bắt đầu chạy ngầm: ${jobName}`);

    let settled = false;
    const handleSnapshot = (snap: ScanJobStatus) => {
      if (snap.status === "running") {
        setBgJobs((prev) =>
          prev.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  progress: snap.progress,
                  stage: snap.stage,
                  detail: snap.detail,
                }
              : j,
          ),
        );
        return;
      }
      if (settled) return;
      settled = true;

      if (snap.status === "error" || !snap.result) {
        const msg = snap.error || "Lỗi trong quá trình phân tích dataset.";
        setScanError(msg);
        setBgJobs((prev) =>
          prev.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  status: "error",
                  stage: "error",
                  detail: msg,
                  finishedAt: snap.finished_at || new Date().toLocaleTimeString("vi-VN"),
                  error: msg,
                }
              : j,
          ),
        );
        showToast(`Lỗi khi chạy ${jobName}: ${msg}`, "err");
        return;
      }

      const res = snap.result;
      const finishedTime = new Date().toLocaleString("vi-VN");
      const reportPath = `${res.report_dir.replace(/\\/g, "/")}/report.json`;

      if (payload.apply) {
        setReport(res.report);
        setReportDir(res.report_dir);
        setCharts(res.charts);
        setKeeperOverrides({});
        setSkippedRemovals(new Set());
        setDupPage(1);
      } else {
        setReport((cur) => {
          if (!cur) {
            setKeeperOverrides({});
            setSkippedRemovals(new Set());
            setDupPage(1);
            return res.report;
          }
          return cur;
        });
        setReportDir((cur) => cur ?? res.report_dir);
        setCharts((cur) => (cur.length > 0 ? cur : res.charts));
      }
      if (res.report.manifest) setManifestPath(res.report.manifest);

      setBgJobs((prev) =>
        prev.map((j) =>
          j.id === jobId
            ? {
                ...j,
                status: "done",
                progress: 100,
                stage: "done",
                detail: "Hoàn tất",
                finishedAt: snap.finished_at || new Date().toLocaleTimeString("vi-VN"),
                images: res.report.images_found,
                duplicateGroups: res.report.duplicate_groups,
                reportPath,
                reportDir: res.report_dir,
                report: res.report,
                charts: res.charts,
              }
            : j,
        ),
      );

      setRecentReports((prev) => [
        {
          path: reportPath,
          name: jobName,
          images: res.report.images_found,
          time: finishedTime,
        },
        ...prev.filter((r) => r.path !== reportPath).slice(0, 14),
      ]);

      showToast(
        payload.apply
          ? `Hoàn tất cách ly: ${jobName}`
          : `Hoàn tất phân tích: ${jobName}`,
      );
      refreshNotifications();
      if (authUser) {
        fetchScanHistory()
          .then((h) => setScanHistory(h.items))
          .catch(() => {});
      }
    };

    let pollTimer: number | null = null;
    const stopPoll = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };
    const startFallbackPoll = () => {
      if (settled || pollTimer !== null) return;
      pollTimer = window.setInterval(() => {
        if (settled) {
          stopPoll();
          return;
        }
        void fetchScanJob(jobId)
          .then((snap) => {
            handleSnapshot(snap);
            if (snap.status === "done" || snap.status === "error") stopPoll();
          })
          .catch(() => {});
      }, 800);
    };

    const stopSse = subscribeScanJobEvents(jobId, handleSnapshot, startFallbackPoll);
    jobCleanupsRef.current.push(() => {
      stopSse();
      stopPoll();
    });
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
      setRecentReports((prev) => [
        {
          path: reportPathInput.trim(),
          name: reportPathInput.trim().split(/[\\/]/).pop() || "report.json",
          images: res.report.images_found,
          time: new Date().toLocaleString("vi-VN"),
        },
        ...prev.filter((r) => r.path !== reportPathInput.trim()).slice(0, 14),
      ]);
      setLoadModalOpen(false);
      setSection("dataset");
      setDatasetView("analysis");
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
      if (res.restored > 0) refreshNotifications();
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

  const emptyState = (title: string, subtitle: string) => (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <img
        src="/logo.png"
        alt="VisionCleanse"
        className="mb-4 h-14 w-14 rounded-2xl object-contain opacity-90 shadow-xs"
      />
      <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={() => {
            setSection("upload");
            setTab("scan");
          }}
          className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-orange-700"
        >
          <FolderOpen className="h-4 w-4" /> Upload dataset ngay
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

  useEffect(() => {
    if (!authUser) {
      setMyDbDatasets([]);
      return;
    }
    let active = true;
    fetchMyDatasets()
      .then((res) => {
        if (active) setMyDbDatasets(res.items);
      })
      .catch(() => {
        if (active) setMyDbDatasets([]);
      });
    return () => {
      active = false;
    };
  }, [authUser]);

  const personalDatasets = useMemo<DatasetCardData[]>(() => {
    const items: DatasetCardData[] = [...myDbDatasets];
    if (report) {
      const localId = `current-${reportDir ?? "scan"}`;
      const cleanPct =
        report.images_found > 0
          ? Math.max(
              0,
              Math.min(
                100,
                Math.round(((report.images_found - report.to_quarantine) / report.images_found) * 100),
              ),
            )
          : 100;
      items.unshift({
        id: localId,
        title: (reportDir ?? "Dataset vừa quét").split(/[\\/]/).pop() || "Dataset vừa quét",
        description: `${report.duplicate_groups} nhóm trùng lặp · ${report.label_conflicts} xung đột nhãn · Chế độ ${report.dry_run ? "Dry-run" : "Apply"}`,
        thumbnailGradient: "from-orange-600 via-orange-400 to-amber-200",
        samplesCount: `${report.images_found.toLocaleString("vi-VN")} ảnh`,
        sizeLabel: (report.splits_scanned ?? []).join("/") || "Local",
        format: report.health?.label_diagnostics ? "YOLO" : "Classic",
        tags: ["Cá nhân", report.dry_run ? "Dry-run" : "Đã làm sạch"],
        author: authUser?.display_name || "Tôi",
        updatedAt: "Vừa xong",
        version: "local",
        license: "Nội bộ",
        labeled: Boolean(report.health?.label_diagnostics),
        qualityScore: cleanPct,
        downloads: 0,
        stars: 0,
        notebooks: 1,
        visibility: visibilityOverrides[localId] ?? "private",
        path: reportDir ?? undefined,
        reportPath: reportDir ? `${reportDir}/report.json` : undefined,
      });
    }
    return items;
  }, [myDbDatasets, report, reportDir, authUser, visibilityOverrides]);

  const handleToggleDatasetVisibility = async (ds: DatasetCardData) => {
    const current = ds.visibility ?? "private";
    const next: "private" | "public" = current === "public" ? "private" : "public";
    if (ds.id.startsWith("current-")) {
      setVisibilityOverrides((prev) => ({ ...prev, [ds.id]: next }));
      showToast(
        next === "public"
          ? `Đã chuyển "${ds.title}" sang Public (công khai)`
          : `Đã chuyển "${ds.title}" sang Private (riêng tư)`,
      );
      return;
    }
    try {
      await updateDatasetVisibility(ds.id, next);
      setMyDbDatasets((prev) =>
        prev.map((item) => (item.id === ds.id ? { ...item, visibility: next } : item)),
      );
      showToast(
        next === "public"
          ? `Đã chuyển "${ds.title}" sang Public (công khai)`
          : `Đã chuyển "${ds.title}" sang Private (riêng tư)`,
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Không cập nhật được quyền hiển thị dataset.",
        "err",
      );
    }
  };

  const filteredPersonalDatasets = useMemo(() => {
    const q = myDatasetQuery.trim().toLowerCase();
    return personalDatasets.filter((ds) => {
      if (myDatasetFormat !== "all" && ds.format !== myDatasetFormat) return false;
      if (q && !`${ds.title} ${ds.description} ${ds.tags.join(" ")}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [personalDatasets, myDatasetQuery, myDatasetFormat]);

  const toggleSaveCard = (ds: DatasetCardData) => {
    const isSaved = savedItems.some((s) => s.id === ds.id);
    const isDbDataset = !ds.id.startsWith("current-");
    if (isSaved) {
      setSavedItems((prev) => prev.filter((s) => s.id !== ds.id));
      if (isDbDataset) {
        void removeDatasetBookmark(ds.id).catch(() => {});
      }
      showToast(`Đã bỏ lưu "${ds.title}"`);
    } else {
      setSavedItems((prev) => [
        {
          id: ds.id,
          title: ds.title,
          subtitle: `${ds.samplesCount} · ${ds.sizeLabel} · ${ds.format} (${ds.version})`,
          reportPath: ds.reportPath,
        },
        ...prev,
      ]);
      if (isDbDataset) {
        void saveDatasetBookmark(ds.id).catch(() => {});
      }
      showToast(`Đã lưu "${ds.title}" vào Đã lưu!`);
    }
  };

  const renderPersonalDatasets = () => (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Dataset của tôi
          </h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setScanSource("device");
              setSection("upload");
              setTab("scan");
              setScanMenuOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-orange-700"
          >
            <UploadCloud className="h-4 w-4" /> Upload dataset mới
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={myDatasetQuery}
            onChange={(e) => setMyDatasetQuery(e.target.value)}
            placeholder="Tìm trong dataset cá nhân..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
        </div>
        <select
          value={myDatasetFormat}
          onChange={(e) => setMyDatasetFormat(e.target.value)}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="all">Tất cả định dạng</option>
          <option value="YOLO">YOLO</option>
          <option value="COCO">COCO</option>
          <option value="Classification">Classification</option>
          <option value="Classic">Classic</option>
        </select>
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
          {filteredPersonalDatasets.length} dataset
        </span>
      </div>

      {filteredPersonalDatasets.length === 0 ? (
        emptyState(
          "Không tìm thấy dataset phù hợp",
          "Thử xóa bộ lọc tìm kiếm hoặc upload dataset mới từ file .zip.",
        )
      ) : (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {filteredPersonalDatasets.map((ds) => (
            <DatasetCard
              key={ds.id}
              dataset={ds}
              saved={savedItems.some((s) => s.id === ds.id)}
              onToggleSave={toggleSaveCard}
              onViewDetail={() => {
                setDatasetView("analysis");
                setTab("conflicts");
              }}
              onDownload={
                ds.id.startsWith("current-")
                  ? (item) =>
                      void downloadExportFile(
                        "/api/export/dataset-zip",
                        `${item.title || "dataset"}_clean.zip`,
                      ).catch((e) =>
                        showToast(e instanceof Error ? e.message : "Lỗi tải xuống", "err"),
                      )
                  : undefined
              }
              onToggleVisibility={
                ds.accessLevel === "viewer" || ds.accessLevel === "editor"
                  ? undefined
                  : (item) => void handleToggleDatasetVisibility(item)
              }
              onShare={
                ds.accessLevel === "viewer" || ds.accessLevel === "editor"
                  ? undefined
                  : (item) => setShareTarget(item)
              }
            />
          ))}
        </div>
      )}
    </div>
  );

  const renderDatasetSubTabs = () => (
    <div className="mb-5 flex items-center gap-1.5 overflow-x-auto rounded-2xl border border-slate-200/80 bg-white p-2 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <button
        type="button"
        onClick={() => setDatasetView("mine")}
        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition ${
          datasetView === "mine"
            ? "bg-orange-600 text-white shadow-sm"
            : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        }`}
      >
        <Database className="h-3.5 w-3.5" />
        <span>Dataset của tôi</span>
      </button>
      <span className="mx-0.5 hidden h-5 w-px shrink-0 bg-slate-200 dark:bg-slate-700 sm:block" />
      {DATASET_SUBTABS.map(({ id, label, icon: Icon }) => {
        const active = datasetView === "analysis" && tab === id;
        const badge = badges[id];
        return (
          <button
            key={id}
            type="button"
            onClick={() => {
              setDatasetView("analysis");
              setTab(id);
            }}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition ${
              active
                ? "bg-orange-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{label}</span>
            {badge !== undefined && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  active
                    ? "bg-white/25 text-white"
                    : "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200"
                }`}
              >
                {badge}
              </span>
            )}
          </button>
        );
      })}
      {report && (
        <button
          type="button"
          onClick={() => {
            const id = reportDir ?? String(Date.now());
            if (savedItems.some((s) => s.id === id)) {
              showToast("Dataset này đã nằm trong Đã lưu.");
              return;
            }
            setSavedItems((prev) => [
              {
                id,
                title: (reportDir ?? "Dataset").split(/[\\/]/).pop() || "Dataset",
                subtitle: `${report.images_found} ảnh · ${report.duplicate_groups} nhóm trùng`,
                reportPath: reportDir ? `${reportDir}/report.json` : undefined,
              },
              ...prev,
            ]);
            showToast("Đã lưu vào mục Đã lưu!");
          }}
          className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <Bookmark className="h-3.5 w-3.5" /> Lưu
        </button>
      )}
    </div>
  );

  const renderSectionPlaceholder = () => {
    if (section === "search") {
      return (
        <SearchResultsView
          query={headerSearch}
          results={searchResults}
          onQueryChange={setHeaderSearch}
          onOpenUser={(u) => {
            setViewedUser(
              u.id === authUser?.id
                ? null
                : { id: u.id, username: u.username, display_name: u.display_name, role: u.role, email: "" },
            );
            setSection("profile");
          }}
          onOpenDataset={() => {
            setSection("community");
          }}
        />
      );
    }

    if (section === "profile" && authUser) {
      const displayUser = viewedUser ?? authUser;
      const isReadOnly = viewedUser !== null && viewedUser.id !== authUser.id;
      return (
        <ProfileView
          user={displayUser}
          currentUserId={authUser.id}
          readOnly={isReadOnly}
          onBackToOwnProfile={() => setViewedUser(null)}
          report={report}
          recentCount={recentReports.length}
          savedCount={savedItems.length}
          onOpenDataset={() => {
            setSection("dataset");
            setDatasetView("mine");
          }}
          onOpenUpload={() => {
            setSection("upload");
            setTab("scan");
            setScanMenuOpen(true);
          }}
          onAvatarChange={(url) =>
            setAuthUser((prev) => (prev ? { ...prev, avatar_url: url } : prev))
          }
        />
      );
    }

    if (section === "yourwork") {
      const normPath = (p?: string | null) =>
        (p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
      const finishedJobs = bgJobs.filter((j) => j.status !== "running");

      const jobByScanId = new Map<string, BackgroundJob>();
      const jobByPath = new Map<string, BackgroundJob>();
      for (const j of finishedJobs) {
        if (j.report?.scan_id) jobByScanId.set(j.report.scan_id, j);
        const jp = normPath(j.reportPath || (j.reportDir ? `${j.reportDir}/report.json` : ""));
        if (jp) jobByPath.set(jp, j);
      }

      const historyScanIds = new Set(scanHistory.map((s) => s.id));
      const historyPaths = new Set(
        scanHistory
          .map((s) => normPath(s.report_dir ? `${s.report_dir}/report.json` : ""))
          .filter(Boolean),
      );
      const unmatchedFinishedJobs = finishedJobs.filter((j) => {
        if (j.report?.scan_id && historyScanIds.has(j.report.scan_id)) return false;
        const jp = normPath(j.reportPath || (j.reportDir ? `${j.reportDir}/report.json` : ""));
        if (jp && historyPaths.has(jp)) return false;
        return true;
      });

      const knownPaths = new Set<string>([...historyPaths, ...jobByPath.keys()]);
      const legacyReports = recentReports.filter((r) => !knownPaths.has(normPath(r.path)));
      const hasAnyHistory =
        scanHistory.length > 0 || unmatchedFinishedJobs.length > 0 || legacyReports.length > 0;

      return (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Your Work</h2>
            {runningJobs.length > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 px-3 py-1 text-xs font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {runningJobs.length} đang chạy
              </span>
            )}
          </div>

          {/* Active background jobs */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Việc đang chạy
            </h3>
            {runningJobs.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-white/70 px-5 py-6 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                Không có tác vụ nào đang chạy ngầm.
              </div>
            ) : (
              <div className="space-y-3">
                {runningJobs.map((job) => (
                  <div
                    key={job.id}
                    className="rounded-2xl border border-orange-200 bg-orange-50/50 p-4 shadow-xs dark:border-orange-500/30 dark:bg-orange-500/10"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-600 text-white">
                          <Loader2 className="h-4 w-4 animate-spin" />
                        </span>
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">{job.name}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {job.mode === "apply" ? "Áp dụng cách ly" : "Xem trước"} · Bắt đầu {job.startedAt}
                            {job.detail ? ` · ${job.detail}` : ""}
                          </p>
                        </div>
                      </div>
                      <span className="rounded-full bg-orange-100 px-3 py-1 text-[11px] font-bold text-orange-700 dark:bg-orange-500/20 dark:text-orange-300">
                        {job.progress ?? 0}%
                      </span>
                    </div>
                    <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-orange-100 dark:bg-orange-500/20">
                      <div
                        className="h-full rounded-full bg-orange-500 transition-all duration-300"
                        style={{ width: `${Math.max(4, job.progress ?? 0)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Completed jobs & loaded report files */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              File đã chạy
            </h3>
            {!hasAnyHistory ? (
              emptyState("Chưa có lịch sử làm việc", "")
            ) : (
              <div className="space-y-3">
                {scanHistory.map((item) => {
                  const matchedJob =
                    jobByScanId.get(item.id) ??
                    (item.report_dir
                      ? jobByPath.get(normPath(`${item.report_dir}/report.json`))
                      : undefined);
                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                            item.is_clean
                              ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400"
                              : "bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400"
                          }`}
                        >
                          <Database className="h-4 w-4" />
                        </span>
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">
                            {item.dataset_name}{" "}
                            <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              {item.dry_run ? "Xem trước" : "Đã cách ly"}
                            </span>
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {item.images_found} ảnh · {item.duplicate_groups} nhóm trùng · {item.label_conflicts} xung đột · {item.created_at}
                          </p>
                        </div>
                      </div>
                      {matchedJob?.status === "done" ? (
                        <button
                          type="button"
                          onClick={() => openJobResult(matchedJob)}
                          className="rounded-xl bg-orange-50 px-3.5 py-2 text-xs font-bold text-orange-700 transition hover:bg-orange-100 dark:bg-orange-500/15 dark:text-orange-300 dark:hover:bg-orange-500/25"
                        >
                          Xem kết quả
                        </button>
                      ) : (
                        item.report_dir && (
                          <button
                            type="button"
                            onClick={() => {
                              setReportPathInput(`${item.report_dir}/report.json`);
                              setLoadModalOpen(true);
                            }}
                            className="rounded-xl bg-orange-50 px-3 py-1.5 text-xs font-bold text-orange-700 transition hover:bg-orange-100 dark:bg-orange-500/15 dark:text-orange-300 dark:hover:bg-orange-500/25"
                          >
                            Mở báo cáo
                          </button>
                        )
                      )}
                    </div>
                  );
                })}
                {unmatchedFinishedJobs.map((job) => (
                  <div
                    key={job.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                          job.status === "done"
                            ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400"
                            : "bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400"
                        }`}
                      >
                        {job.status === "done" ? (
                          <CheckCircle2 className="h-4 w-4" />
                        ) : (
                          <AlertTriangle className="h-4 w-4" />
                        )}
                      </span>
                      <div>
                        <p className="font-bold text-slate-800 dark:text-slate-100">{job.name}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {job.status === "done"
                            ? `${job.images ?? 0} ảnh · ${job.duplicateGroups ?? 0} nhóm trùng · Hoàn tất ${job.finishedAt ?? ""}`
                            : `Lỗi: ${job.error ?? "Không xác định"} · ${job.finishedAt ?? ""}`}
                        </p>
                      </div>
                    </div>
                    {job.status === "done" && (
                      <button
                        type="button"
                        onClick={() => openJobResult(job)}
                        className="rounded-xl bg-orange-50 px-3.5 py-2 text-xs font-bold text-orange-700 hover:bg-orange-100 dark:bg-orange-500/15 dark:text-orange-300"
                      >
                        Xem kết quả
                      </button>
                    )}
                  </div>
                ))}

                {legacyReports.map((item) => (
                  <div
                    key={`${item.path}-${item.time}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div>
                      <p className="font-bold text-slate-800 dark:text-slate-100">{item.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {item.images} ảnh · {item.time} · {item.path}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setReportPathInput(item.path);
                        setLoadModalOpen(true);
                      }}
                      className="rounded-xl bg-orange-50 px-3.5 py-2 text-xs font-bold text-orange-700 hover:bg-orange-100 dark:bg-orange-500/15 dark:text-orange-300"
                    >
                      Mở lại
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      );
    }

    if (section === "community") {
      const presets: CleaningPreset[] =
        cleaningPresets.length > 0
          ? cleaningPresets
          : [
              { id: "fallback-1", title: "Preset ảnh thực địa (YOLO)", tag: "Phổ biến", phash_threshold: 10, dhash_threshold: 10, near_mode: "or", hash_algo: "md5", min_size: 32, yolo: true, charts: false },
              { id: "fallback-2", title: "Preset cắt frame từ video", tag: "Video", phash_threshold: 6, dhash_threshold: 8, near_mode: "and", hash_algo: "md5", min_size: 32, yolo: false, charts: false },
              { id: "fallback-3", title: "Preset dataset y tế / ảnh chụp giống bố cục", tag: "Chặt chẽ", phash_threshold: 4, dhash_threshold: 4, near_mode: "and", hash_algo: "sha256", min_size: 64, yolo: true, charts: false },
            ];
      return (
        <div className="space-y-8">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                Cộng đồng
              </h2>
              <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setCommunityTab("datasets")}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                    communityTab === "datasets"
                      ? "bg-orange-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-orange-600 dark:text-slate-300"
                  }`}
                >
                  Dataset
                </button>
                <button
                  type="button"
                  onClick={() => setCommunityTab("posts")}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                    communityTab === "posts"
                      ? "bg-orange-600 text-white shadow-xs"
                      : "text-slate-600 hover:text-orange-600 dark:text-slate-300"
                  }`}
                >
                  Bài viết
                </button>
              </div>
            </div>

            {communityTab === "datasets" ? (
              <InfiniteCommunityFeed
                readOnly={!authUser}
                savedIds={new Set(savedItems.map((s) => s.id))}
                onToggleSave={(ds) => requireAuth(() => toggleSaveCard(ds))}
                onViewDetail={(ds) =>
                  requireAuth(() => {
                    if (ds.reportPath) {
                      setReportPathInput(ds.reportPath);
                      setLoadModalOpen(true);
                    } else {
                      setSection("dataset");
                      setDatasetView("mine");
                    }
                  })
                }
                onRequireAuth={() => requireAuth()}
              />
            ) : (
              <CommunityPostsView
                currentUser={authUser}
                onRequireAuth={() => requireAuth()}
                onToast={showToast}
              />
            )}
          </div>

          <div className="space-y-4">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              Preset cấu hình làm sạch
            </h3>
            <div className="grid gap-4 md:grid-cols-3">
              {presets.map((p) => (
                <div key={p.id} className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                  <div>
                    <span className="inline-block rounded-full bg-orange-50 px-2.5 py-0.5 text-[11px] font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                      {p.tag}
                    </span>
                    <h4 className="mt-3 text-base font-bold text-slate-800 dark:text-slate-100">{p.title}</h4>
                    <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                      pHash ≤ {p.phash_threshold} · dHash ≤ {p.dhash_threshold} · {p.near_mode.toUpperCase()} · {p.hash_algo.toUpperCase()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedPreset({ ...p });
                      setSection("upload");
                      setTab("scan");
                      showToast(`Đã nạp cấu hình: ${p.title}`);
                    }}
                    className="mt-4 inline-flex items-center justify-center rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-xs font-bold text-orange-700 hover:bg-orange-100 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-300 dark:hover:bg-orange-500/20"
                  >
                    Thử trong Upload dataset
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (section === "settings") {
      return (
        <div className="space-y-5">
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Cài đặt</h2>
          <div className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">Giao diện Sáng / Tối</p>
              <button
                type="button"
                onClick={() => {
                  const nextDark = !dark;
                  setDark(nextDark);
                  persistSettings({ theme: nextDark ? "dark" : "light", default_lang: defaultLang, default_dry_run: defaultDryRun });
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                {dark ? <Sun className="h-4 w-4 text-amber-500" /> : <Moon className="h-4 w-4 text-orange-500" />}
                {dark ? "Chế độ Tối" : "Chế độ Sáng"}
              </button>
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">Ngôn ngữ mặc định</p>
              <select
                value={defaultLang}
                onChange={(e) => {
                  const nextLang = e.target.value as "vi" | "en" | "zh";
                  handleDefaultLangChange(nextLang);
                  persistSettings({ theme: dark ? "dark" : "light", default_lang: nextLang, default_dry_run: defaultDryRun });
                }}
                className="rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="vi">Tiếng Việt</option>
                <option value="en">English</option>
                <option value="zh">中文</option>
              </select>
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">Mặc định Dry-run (an toàn)</p>
              <input
                type="checkbox"
                checked={defaultDryRun}
                onChange={(e) => {
                  const nextDry = e.target.checked;
                  setDefaultDryRun(nextDry);
                  persistSettings({ theme: dark ? "dark" : "light", default_lang: defaultLang, default_dry_run: nextDry });
                }}
                className="h-5 w-5 accent-orange-600"
              />
            </div>
            {authUser && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-100">Tài khoản đang đăng nhập</p>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                    {authUser.display_name} (@{authUser.username})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-bold text-red-700 transition hover:bg-red-100 dark:border-red-500/30 dark:bg-red-500/15 dark:text-red-300 dark:hover:bg-red-500/25"
                >
                  <LogOut className="h-4 w-4" />
                  Đăng xuất
                </button>
              </div>
            )}
          </div>
        </div>
      );
    }

    if (section === "saved") {
      return (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Đã lưu</h2>
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setSavedTab("datasets")}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                  savedTab === "datasets"
                    ? "bg-orange-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-orange-600 dark:text-slate-300"
                }`}
              >
                Dataset ({savedItems.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setSavedTab("posts");
                  if (authUser) {
                    fetchSavedPosts()
                      .then((res) => setSavedPosts(res.items))
                      .catch(() => {});
                  }
                }}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                  savedTab === "posts"
                    ? "bg-orange-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-orange-600 dark:text-slate-300"
                }`}
              >
                Bài viết ({savedPosts.length})
              </button>
            </div>
          </div>

          {savedTab === "datasets" ? (
            savedItems.length === 0 ? (
              emptyState("Chưa có dataset nào được lưu", "")
            ) : (
              <div className="space-y-3">
                {savedItems.map((item) => (
                  <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div>
                      <p className="font-bold text-slate-800 dark:text-slate-100">{item.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{item.subtitle}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSavedItems((prev) => prev.filter((s) => s.id !== item.id));
                        if (!item.id.startsWith("current-") && !item.id.includes("\\") && !item.id.includes("/")) {
                          void removeDatasetBookmark(item.id).catch(() => {});
                        }
                      }}
                      className="rounded-xl px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10"
                    >
                      Bỏ lưu
                    </button>
                  </div>
                ))}
              </div>
            )
          ) : savedPosts.length === 0 ? (
            emptyState("Chưa có bài viết nào được lưu", "")
          ) : (
            <div className="space-y-3">
              {savedPosts.map((post) => (
                <div
                  key={post.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                        {
                          {
                            discussion: "Thảo luận",
                            showcase: "Showcase",
                            preset: "Preset",
                            question: "Hỏi đáp",
                            guide: "Hướng dẫn",
                          }[post.category]
                        }
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {post.author.display_name} (@{post.author.username}) · {post.created_at}
                      </span>
                    </div>
                    <p className="mt-1.5 font-bold text-slate-800 dark:text-slate-100">{post.title}</p>
                    <p className="mt-0.5 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                      {post.content}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSection("community");
                        setCommunityTab("posts");
                      }}
                      className="rounded-xl bg-orange-50 px-3 py-1.5 text-xs font-bold text-orange-700 hover:bg-orange-100 dark:bg-orange-500/15 dark:text-orange-300"
                    >
                      Mở bài viết
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const prev = savedPosts;
                        setSavedPosts((cur) => cur.filter((p) => p.id !== post.id));
                        void unsavePost(post.id).catch(() => setSavedPosts(prev));
                      }}
                      className="rounded-xl px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10"
                    >
                      Bỏ lưu
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    return null;
  };

  const renderContent = () => {
    if (section === "home") {
      return (
        <HomeView
          report={report}
          recentCount={recentReports.length}
          savedCount={savedItems.length}
          onStartDeviceUpload={() =>
            requireAuth(() => {
              setScanSource("device");
              setSection("upload");
              setTab("scan");
              setScanMenuOpen(true);
            })
          }
          onStartDriveUpload={() =>
            requireAuth(() => {
              setScanSource("drive");
              setSection("upload");
              setTab("scan");
              setScanMenuOpen(true);
            })
          }
          onOpenCommunity={() => setSection("community")}
        />
      );
    }

    if (section === "profile" || section === "yourwork" || section === "community" || section === "settings" || section === "saved") {
      return renderSectionPlaceholder();
    }

    if (section === "dataset" && datasetView === "mine") {
      return renderPersonalDatasets();
    }

    if (section === "upload" || tab === "scan") {
      return (
        <ScanForm
          isScanning={isScanning}
          error={scanError}
          defaultReportDir={reportDir ?? ""}
          defaultLang={defaultLang}
          appliedPreset={appliedPreset}
          source={scanSource}
          savedItems={savedItems}
          onSourceChange={setScanSource}
          onOpenSaved={(item) => {
            if (item.reportPath) {
              setReportPathInput(item.reportPath);
              setLoadModalOpen(true);
            } else {
              setSection("dataset");
              setTab("stats");
            }
          }}
          onSubmit={handleScanSubmit}
        />
      );
    }

    if (tab === "stats") {
      if (!report) {
        return (
          <div className="space-y-5">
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
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Thống kê tổng quan
          </h2>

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
              accent="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <span className="mr-1 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Xuất kết quả:
            </span>
            <button
              type="button"
              onClick={() =>
                void downloadExportFile("/api/export/dataset-zip", "dataset_clean.zip").catch((e) =>
                  showToast(e instanceof Error ? e.message : "Lỗi tải xuống", "err"),
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-orange-700"
            >
              <Download className="h-3.5 w-3.5" /> Tải dataset sạch (.zip)
            </button>
            <button
              type="button"
              onClick={() =>
                void downloadExportFile("/api/export/report/json", "report.json").catch((e) =>
                  showToast(e instanceof Error ? e.message : "Lỗi tải xuống", "err"),
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-orange-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FileJson className="h-3.5 w-3.5 text-orange-600" /> report.json
            </button>
            <button
              type="button"
              onClick={() =>
                void downloadExportFile("/api/export/report/html", "report.html").catch((e) =>
                  showToast(e instanceof Error ? e.message : "Lỗi tải xuống", "err"),
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-orange-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FileText className="h-3.5 w-3.5 text-orange-600" /> report.html
            </button>
            {report.label_conflicts > 0 && (
              <button
                type="button"
                onClick={() =>
                  void downloadExportFile("/api/export/report/conflicts", "conflict_report.csv").catch((e) =>
                    showToast(e instanceof Error ? e.message : "Lỗi tải xuống", "err"),
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-100 dark:border-red-500/30 dark:bg-red-500/15 dark:text-red-300 dark:hover:bg-red-500/25"
              >
                <AlertTriangle className="h-3.5 w-3.5" /> conflict_report.csv
              </button>
            )}
            {report.coco_sync && !report.dry_run && (
              <button
                type="button"
                onClick={() =>
                  void downloadExportFile("/api/export/report/coco", "annotations.cleaned.json").catch((e) =>
                    showToast(e instanceof Error ? e.message : "Lỗi tải xuống", "err"),
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
              >
                <Download className="h-3.5 w-3.5" /> COCO sạch
              </button>
            )}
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

    if (tab === "gallery") {
      return (
        <ImageGalleryView
          scanId={report?.scan_id ?? null}
          editable={Boolean(report?.dry_run && lastScanRequest)}
          skippedPaths={skippedRemovals}
          onToggleSkip={(p) =>
            setSkippedRemovals((prev) => {
              const next = new Set(prev);
              if (next.has(p)) next.delete(p);
              else next.add(p);
              return next;
            })
          }
          onApplyQuarantine={() => {
            if (!lastScanRequest) return;
            setPendingApply({
              ...lastScanRequest,
              apply: true,
              keeper_overrides:
                Object.keys(keeperOverrides).length > 0 ? keeperOverrides : undefined,
              skip_removals:
                skippedRemovals.size > 0 ? Array.from(skippedRemovals) : undefined,
            });
          }}
        />
      );
    }

    if (tab === "duplicates") {
      if (!report) {
        return emptyState(
          "Chưa có nhóm trùng lặp",
          "Quét dataset hoặc mở report.json để duyệt và so sánh 2 ảnh cạnh nhau.",
        );
      }
      const hasCustomDecisions = Object.keys(keeperOverrides).length > 0 || skippedRemovals.size > 0;
      const effectiveToQuarantine = (report.groups ?? []).reduce((sum, g) => {
        if (g.conflict) return sum;
        const gid = typeof g.group_id === "number" ? g.group_id : Number(g.group_id);
        const allMembers = [...g.kept, ...g.removed];
        const ovr = Number.isFinite(gid) ? keeperOverrides[gid] : undefined;
        const rem = ovr && allMembers.includes(ovr) ? allMembers.filter((p) => p !== ovr) : g.removed;
        return sum + rem.filter((p) => !skippedRemovals.has(p)).length;
      }, 0);

      const handleSelectKeeper = (gid: number, path: string) => {
        setKeeperOverrides((prev) => ({ ...prev, [gid]: path }));
        setSkippedRemovals((prev) => {
          if (!prev.has(path)) return prev;
          const next = new Set(prev);
          next.delete(path);
          return next;
        });
      };

      const handleToggleSkip = (path: string) => {
        setSkippedRemovals((prev) => {
          const next = new Set(prev);
          if (next.has(path)) next.delete(path);
          else next.add(path);
          return next;
        });
      };

      return (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Duyệt nhóm trùng lặp
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {hasCustomDecisions && report.dry_run && (
                <button
                  type="button"
                  onClick={() => {
                    setKeeperOverrides({});
                    setSkippedRemovals(new Set());
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Đặt lại lựa chọn
                </button>
              )}
              {report.dry_run && lastScanRequest && (
                <button
                  type="button"
                  disabled={effectiveToQuarantine === 0}
                  onClick={() =>
                    setPendingApply({
                      ...lastScanRequest,
                      apply: true,
                      keeper_overrides:
                        Object.keys(keeperOverrides).length > 0 ? keeperOverrides : undefined,
                      skip_removals:
                        skippedRemovals.size > 0 ? Array.from(skippedRemovals) : undefined,
                    })
                  }
                  className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-orange-700 disabled:opacity-40"
                >
                  <Archive className="h-4 w-4" /> Áp dụng Quarantine ({effectiveToQuarantine} ảnh)
                </button>
              )}
            </div>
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
              {pagedGroups.map((g) => {
                const gid = typeof g.group_id === "number" ? g.group_id : Number(g.group_id);
                return (
                  <DuplicateGroupCard
                    key={String(g.group_id)}
                    group={g}
                    removalReasons={removalReasons}
                    onZoom={(src, title) => setZoom({ src, title })}
                    editable={report.dry_run && Boolean(lastScanRequest)}
                    keeperOverride={Number.isFinite(gid) ? keeperOverrides[gid] : undefined}
                    skippedPaths={skippedRemovals}
                    onSelectKeeper={handleSelectKeeper}
                    onToggleSkip={handleToggleSkip}
                  />
                );
              })}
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
      const conflictGroups = (report.groups ?? []).filter((g) => g.conflict);
      return (
        <div className="space-y-5">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Xung đột nhãn (Label Conflicts)
          </h2>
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
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Thư viện biểu đồ
          </h2>
          {charts.length === 0 ? (
            emptyState(
              "Chưa có biểu đồ PNG",
              "Chạy quét kèm tùy chọn 'Tạo biểu đồ thống kê PNG' hoặc mở báo cáo có sẵn thư mục charts.",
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
        <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Quarantine &amp; Hoàn tác (Undo)
        </h2>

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
            {manifestEntries.length > 60 && (
              <p className="mt-3 text-xs font-medium text-slate-500 dark:text-slate-400">
                +{manifestEntries.length - 60} mục khác trong manifest.json.
              </p>
            )}
          </div>
        )}
      </div>
    );
  };

  if (authChecking) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#F6F7F9] text-sm font-semibold text-slate-500">
        <img src="/logo.png" alt="VisionCleanse" className="h-12 w-12 animate-pulse rounded-2xl object-contain" />
        <span>Đang kiểm tra phiên đăng nhập...</span>
      </div>
    );
  }

  if (authModalMode) {
    return (
      <AuthView
        lang={publicLang}
        onLangChange={handlePublicLangChange}
        initialMode={authModalMode}
        onAuthenticated={handleAuthenticated}
        onCancel={() => setAuthModalMode(null)}
      />
    );
  }

  if (!authUser) {
    return (
      <LandingView
        lang={publicLang}
        onLangChange={handlePublicLangChange}
        onLogin={() => setAuthModalMode("login")}
        onRegister={() => setAuthModalMode("register")}
      />
    );
  }

  return (
    <div className={dark ? "dark" : ""}>
      <div className="flex min-h-screen flex-col bg-[#F4F5F7] text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
        {/* Top Header Bar (ViVu App style) */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-5 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth < 768) {
                  setMobileMenuOpen((open) => !open);
                } else {
                  setSidebarOpen((open) => !open);
                }
              }}
              title={sidebarOpen ? "Thu gọn thanh bên" : "Mở rộng thanh bên"}
              aria-label={sidebarOpen ? "Thu gọn thanh bên" : "Mở rộng thanh bên"}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setSection("home")}
              className="flex items-center gap-2.5 text-left"
            >
              <img
                src="/logo.png"
                alt="VisionCleanse"
                className="h-9 w-9 rounded-xl object-contain"
              />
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
            <button
              type="button"
              onClick={() => {
                setNotifOpen(false);
                setSection("home");
              }}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm transition ${
                section === "home"
                  ? "bg-orange-50 font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300"
                  : "font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              <Home className="h-4 w-4" />
              Trang chủ
            </button>
            <button
              type="button"
              onClick={() => {
                setNotifOpen(false);
                setSection("community");
              }}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm transition ${
                section === "community"
                  ? "bg-orange-50 font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300"
                  : "font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              <Users className="h-4 w-4" />
              Cộng đồng
            </button>
          </nav>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSection("search");
              setSearchOpen(false);
              setNotifOpen(false);
            }}
            className="relative hidden w-64 md:block xl:w-80"
          >
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={headerSearch}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => window.setTimeout(() => setSearchOpen(false), 180)}
              onChange={(e) => {
                setHeaderSearch(e.target.value);
                setSearchOpen(true);
              }}
              placeholder="Tìm kiếm dataset hoặc người dùng..."
              className="w-full rounded-full border border-slate-200 bg-slate-100/80 py-2 pl-9 pr-4 text-sm text-slate-800 outline-none transition focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
            />
            {searchOpen && headerSearch.trim().length > 0 && (
              <div className="absolute left-0 right-0 top-full z-50 mt-2 max-h-96 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Dataset
                </div>
                {searchResults.datasets.length === 0 ? (
                  <p className="px-2 py-1.5 text-xs text-slate-400">Không tìm thấy dataset nào.</p>
                ) : (
                  searchResults.datasets.map((ds) => (
                    <button
                      key={ds.id}
                      type="button"
                      onMouseDown={() => {
                        setSection("community");
                        setSearchOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-orange-50 dark:hover:bg-orange-500/15"
                    >
                      <span className="truncate font-semibold text-slate-800 dark:text-slate-100">
                        {ds.title}
                      </span>
                      <span className="shrink-0 rounded-full bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-orange-700 dark:bg-orange-500/20 dark:text-orange-300">
                        {ds.format}
                      </span>
                    </button>
                  ))
                )}

                <div className="mt-2 border-t border-slate-100 px-2 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:border-slate-800">
                  Người dùng
                </div>
                {searchResults.users.length === 0 ? (
                  <p className="px-2 py-1.5 text-xs text-slate-400">Không tìm thấy người dùng nào.</p>
                ) : (
                  searchResults.users.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onMouseDown={() => {
                        setViewedUser(
                          u.id === authUser?.id
                            ? null
                            : { id: u.id, username: u.username, display_name: u.display_name, role: u.role, email: "" },
                        );
                        setSection("profile");
                        setSearchOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-orange-50 dark:hover:bg-orange-500/15"
                    >
                      <span className="truncate font-semibold text-slate-800 dark:text-slate-100">
                        {u.display_name}{" "}
                        <span className="font-normal text-slate-400">@{u.username}</span>
                      </span>
                      <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {u.role}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </form>

          <div className="flex items-center gap-1.5">
            {authUser ? (
              <div className="hidden items-center gap-1.5 sm:flex">
                <button
                  type="button"
                  onClick={() => {
                    setViewedUser(null);
                    setSection("profile");
                  }}
                  className="inline-flex items-center gap-2 rounded-full bg-orange-50 py-1 pl-1 pr-3 text-xs font-bold text-orange-700 transition hover:bg-orange-100 dark:bg-orange-500/15 dark:text-orange-300 dark:hover:bg-orange-500/25"
                >
                  {authUser.avatar_url ? (
                    <img
                      src={authUser.avatar_url}
                      alt={authUser.display_name}
                      className="h-6 w-6 rounded-full object-cover ring-1 ring-orange-200"
                    />
                  ) : (
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-orange-600 text-[10px] font-bold text-white">
                      {authUser.display_name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span>{authUser.display_name}</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAuthModalMode("login")}
                  className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700 dark:border-slate-700 dark:text-slate-200"
                >
                  Đăng nhập
                </button>
                <button
                  type="button"
                  onClick={() => setAuthModalMode("register")}
                  className="rounded-xl bg-orange-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-orange-700"
                >
                  Đăng ký
                </button>
              </div>
            )}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  const next = !notifOpen;
                  setNotifOpen(next);
                  if (next && authUser) refreshNotifications();
                }}
                title="Thông báo"
                aria-label="Thông báo"
                className="relative rounded-xl p-2 text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Bell className="h-5 w-5" />
                {unreadNotifCount > 0 && (
                  <span className="absolute right-0.5 top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-orange-600 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white dark:ring-slate-900">
                    {unreadNotifCount > 9 ? "9+" : unreadNotifCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 top-full z-40 mt-2 w-80 rounded-2xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                  <div className="mb-2 flex items-center justify-between gap-2 px-1">
                    <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                      Thông báo
                    </span>
                    <div className="flex items-center gap-2">
                      {authUser && unreadNotifCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            void markAllNotificationsRead()
                              .then(() => {
                                setNotifications((prev) =>
                                  prev.map((item) => ({ ...item, is_read: true })),
                                );
                                setUnreadNotifCount(0);
                              })
                              .catch(() => {});
                          }}
                          className="text-[11px] font-semibold text-orange-600 hover:text-orange-700 dark:text-orange-400"
                        >
                          Đọc hết
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        aria-label="Đóng thông báo"
                        className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  {!authUser ? (
                    <p className="rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                      Đăng nhập để xem thông báo quét và chia sẻ dataset.
                    </p>
                  ) : notifications.length === 0 ? (
                    <p className="rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                      Chưa có thông báo mới.
                    </p>
                  ) : (
                    <div className="max-h-80 space-y-1.5 overflow-y-auto pr-0.5 text-xs">
                      {notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            if (!n.is_read) {
                              setNotifications((prev) =>
                                prev.map((item) =>
                                  item.id === n.id ? { ...item, is_read: true } : item,
                                ),
                              );
                              setUnreadNotifCount((c) => Math.max(0, c - 1));
                              void markNotificationRead(n.id).catch(() => {});
                            }
                            if (n.target_type === "scan") {
                              setSection("yourwork");
                            } else if (n.target_type === "dataset") {
                              setSection("dataset");
                              setDatasetView("mine");
                            }
                            setNotifOpen(false);
                          }}
                          className={`block w-full rounded-xl border px-3 py-2 text-left transition ${
                            n.is_read
                              ? "border-slate-100 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 dark:hover:bg-slate-800"
                              : "border-orange-200 bg-orange-50/70 text-slate-800 hover:bg-orange-50 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-slate-100"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-semibold">{n.title}</span>
                            {!n.is_read && (
                              <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-orange-600" />
                            )}
                          </div>
                          {n.body && (
                            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              {n.body}
                            </p>
                          )}
                          <p className="mt-1 text-[10px] text-slate-400">{n.created_at}</p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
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
              {(authUser
                ? SIDEBAR_ITEMS
                : SIDEBAR_ITEMS.filter((item) => item.id === "community")
              ).map(({ id, label, icon: Icon }) => {
                const active = section === id;
                if (id === "upload") {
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
                              setSection("upload");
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
                              setSection("upload");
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
                          <button
                            type="button"
                            onClick={() => {
                              setScanSource("saved");
                              setSection("upload");
                              setTab("scan");
                            }}
                            className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs transition ${
                              active && scanSource === "saved"
                                ? "bg-orange-100/70 font-bold text-orange-700 dark:bg-orange-500/20 dark:text-orange-300"
                                : "font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                            }`}
                          >
                            <Bookmark className="h-4 w-4 shrink-0" />
                            <span>Import từ đã lưu</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                }
                const itemBadge =
                  id === "dataset" && report
                    ? report.duplicate_groups
                    : id === "yourwork" && runningJobs.length > 0
                      ? runningJobs.length
                      : id === "saved" && savedItems.length + savedPosts.length > 0
                        ? savedItems.length + savedPosts.length
                        : undefined;
                return (
                  <button
                    key={id}
                    type="button"
                    title={sidebarOpen ? undefined : label}
                    onClick={() => {
                      setSection(id);
                      if (id === "profile") setViewedUser(null);
                      if (id === "dataset") {
                        setDatasetView("mine");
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
                        {itemBadge !== undefined && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              active
                                ? "bg-orange-200/70 text-orange-900 dark:bg-orange-500/30 dark:text-orange-100"
                                : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            }`}
                          >
                            {itemBadge}
                          </span>
                        )}
                      </>
                    )}
                  </button>
                );
              })}
            </div>

            {sidebarOpen && (
              authUser ? (
                <div className="mt-auto space-y-2">
                  <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                    <div className="mb-1.5 flex items-center gap-2 font-bold text-slate-700 dark:text-slate-200">
                      <img src="/logo.png" alt="VisionCleanse" className="h-4 w-4 rounded-sm object-contain" />
                      <span>VisionCleanse</span>
                    </div>
                    Luôn chạy Dry-run trước. Khi Apply, file trùng được chuyển vào quarantine kèm manifest.json.
                  </div>
                  <button
                    type="button"
                    onClick={() => setTermsOpen(true)}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-orange-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-orange-400"
                  >
                    <FileText className="h-4 w-4 shrink-0" />
                    <span>Điều khoản sử dụng</span>
                  </button>
                </div>
              ) : (
                <div className="mt-auto space-y-2">
                  <div className="rounded-2xl border border-orange-200 bg-orange-50 p-3.5 text-xs text-orange-900 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-200">
                    <p className="font-bold">Chế độ xem khách</p>
                    <p className="mt-1 text-[11px] leading-relaxed opacity-90">
                      Đăng nhập để upload dataset, chỉnh sửa hồ sơ, lưu mục yêu thích và thao tác xóa/khôi phục.
                    </p>
                    <button
                      type="button"
                      onClick={() => setAuthModalMode("login")}
                      className="mt-2.5 w-full rounded-xl bg-orange-600 py-1.5 text-xs font-bold text-white hover:bg-orange-700"
                    >
                      Đăng nhập ngay
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTermsOpen(true)}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-orange-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-orange-400"
                  >
                    <FileText className="h-4 w-4 shrink-0" />
                    <span>Điều khoản sử dụng</span>
                  </button>
                </div>
              )
            )}
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setTermsOpen(true)}
                title="Điều khoản sử dụng"
                aria-label="Điều khoản sử dụng"
                className="mt-auto flex items-center justify-center rounded-xl p-2.5 text-slate-500 transition hover:bg-slate-100 hover:text-orange-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-orange-400"
              >
                <FileText className="h-4 w-4" />
              </button>
            )}
          </aside>

          <main className="min-w-0 flex-1 p-5 sm:p-7">
            <div className="mx-auto max-w-6xl">
              {section === "dataset" && datasetView === "analysis" && renderDatasetSubTabs()}
              {renderContent()}
            </div>
          </main>
        </div>

        {/* Floating bottom-right background job notification */}
        {bgPanelOpen && bgJobs.length > 0 && (
          <div className="fixed bottom-5 right-5 z-40 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-orange-200 bg-white shadow-xl dark:border-orange-500/30 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-orange-50/80 px-3.5 py-2.5 dark:border-slate-800 dark:bg-orange-500/10">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                {runningJobs.length > 0 ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-orange-600" />
                    <span>Đang chạy ngầm ({runningJobs.length})</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Tác vụ hoàn tất</span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setBgPanelMinimized((v) => !v)}
                  title={bgPanelMinimized ? "Mở rộng" : "Thu gọn"}
                  aria-label={bgPanelMinimized ? "Mở rộng" : "Thu gọn"}
                  className="rounded-md p-1 text-slate-500 hover:bg-white hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${bgPanelMinimized ? "rotate-180" : ""}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => setBgPanelOpen(false)}
                  title="Đóng"
                  aria-label="Đóng"
                  className="rounded-md p-1 text-slate-500 hover:bg-white hover:text-slate-800 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {!bgPanelMinimized && (
              <>
                <div className="max-h-48 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                  {bgJobs.slice(0, 3).map((job) => (
                    <div key={job.id} className="px-3.5 py-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-slate-800 dark:text-slate-100">
                            {job.name}
                          </p>
                          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {job.status === "running"
                              ? job.detail || "Đang xử lý..."
                              : job.status === "done"
                                ? `${job.images ?? 0} ảnh · Xong`
                                : "Lỗi xử lý"}
                          </p>
                        </div>
                        {job.status === "running" ? (
                          <span className="shrink-0 font-bold text-orange-600 dark:text-orange-400">
                            {job.progress ?? 0}%
                          </span>
                        ) : job.status === "done" ? (
                          <button
                            type="button"
                            onClick={() => openJobResult(job)}
                            className="shrink-0 rounded-lg bg-orange-50 px-2.5 py-1 text-[11px] font-bold text-orange-700 hover:bg-orange-100 dark:bg-orange-500/15 dark:text-orange-300"
                          >
                            Xem
                          </button>
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-500" />
                        )}
                      </div>
                      {job.status === "running" && (
                        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-orange-100 dark:bg-orange-500/20">
                          <div
                            className="h-full rounded-full bg-orange-500 transition-all duration-300"
                            style={{ width: `${Math.max(4, job.progress ?? 0)}%` }}
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSection("yourwork");
                    setBgPanelMinimized(true);
                  }}
                  className="block w-full border-t border-slate-100 bg-slate-50 px-3.5 py-2 text-center text-[11px] font-bold text-orange-600 transition hover:bg-orange-50 dark:border-slate-800 dark:bg-slate-800/50 dark:text-orange-400 dark:hover:bg-orange-500/10"
                >
                  Xem trong Your Work
                </button>
              </>
            )}
          </div>
        )}

        {/* Toast */}
        {toast && (
          <div
            className={`fixed right-5 z-50 rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-lg transition-all ${
              bgPanelOpen && bgJobs.length > 0
                ? bgPanelMinimized
                  ? "bottom-16"
                  : "bottom-56"
                : "bottom-5"
            } ${
              toast.kind === "ok" ? "bg-emerald-600" : "bg-red-600"
            }`}
          >
            {toast.msg}
          </div>
        )}

        {/* Mobile Navigation Drawer (<768px) */}
        {mobileMenuOpen && (
          <div
            className="fixed inset-0 z-50 flex md:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Menu điều hướng"
          >
            <div
              className="fixed inset-0 bg-black/50 backdrop-blur-xs"
              onClick={() => setMobileMenuOpen(false)}
            />
            <nav className="relative z-10 flex w-64 max-w-[80vw] flex-col gap-1 bg-white p-4 shadow-2xl dark:bg-slate-900">
              <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
                <span className="text-sm font-extrabold text-slate-900 dark:text-white">VisionCleanse</span>
                <button
                  type="button"
                  aria-label="Đóng menu"
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSection("home");
                  setMobileMenuOpen(false);
                }}
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold ${
                  section === "home"
                    ? "bg-orange-600 text-white"
                    : "text-slate-700 hover:bg-orange-50 dark:text-slate-200 dark:hover:bg-slate-800"
                }`}
              >
                <Home className="h-4 w-4" /> Trang chủ
              </button>
              {SIDEBAR_ITEMS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setSection(id);
                    if (id === "profile") setViewedUser(null);
                    if (id === "dataset") setDatasetView("mine");
                    setMobileMenuOpen(false);
                  }}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold ${
                    section === id
                      ? "bg-orange-600 text-white"
                      : "text-slate-700 hover:bg-orange-50 dark:text-slate-200 dark:hover:bg-slate-800"
                  }`}
                >
                  <Icon className="h-4 w-4" /> {label}
                </button>
              ))}
            </nav>
          </div>
        )}

        {/* Modal: Load report.json */}
        {loadModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-label="Mở báo cáo report.json"
            onClick={() => setLoadModalOpen(false)}
          >
            <div
              className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900"
              onClick={(e) => e.stopPropagation()}
            >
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
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-label="Xác nhận áp dụng Quarantine"
            onClick={() => setPendingApply(null)}
          >
            <div
              className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900"
              onClick={(e) => e.stopPropagation()}
            >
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
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-label="Khôi phục toàn bộ quarantine"
            onClick={() => setConfirmRestore(false)}
          >
            <div
              className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900"
              onClick={(e) => e.stopPropagation()}
            >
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
        <ShareDatasetModal
          dataset={shareTarget}
          onClose={() => setShareTarget(null)}
          onNotify={showToast}
        />
        <TermsModal
          open={termsOpen}
          onClose={() => setTermsOpen(false)}
          lang={defaultLang === "en" ? "en" : "vi"}
        />
      </div>
    </div>
  );
}
