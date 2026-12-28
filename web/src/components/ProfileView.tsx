import { useEffect, useMemo, useState } from "react";
import {
  Award,
  BookOpen,
  CheckCircle2,
  Database,
  GitBranch,
  GitPullRequest,
  HeartHandshake,
  Link2,
  Loader2,
  Mail,
  MapPin,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { fetchProfile, updateProfile } from "../api";
import type { CleanReport, ProfileAchievement, ProfilePinnedItem, UserProfileRecord } from "../types";

interface ProfileViewProps {
  report: CleanReport | null;
  recentCount: number;
  savedCount: number;
  onOpenDataset: () => void;
  onOpenUpload: () => void;
}

const MONTHS = ["Th1", "Th2", "Th3", "Th4", "Th5", "Th6", "Th7", "Th8", "Th9", "Th10", "Th11", "Th12"];

const PINNED_ITEMS = [
  {
    name: "vision-cleanse",
    badge: "Public",
    desc: "Phát hiện trùng lặp (MD5, pHash, dHash) và ngăn rò rỉ train/val/test cho dataset Computer Vision.",
    tag: "Python · YOLO",
    dot: "bg-orange-500",
    forked: "Forked from MinhTriTM/vision-cleanse",
  },
  {
    name: "vn-traffic-detection",
    badge: "Public",
    desc: "Dataset nhận diện phương tiện giao thông đô thị VN gắn nhãn xe máy, ô tô, xe buýt theo chuẩn YOLOv8.",
    tag: "YOLO · 12.4k ảnh",
    dot: "bg-amber-500",
    forked: null,
  },
  {
    name: "rice-leaf-classifier",
    badge: "Public",
    desc: "Phân loại bệnh lá lúa kèm bảng mô tả song ngữ Việt–Anh phục vụ thực nghiệm môn Xử lý ảnh.",
    tag: "Classification",
    dot: "bg-emerald-500",
    forked: null,
  },
  {
    name: "crowdhuman-benchmark",
    badge: "Internal",
    desc: "Tập kiểm thử mật độ người đông định dạng COCO JSON để đánh giá ngưỡng pHash/dHash và xung đột nhãn.",
    tag: "COCO · JSON",
    dot: "bg-sky-500",
    forked: null,
  },
];

// Deterministic activity intensity grid (7 rows x 36 weeks) in orange theme
function buildActivityGrid(seedBoost: number): number[][] {
  const rows = 7;
  const cols = 36;
  const grid: number[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: number[] = [];
    for (let c = 0; c < cols; c++) {
      // Slightly denser toward recent weeks (right side), like the GitHub profile screenshot
      if (c < cols - 12 && (r * 13 + c * 7) % 19 !== 0) {
        row.push(0);
      } else {
        const val = (r * 7 + c * 11 + seedBoost) % 9;
        if (val <= 2) row.push(0);
        else if (val <= 4) row.push(1);
        else if (val <= 6) row.push(2);
        else if (val === 7) row.push(3);
        else row.push(4);
      }
    }
    grid.push(row);
  }
  return grid;
}

const CELL_COLORS = [
  "bg-slate-100 dark:bg-slate-800",
  "bg-orange-200 dark:bg-orange-900/60",
  "bg-orange-300 dark:bg-orange-700/70",
  "bg-orange-500 dark:bg-orange-500",
  "bg-orange-600 dark:bg-orange-400",
];

const FALLBACK_ACHIEVEMENTS: ProfileAchievement[] = [
  {
    id: "dry-run-safe",
    title: "Dry-run Safe",
    description: "Hoàn thành phiên quét kiểm tra an toàn trước khi quarantine.",
    icon_name: "shield-check",
    badge_color: "from-orange-500 to-amber-400",
    level_count: 2,
  },
  {
    id: "clean-streak",
    title: "Clean Streak",
    description: "Duy trì hoạt động làm sạch dataset nhiều ngày liên tiếp.",
    icon_name: "sparkles",
    badge_color: "from-amber-400 to-yellow-300",
    level_count: 1,
  },
  {
    id: "dataset-pioneer",
    title: "Người tiên phong Dataset",
    description: "Chia sẻ bộ dữ liệu sạch, đầy đủ giấy phép lên Cộng đồng.",
    icon_name: "database",
    badge_color: "from-orange-500 to-orange-300",
    level_count: 1,
  },
  {
    id: "community-mentor",
    title: "Cố vấn Cộng đồng",
    description: "Viết hướng dẫn, chia sẻ preset và hỗ trợ thành viên.",
    icon_name: "heart-handshake",
    badge_color: "from-amber-500 to-orange-400",
    level_count: 1,
  },
  {
    id: "label-guardian",
    title: "Người giữ chuẩn nhãn",
    description: "Rà soát và xử lý chính xác các nhóm xung đột nhãn.",
    icon_name: "check-circle",
    badge_color: "from-emerald-500 to-teal-400",
    level_count: 3,
  },
  {
    id: "open-source-hero",
    title: "Cống hiến mã nguồn mở",
    description: "Đóng góp mã nguồn, benchmark hoặc báo lỗi cho VisionCleanse.",
    icon_name: "git-pull-request",
    badge_color: "from-rose-500 to-orange-400",
    level_count: 1,
  },
];

function achievementIcon(name: string) {
  switch (name) {
    case "shield-check":
      return ShieldCheck;
    case "sparkles":
      return Sparkles;
    case "database":
      return Database;
    case "heart-handshake":
      return HeartHandshake;
    case "check-circle":
      return CheckCircle2;
    case "git-pull-request":
      return GitPullRequest;
    default:
      return Award;
  }
}

export default function ProfileView({
  report,
  recentCount,
  savedCount,
  onOpenDataset,
  onOpenUpload,
}: ProfileViewProps) {
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);
  const [profile, setProfile] = useState<UserProfileRecord | null>(null);
  const [displayName, setDisplayName] = useState("Người dùng VisionCleanse");
  const [handle, setHandle] = useState("vision_user");
  const [bio, setBio] = useState("Làm sạch & kiểm định dataset Computer Vision | Dong Thap University");
  const [location, setLocation] = useState("Cao Lãnh, Đồng Tháp");
  const [email, setEmail] = useState("user@visioncleanse.local");
  const [selectedYear, setSelectedYear] = useState(2026);

  useEffect(() => {
    let active = true;
    fetchProfile("local")
      .then((data) => {
        if (!active) return;
        setProfile(data);
        setDisplayName(data.display_name);
        setHandle(data.username);
        setBio(data.bio);
        setLocation(data.location);
        setEmail(data.email);
        if (data.activity_summaries.length > 0) {
          setSelectedYear(data.activity_summaries[0].year);
        }
      })
      .catch((err) => {
        if (!active) return;
        setFeedback({
          msg: `Chưa kết nối được API SQLite (${err instanceof Error ? err.message : "offline"}) — hiển thị dữ liệu mặc định.`,
          kind: "err",
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSaveProfile = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await updateProfile(
        { display_name: displayName, bio, location, email },
        "local",
      );
      setProfile(updated);
      setDisplayName(updated.display_name);
      setBio(updated.bio);
      setLocation(updated.location);
      setEmail(updated.email);
      setEditing(false);
      setFeedback({ msg: "Đã lưu hồ sơ vào SQLite thành công!", kind: "ok" });
    } catch (err) {
      setFeedback({
        msg: err instanceof Error ? err.message : "Lỗi khi lưu hồ sơ.",
        kind: "err",
      });
    } finally {
      setSaving(false);
    }
  };

  const pinnedList: ProfilePinnedItem[] = profile?.pinned_items?.length
    ? profile.pinned_items
    : PINNED_ITEMS.map((item, idx) => ({
        id: `fallback-${idx}`,
        title: item.name,
        description: item.desc,
        visibility: item.badge,
        forked_from: item.forked,
        tag_label: item.tag,
        dot_color: item.dot,
      }));

  const grid = useMemo(() => buildActivityGrid(recentCount + savedCount), [recentCount, savedCount]);
  const totalActions = 128 + recentCount * 12 + savedCount * 4 + (report ? 18 : 0);
  const followers = profile?.followers_count ?? 12;
  const following = profile?.following_count ?? 5;
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("") || "VC";

  return (
    <div className="grid gap-8 lg:grid-cols-[290px_minmax(0,1fr)]">
      {/* Left Sidebar Profile Column (GitHub style) */}
      <aside className="space-y-5">
        <div className="relative mx-auto w-56 lg:mx-0 lg:w-64">
          <div className="flex aspect-square w-full items-center justify-center rounded-full border-4 border-orange-200 bg-gradient-to-br from-orange-500 via-orange-400 to-amber-200 text-6xl font-black text-white shadow-lg dark:border-orange-500/40">
            {loading ? <Loader2 className="h-12 w-12 animate-spin" /> : initials}
          </div>
          <span
            title="Đang hoạt động"
            className="absolute bottom-5 right-3 flex h-10 w-10 items-center justify-center rounded-full border-2 border-white bg-orange-600 text-white shadow-md dark:border-slate-950"
          >
            <Sparkles className="h-4 w-4" />
          </span>
        </div>

        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            {displayName}
          </h1>
          <p className="text-base font-medium text-slate-500 dark:text-slate-400">{handle}</p>
        </div>

        {editing ? (
          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Tên hiển thị"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <textarea
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Giới thiệu ngắn"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Địa điểm"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm outline-none focus:border-orange-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveProfile()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-orange-600 py-1.5 text-xs font-bold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {saving ? "Đang lưu..." : "Lưu hồ sơ vào DB"}
            </button>
          </div>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">{bio}</p>
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 shadow-xs transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
            >
              Chỉnh sửa hồ sơ
            </button>
          </>
        )}

        {feedback && (
          <p
            className={`rounded-xl px-3 py-2 text-xs font-medium ${
              feedback.kind === "ok"
                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                : "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300"
            }`}
          >
            {feedback.msg}
          </p>
        )}

        <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
          <Users className="h-4 w-4 text-slate-400" />
          <span>
            <b className="text-slate-900 dark:text-white">{followers}</b> follower ·{" "}
            <b className="text-slate-900 dark:text-white">{following}</b> following
          </span>
        </div>

        <ul className="space-y-2 border-t border-slate-200 pt-4 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
          <li className="flex items-center gap-2.5">
            <MapPin className="h-4 w-4 shrink-0 text-slate-400" />
            <span>{location}</span>
          </li>
          <li className="flex items-center gap-2.5">
            <Mail className="h-4 w-4 shrink-0 text-slate-400" />
            <span className="truncate">{email}</span>
          </li>
          <li className="flex items-center gap-2.5">
            <Link2 className="h-4 w-4 shrink-0 text-slate-400" />
            <span className="truncate text-orange-600 dark:text-orange-400">
              github.com/diamondboyy06
            </span>
          </li>
        </ul>

        {/* Achievements */}
        <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Huy hiệu &amp; Cống hiến cộng đồng
            </h3>
            <span className="rounded-full bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
              {(profile?.achievements?.length ? profile.achievements : FALLBACK_ACHIEVEMENTS).length}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {(profile?.achievements?.length ? profile.achievements : FALLBACK_ACHIEVEMENTS).map(
              (ach) => {
                const Icon = achievementIcon(ach.icon_name);
                return (
                  <div
                    key={ach.id}
                    title={`${ach.title} — ${ach.description}`}
                    className={`relative flex h-13 w-13 cursor-help items-center justify-center rounded-full bg-gradient-to-br ${ach.badge_color} text-white shadow-sm ring-2 ring-white transition hover:scale-110 dark:ring-slate-900`}
                  >
                    <Icon className="h-5 w-5" />
                    {ach.level_count > 1 && (
                      <span className="absolute -bottom-1 -right-1 rounded-full bg-white px-1.5 py-0.5 text-[10px] font-bold text-orange-700 shadow-xs ring-1 ring-orange-200 dark:bg-slate-900 dark:text-orange-300">
                        x{ach.level_count}
                      </span>
                    )}
                  </div>
                );
              },
            )}
          </div>
        </div>
      </aside>

      {/* Right Main Column */}
      <div className="min-w-0 space-y-6">
        {/* Pinned datasets / repositories */}
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Dataset &amp; Dự án đã ghim
            </h2>
            <button
              type="button"
              onClick={onOpenUpload}
              className="text-xs font-semibold text-orange-600 hover:underline dark:text-orange-400"
            >
              Upload dataset mới
            </button>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {pinnedList.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={onOpenDataset}
                className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-4 text-left shadow-xs transition hover:border-orange-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-orange-500/50"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 truncate text-sm font-bold text-orange-600 dark:text-orange-400">
                      <BookOpen className="h-4 w-4 shrink-0 text-slate-400" />
                      {item.title}
                    </span>
                    <span className="shrink-0 rounded-full border border-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-500 dark:border-slate-700 dark:text-slate-400">
                      {item.visibility}
                    </span>
                  </div>
                  {item.forked_from && (
                    <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-slate-400">
                      <GitBranch className="h-3 w-3" /> {item.forked_from}
                    </p>
                  )}
                  <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {item.description}
                  </p>
                </div>
                <div className="mt-3 flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <span className={`h-2.5 w-2.5 rounded-full ${item.dot_color}`} />
                  <span>{item.tag_label}</span>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Activity Heatmap */}
        <section className="flex flex-col gap-4 xl:flex-row">
          <div className="min-w-0 flex-1 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {totalActions} hoạt động trong năm {selectedYear}
              </h2>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Quét · Kiểm tra · Đăng bài
              </span>
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="mb-1.5 flex justify-between pl-8 text-[10px] font-medium text-slate-400">
                {MONTHS.map((m) => (
                  <span key={m}>{m}</span>
                ))}
              </div>
              <div className="flex gap-2">
                <div className="flex flex-col justify-between py-0.5 text-[10px] font-medium text-slate-400">
                  <span>T2</span>
                  <span>T4</span>
                  <span>T6</span>
                </div>
                <div className="grid flex-1 grid-rows-7 gap-1">
                  {grid.map((row, rIdx) => (
                    <div key={rIdx} className="flex gap-1">
                      {row.map((level, cIdx) => (
                        <span
                          key={cIdx}
                          className={`h-3 w-3 shrink-0 rounded-[3px] ${CELL_COLORS[level]}`}
                        />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>{recentCount} phiên quét trong phiên hiện tại</span>
              <div className="flex items-center gap-1">
                <span>Ít</span>
                {CELL_COLORS.map((cls, i) => (
                  <span key={i} className={`h-2.5 w-2.5 rounded-[2px] ${cls}`} />
                ))}
                <span>Nhiều</span>
              </div>
            </div>
          </div>

          {/* Year selector pill column */}
          <div className="flex flex-row gap-1.5 xl:w-24 xl:flex-col">
            {[2026, 2025].map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => setSelectedYear(y)}
                className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                  selectedYear === y
                    ? "bg-orange-600 text-white shadow-sm"
                    : "text-slate-600 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800"
                }`}
              >
                {y}
              </button>
            ))}
          </div>
        </section>

        {/* Activity Overview + 4-axis cross chart */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <h2 className="mb-4 text-sm font-bold text-slate-900 dark:text-white">
            Tổng quan hoạt động
          </h2>
          <div className="grid gap-6 md:grid-cols-2 md:items-center">
            <div className="space-y-3 text-sm">
              <div className="flex items-start gap-2.5">
                <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <p className="text-slate-600 dark:text-slate-300">
                  Đang đóng góp vào{" "}
                  <span className="font-semibold text-orange-600 dark:text-orange-400">
                    MinhTriTM/vision-cleanse
                  </span>
                  ,{" "}
                  <span className="font-semibold text-orange-600 dark:text-orange-400">
                    vn-traffic-detection
                  </span>{" "}
                  và {Math.max(2, savedCount)} dataset đã lưu khác.
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-2 text-center">
                <div className="rounded-xl bg-orange-50/80 p-2.5 dark:bg-orange-500/10">
                  <div className="text-lg font-extrabold text-orange-600 dark:text-orange-400">
                    {recentCount}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Lần quét</div>
                </div>
                <div className="rounded-xl bg-orange-50/80 p-2.5 dark:bg-orange-500/10">
                  <div className="text-lg font-extrabold text-orange-600 dark:text-orange-400">
                    {savedCount}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Đã lưu</div>
                </div>
                <div className="rounded-xl bg-orange-50/80 p-2.5 dark:bg-orange-500/10">
                  <div className="text-lg font-extrabold text-orange-600 dark:text-orange-400">
                    {report?.images_found ?? 0}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Ảnh đã quét</div>
                </div>
              </div>
            </div>

            {/* 4-axis cross chart (orange GitHub style) */}
            <div className="flex items-center justify-center">
              <svg viewBox="0 0 260 180" className="h-44 w-full max-w-[260px]">
                {/* Axes */}
                <line x1="130" y1="28" x2="130" y2="152" stroke="#fdba74" strokeWidth="2" />
                <line x1="62" y1="90" x2="198" y2="90" stroke="#fdba74" strokeWidth="2" />
                {/* Active highlight bars */}
                <line x1="62" y1="90" x2="130" y2="90" stroke="#ea580c" strokeWidth="3.5" strokeLinecap="round" />
                <line x1="130" y1="90" x2="130" y2="140" stroke="#ea580c" strokeWidth="3.5" strokeLinecap="round" />
                {/* Center + points */}
                <circle cx="130" cy="90" r="4.5" fill="#fff" stroke="#ea580c" strokeWidth="2.5" />
                <circle cx="62" cy="90" r="3.5" fill="#ea580c" />
                <circle cx="130" cy="140" r="3.5" fill="#ea580c" />
                {/* Labels */}
                <text x="130" y="18" textAnchor="middle" className="fill-slate-500 text-[10px] font-medium">
                  Kiểm duyệt
                </text>
                <text x="130" y="169" textAnchor="middle" className="fill-slate-600 text-[10px] font-semibold">
                  Xử lý trùng · 20%
                </text>
                <text x="52" y="88" textAnchor="end" className="fill-slate-700 text-[10px] font-bold">
                  80%
                </text>
                <text x="52" y="100" textAnchor="end" className="fill-slate-500 text-[10px]">
                  Quét ảnh
                </text>
                <text x="208" y="94" textAnchor="start" className="fill-slate-500 text-[10px]">
                  Bài đăng
                </text>
              </svg>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
