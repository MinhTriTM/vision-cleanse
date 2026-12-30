import { useEffect, useRef, useState } from "react";
import {
  Award,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  Database,
  GitBranch,
  GitPullRequest,
  HeartHandshake,
  Link2,
  Loader2,
  Mail,
  MapPin,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  addPinnedItem,
  addSocialLink,
  addUserSkill,
  deletePinnedItem,
  deleteSocialLink,
  deleteUserSkill,
  fetchProfile,
  followUser,
  unfollowUser,
  updateProfile,
  uploadProfileAvatar,
} from "../api";
import type { AuthUser, CleanReport, UserProfileRecord } from "../types";

const PRESET_AVATARS = [
  { id: "owl", label: "Cú mèo", url: "/avatars/owl.jpg" },
  { id: "fox", label: "Cáo", url: "/avatars/fox.jpg" },
  { id: "cat", label: "Mèo tam thể", url: "/avatars/cat.jpg" },
  { id: "corgi", label: "Corgi", url: "/avatars/corgi.jpg" },
  { id: "panda", label: "Gấu trúc", url: "/avatars/panda.jpg" },
  { id: "rabbit", label: "Thỏ trắng", url: "/avatars/rabbit.jpg" },
  { id: "bear", label: "Gấu nâu", url: "/avatars/bear.jpg" },
  { id: "penguin", label: "Cánh cụt", url: "/avatars/penguin.jpg" },
  { id: "red_panda", label: "Gấu trúc đỏ", url: "/avatars/red_panda.jpg" },
  { id: "otter", label: "Rái cá", url: "/avatars/otter.jpg" },
];

interface ProfileViewProps {
  user: AuthUser;
  currentUserId?: string;
  readOnly?: boolean;
  onBackToOwnProfile?: () => void;
  report: CleanReport | null;
  recentCount: number;
  savedCount: number;
  onOpenDataset: () => void;
  onOpenUpload: () => void;
  onAvatarChange?: (avatarUrl: string) => void;
}

const MONTHS = ["Th1", "Th2", "Th3", "Th4", "Th5", "Th6", "Th7", "Th8", "Th9", "Th10", "Th11", "Th12"];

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
  user,
  currentUserId,
  readOnly = false,
  onBackToOwnProfile,
  report,
  recentCount,
  savedCount,
  onOpenDataset,
  onOpenUpload,
  onAvatarChange,
}: ProfileViewProps) {
  const [editing, setEditing] = useState(false);
  const [avatarModalOpen, setAvatarModalOpen] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState(user.avatar_url ?? "");
  const [selectedPreset, setSelectedPreset] = useState(user.avatar_url ?? "");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState("");
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ msg: string; kind: "ok" | "err" } | null>(null);
  const [profile, setProfile] = useState<UserProfileRecord | null>(null);
  const [displayName, setDisplayName] = useState(user.display_name);
  const [bio, setBio] = useState("");
  const [location, setLocation] = useState("");
  const [email, setEmail] = useState(user.email);
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [followBusy, setFollowBusy] = useState(false);

  // Social links CRUD state
  const [addingLink, setAddingLink] = useState(false);
  const [linkPlatform, setLinkPlatform] = useState<"github" | "orcid" | "facebook" | "linkedin" | "scholar" | "kaggle" | "website">("github");
  const [linkLabel, setLinkLabel] = useState("");
  const [linkUrl, setLinkUrl] = useState("");

  // Pinned items CRUD state
  const [addingPin, setAddingPin] = useState(false);
  const [pinTitle, setPinTitle] = useState("");
  const [pinDesc, setPinDesc] = useState("");
  const [pinTag, setPinTag] = useState("YOLO");
  const [pinVis, setPinVis] = useState<"Public" | "Internal" | "Private">("Public");

  // Skills CRUD state
  const [addingSkill, setAddingSkill] = useState(false);
  const [newSkill, setNewSkill] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchProfile(user.id)
      .then((data) => {
        if (!active) return;
        setProfile(data);
        setDisplayName(data.display_name);
        setBio(data.bio);
        setLocation(data.location);
        setEmail(data.email);
        setAvatarUrl(data.avatar_url ?? "");
        setSelectedPreset(data.avatar_url ?? "");
        if (data.activity_summaries.length > 0) {
          setSelectedYear(data.activity_summaries[0].year);
        }
      })
      .catch((err) => {
        if (!active) return;
        setFeedback({
          msg: err instanceof Error ? err.message : "Không tải được hồ sơ.",
          kind: "err",
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.id]);

  const handleSaveProfile = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await updateProfile(
        { display_name: displayName, bio, location, email, avatar_url: avatarUrl || undefined },
        user.id,
      );
      setProfile(updated);
      setDisplayName(updated.display_name);
      setBio(updated.bio);
      setLocation(updated.location);
      setEmail(updated.email);
      setAvatarUrl(updated.avatar_url ?? "");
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

  const handleSavePresetAvatar = async (url: string) => {
    setAvatarBusy(true);
    setAvatarError("");
    try {
      const updated = await updateProfile(
        { display_name: displayName, bio, location, email, avatar_url: url },
        user.id,
      );
      const nextUrl = updated.avatar_url ?? url;
      setProfile(updated);
      setAvatarUrl(nextUrl);
      setSelectedPreset(nextUrl);
      onAvatarChange?.(nextUrl);
      setAvatarModalOpen(false);
      setFeedback({ msg: "Đã cập nhật ảnh đại diện!", kind: "ok" });
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "Không lưu được ảnh đại diện.");
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleUploadAvatarFile = async (file: File | undefined) => {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setAvatarError("Chỉ hỗ trợ ảnh PNG, JPG hoặc WebP.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setAvatarError("Ảnh đại diện tối đa 2 MB.");
      return;
    }
    setAvatarBusy(true);
    setAvatarError("");
    try {
      const res = await uploadProfileAvatar(user.id, file);
      setAvatarUrl(res.avatar_url);
      setSelectedPreset(res.avatar_url);
      setProfile((prev) => (prev ? { ...prev, avatar_url: res.avatar_url } : prev));
      onAvatarChange?.(res.avatar_url);
      setAvatarModalOpen(false);
      setFeedback({ msg: "Đã tải lên ảnh đại diện mới!", kind: "ok" });
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : "Tải ảnh lên thất bại.");
    } finally {
      setAvatarBusy(false);
      if (avatarInputRef.current) avatarInputRef.current.value = "";
    }
  };

  const pinnedList = profile?.pinned_items ?? [];
  const achievements = profile?.achievements ?? [];
  const socialLinks = profile?.social_links ?? [];
  const skills = profile?.skills ?? [];
  const followers = profile?.followers_count ?? 0;
  const following = profile?.following_count ?? 0;
  const isFollowing = Boolean(profile?.is_following);

  const handleToggleFollow = async () => {
    if (!profile || followBusy) return;
    setFollowBusy(true);
    try {
      const res = isFollowing ? await unfollowUser(user.id) : await followUser(user.id);
      setProfile((prev) =>
        prev
          ? { ...prev, is_following: res.is_following, followers_count: res.followers_count }
          : prev,
      );
    } catch (err) {
      setFeedback({ msg: err instanceof Error ? err.message : "Thao tác thất bại.", kind: "err" });
    } finally {
      setFollowBusy(false);
    }
  };

  const handleAddSocialLink = async () => {
    try {
      const created = await addSocialLink(user.id, {
        platform: linkPlatform,
        label: linkLabel.trim(),
        url: linkUrl.trim(),
      });
      setProfile((prev) =>
        prev ? { ...prev, social_links: [...prev.social_links, created] } : prev,
      );
      setLinkLabel("");
      setLinkUrl("");
      setAddingLink(false);
      setFeedback({ msg: "Đã thêm liên kết.", kind: "ok" });
    } catch (err) {
      setFeedback({ msg: err instanceof Error ? err.message : "Không thể thêm liên kết.", kind: "err" });
    }
  };

  const handleRemoveSocialLink = async (linkId?: string) => {
    if (!linkId) return;
    try {
      await deleteSocialLink(user.id, linkId);
      setProfile((prev) =>
        prev ? { ...prev, social_links: prev.social_links.filter((l) => l.id !== linkId) } : prev,
      );
    } catch (err) {
      setFeedback({ msg: err instanceof Error ? err.message : "Không thể xóa liên kết.", kind: "err" });
    }
  };

  const handleAddPinned = async () => {
    try {
      const created = await addPinnedItem(user.id, {
        title: pinTitle.trim(),
        description: pinDesc.trim(),
        tag_label: pinTag.trim() || "YOLO",
        visibility: pinVis,
      });
      setProfile((prev) =>
        prev ? { ...prev, pinned_items: [...prev.pinned_items, created] } : prev,
      );
      setPinTitle("");
      setPinDesc("");
      setAddingPin(false);
      setFeedback({ msg: "Đã ghim mục mới.", kind: "ok" });
    } catch (err) {
      setFeedback({ msg: err instanceof Error ? err.message : "Không thể ghim mục.", kind: "err" });
    }
  };

  const handleRemovePinned = async (itemId: string) => {
    try {
      await deletePinnedItem(user.id, itemId);
      setProfile((prev) =>
        prev ? { ...prev, pinned_items: prev.pinned_items.filter((p) => p.id !== itemId) } : prev,
      );
    } catch (err) {
      setFeedback({ msg: err instanceof Error ? err.message : "Không thể bỏ ghim.", kind: "err" });
    }
  };

  const handleAddSkill = async () => {
    const val = newSkill.trim();
    if (!val) return;
    try {
      await addUserSkill(user.id, val);
      setProfile((prev) =>
        prev && !prev.skills.includes(val) ? { ...prev, skills: [...prev.skills, val].sort() } : prev,
      );
      setNewSkill("");
      setAddingSkill(false);
    } catch (err) {
      setFeedback({ msg: err instanceof Error ? err.message : "Không thể thêm kỹ năng.", kind: "err" });
    }
  };

  const handleRemoveSkill = async (sk: string) => {
    try {
      await deleteUserSkill(user.id, sk);
      setProfile((prev) =>
        prev ? { ...prev, skills: prev.skills.filter((s) => s !== sk) } : prev,
      );
    } catch (err) {
      setFeedback({ msg: err instanceof Error ? err.message : "Không thể xóa kỹ năng.", kind: "err" });
    }
  };
  const initials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(-2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "VC";

  const summaryForYear = profile?.activity_summaries.find((s) => s.year === selectedYear);

  return (
    <div className="grid gap-8 lg:grid-cols-[290px_minmax(0,1fr)]">
      {/* Left Column */}
      <aside className="space-y-5">
        <div className="relative mx-auto w-56 lg:mx-0 lg:w-64">
          <button
            type="button"
            disabled={readOnly}
            onClick={() => {
              if (readOnly) return;
              setSelectedPreset(avatarUrl);
              setAvatarError("");
              setAvatarModalOpen(true);
            }}
            title={readOnly ? displayName : "Chỉnh ảnh đại diện"}
            aria-label={readOnly ? displayName : "Chỉnh ảnh đại diện"}
            className="group relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-full border-4 border-orange-200 bg-gradient-to-br from-orange-500 via-orange-400 to-amber-200 text-6xl font-black text-white shadow-lg transition hover:border-orange-400 disabled:cursor-default disabled:hover:border-orange-200 dark:border-orange-500/40"
          >
            {loading ? (
              <Loader2 className="h-12 w-12 animate-spin" />
            ) : avatarUrl ? (
              <img
                src={avatarUrl}
                alt={displayName}
                className="h-full w-full object-cover"
              />
            ) : (
              initials
            )}
            {!readOnly && (
              <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-slate-950/45 text-xs font-bold text-white opacity-0 transition group-hover:opacity-100">
                <Camera className="h-6 w-6" />
                Đổi ảnh
              </span>
            )}
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={() => {
                setSelectedPreset(avatarUrl);
                setAvatarError("");
                setAvatarModalOpen(true);
              }}
              title="Chỉnh ảnh đại diện"
              aria-label="Chỉnh ảnh đại diện"
              className="absolute bottom-4 right-2 flex h-11 w-11 items-center justify-center overflow-hidden rounded-full border-2 border-orange-200 bg-white text-orange-600 shadow-md transition hover:scale-105 hover:border-orange-400 dark:border-slate-800 dark:bg-slate-900 dark:text-orange-400"
            >
              <Camera className="h-5 w-5" />
            </button>
          )}
        </div>

        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white">
            {displayName}
          </h1>
          <p className="text-base font-medium text-slate-500 dark:text-slate-400">
            @{profile?.username ?? user.username}
          </p>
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
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="flex-1 rounded-lg border border-slate-200 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveProfile()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-orange-600 py-1.5 text-xs font-bold text-white hover:bg-orange-700 disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {saving ? "Đang lưu..." : "Lưu thay đổi"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              {bio || "Chưa có giới thiệu ngắn."}
            </p>
            {readOnly ? (
              <div className="space-y-2">
                {currentUserId && currentUserId !== user.id && (
                  <button
                    type="button"
                    disabled={followBusy}
                    onClick={() => void handleToggleFollow()}
                    className={`inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold shadow-xs transition disabled:opacity-60 ${
                      isFollowing
                        ? "border border-orange-300 bg-orange-50 text-orange-700 hover:bg-orange-100 dark:border-orange-500/40 dark:bg-orange-500/15 dark:text-orange-300"
                        : "bg-orange-600 text-white hover:bg-orange-700"
                    }`}
                  >
                    {isFollowing ? <UserCheck className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
                    {isFollowing ? "Đang theo dõi" : "Theo dõi"}
                  </button>
                )}
                {onBackToOwnProfile && (
                  <button
                    type="button"
                    onClick={onBackToOwnProfile}
                    className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 shadow-xs transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    ← Quay về hồ sơ của bạn
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 shadow-xs transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                Chỉnh sửa hồ sơ
              </button>
            )}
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
          {location && (
            <li className="flex items-center gap-2.5">
              <MapPin className="h-4 w-4 shrink-0 text-slate-400" />
              <span>{location}</span>
            </li>
          )}
          {email && (
            <li className="flex items-center gap-2.5">
              <Mail className="h-4 w-4 shrink-0 text-slate-400" />
              <span className="truncate">{email}</span>
            </li>
          )}
          {socialLinks.map((link) => (
            <li key={link.id || link.url} className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <Link2 className="h-4 w-4 shrink-0 text-slate-400" />
                <a
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate text-orange-600 hover:underline dark:text-orange-400"
                >
                  {link.label}
                </a>
              </div>
              {!readOnly && link.id && (
                <button
                  type="button"
                  onClick={() => void handleRemoveSocialLink(link.id)}
                  aria-label="Xóa liên kết"
                  className="rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/15"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>

        {!readOnly && (
          <div>
            {addingLink ? (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-700 dark:bg-slate-800/50">
                <select
                  value={linkPlatform}
                  onChange={(e) => setLinkPlatform(e.target.value as typeof linkPlatform)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-orange-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  <option value="github">GitHub</option>
                  <option value="kaggle">Kaggle</option>
                  <option value="scholar">Google Scholar</option>
                  <option value="linkedin">LinkedIn</option>
                  <option value="orcid">ORCID</option>
                  <option value="facebook">Facebook</option>
                  <option value="website">Website</option>
                </select>
                <input
                  value={linkLabel}
                  onChange={(e) => setLinkLabel(e.target.value)}
                  placeholder="Tên hiển thị"
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-orange-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <input
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-orange-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAddingLink(false)}
                    className="flex-1 rounded-lg border border-slate-200 bg-white py-1 text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAddSocialLink()}
                    className="flex-1 rounded-lg bg-orange-600 py-1 text-[11px] font-bold text-white hover:bg-orange-700"
                  >
                    Lưu
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAddingLink(true)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-orange-600 hover:underline dark:text-orange-400"
              >
                <Plus className="h-3.5 w-3.5" /> Thêm liên kết
              </button>
            )}
          </div>
        )}

        {/* Skills */}
        <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Kỹ năng</h3>
            {!readOnly && !addingSkill && (
              <button
                type="button"
                onClick={() => setAddingSkill(true)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-600 hover:underline dark:text-orange-400"
              >
                <Plus className="h-3 w-3" /> Thêm
              </button>
            )}
          </div>
          {addingSkill && !readOnly && (
            <div className="mb-2 flex gap-1.5">
              <input
                value={newSkill}
                onChange={(e) => setNewSkill(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleAddSkill();
                  }
                }}
                placeholder="VD: YOLOv8, OpenCV"
                className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs outline-none focus:border-orange-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button
                type="button"
                onClick={() => void handleAddSkill()}
                className="rounded-lg bg-orange-600 px-2.5 py-1 text-[11px] font-bold text-white"
              >
                Lưu
              </button>
              <button
                type="button"
                onClick={() => setAddingSkill(false)}
                className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-500 dark:border-slate-700"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
          {skills.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">Chưa có kỹ năng nào.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {skills.map((sk) => (
                <span
                  key={sk}
                  className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2.5 py-0.5 text-[11px] font-semibold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300"
                >
                  {sk}
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveSkill(sk)}
                      aria-label={`Xóa kỹ năng ${sk}`}
                      className="rounded-full hover:text-red-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Achievements (real from DB only) */}
        <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Huy hiệu &amp; Cống hiến cộng đồng
            </h3>
            <span className="rounded-full bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
              {achievements.length}
            </span>
          </div>
          {achievements.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Chưa mở khóa huy hiệu nào.
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              {achievements.map((ach) => {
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
              })}
            </div>
          )}
        </div>
      </aside>

      {/* Right Column */}
      <div className="min-w-0 space-y-6">
        <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="whitespace-nowrap text-base font-bold text-slate-900 dark:text-white">
              Dataset &amp; Dự án đã ghim
            </h2>
            <div className="flex shrink-0 items-center gap-3">
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => setAddingPin((v) => !v)}
                  className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-orange-600 hover:underline dark:text-orange-400"
                >
                  <Plus className="h-3.5 w-3.5" /> Ghim
                </button>
              )}
              <button
                type="button"
                onClick={onOpenUpload}
                className="whitespace-nowrap text-xs font-semibold text-slate-500 hover:text-orange-600 dark:text-slate-400"
              >
                Upload mới
              </button>
            </div>
          </div>
          {addingPin && !readOnly && (
            <div className="mb-4 space-y-2.5 rounded-2xl border border-orange-200 bg-orange-50/40 p-4 dark:border-orange-500/30 dark:bg-orange-500/10">
              <div className="grid gap-2 sm:grid-cols-3">
                <input
                  value={pinTitle}
                  onChange={(e) => setPinTitle(e.target.value)}
                  placeholder="Tên dự án / dataset..."
                  className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-orange-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white sm:col-span-2"
                />
                <select
                  value={pinVis}
                  onChange={(e) => setPinVis(e.target.value as typeof pinVis)}
                  className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-orange-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                >
                  <option value="Public">Public</option>
                  <option value="Internal">Internal</option>
                  <option value="Private">Private</option>
                </select>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <input
                  value={pinDesc}
                  onChange={(e) => setPinDesc(e.target.value)}
                  placeholder="Mô tả ngắn..."
                  className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-orange-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white sm:col-span-2"
                />
                <input
                  value={pinTag}
                  onChange={(e) => setPinTag(e.target.value)}
                  placeholder="Nhãn (VD: YOLO)"
                  className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-orange-400 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAddingPin(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={() => void handleAddPinned()}
                  className="rounded-lg bg-orange-600 px-3 py-1 text-xs font-bold text-white hover:bg-orange-700"
                >
                  Lưu ghim
                </button>
              </div>
            </div>
          )}
          {pinnedList.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
              Chưa có dataset hoặc dự án nào được ghim.
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {pinnedList.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-4 text-left shadow-xs transition hover:border-orange-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-orange-500/50"
                >
                  <button
                    type="button"
                    onClick={onOpenDataset}
                    className="block w-full text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-sm font-bold text-orange-600 dark:text-orange-400">
                        <BookOpen className="h-4 w-4 shrink-0 text-slate-400" />
                        <span className="truncate">{item.title}</span>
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
                  </button>
                  <div className="mt-3 flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-2">
                      <span className={`h-2.5 w-2.5 rounded-full ${item.dot_color}`} />
                      <span>{item.tag_label}</span>
                    </span>
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => void handleRemovePinned(item.id)}
                        aria-label={`Bỏ ghim ${item.title}`}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Activity grid (no fake counts) */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Hoạt động năm {selectedYear}
            </h2>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {recentCount} phiên quét · {savedCount} đã lưu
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
                {Array.from({ length: 7 }).map((_, rIdx) => (
                  <div key={rIdx} className="flex gap-1">
                    {Array.from({ length: 36 }).map((__, cIdx) => (
                      <span
                        key={cIdx}
                        className="h-3 w-3 shrink-0 rounded-[3px] bg-slate-100 dark:bg-slate-800"
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Summary counters (real data only) */}
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <h2 className="mb-4 text-sm font-bold text-slate-900 dark:text-white">
            Tổng quan hoạt động
          </h2>
          <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
            <div className="rounded-xl bg-orange-50/80 p-3 dark:bg-orange-500/10">
              <div className="text-lg font-extrabold text-orange-600 dark:text-orange-400">
                {summaryForYear?.scans_total ?? recentCount}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Quét ảnh</div>
            </div>
            <div className="rounded-xl bg-orange-50/80 p-3 dark:bg-orange-500/10">
              <div className="text-lg font-extrabold text-orange-600 dark:text-orange-400">
                {summaryForYear?.dedup_total ?? (report?.duplicate_groups ?? 0)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Xử lý trùng</div>
            </div>
            <div className="rounded-xl bg-orange-50/80 p-3 dark:bg-orange-500/10">
              <div className="text-lg font-extrabold text-orange-600 dark:text-orange-400">
                {summaryForYear?.reviews_total ?? 0}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Kiểm duyệt</div>
            </div>
            <div className="rounded-xl bg-orange-50/80 p-3 dark:bg-orange-500/10">
              <div className="text-lg font-extrabold text-orange-600 dark:text-orange-400">
                {summaryForYear?.posts_total ?? (profile?.posts_count ?? 0)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Bài đăng</div>
            </div>
          </div>
        </section>
      </div>

      {/* Avatar Editor Modal */}
      {avatarModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setAvatarModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Chỉnh ảnh đại diện"
        >
          <div
            className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Chỉnh ảnh đại diện
              </h2>
              <button
                type="button"
                onClick={() => setAvatarModalOpen(false)}
                aria-label="Đóng"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-5 overflow-y-auto px-5 py-4">
              {avatarError && (
                <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:bg-red-500/15 dark:text-red-300">
                  {avatarError}
                </p>
              )}

              {/* Upload custom photo */}
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-dashed border-orange-300 bg-orange-50/40 p-4 dark:border-orange-500/40 dark:bg-orange-500/10">
                <div className="flex items-center gap-3">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-orange-200 bg-gradient-to-br from-orange-500 to-amber-200 text-lg font-black text-white">
                    {selectedPreset ? (
                      <img src={selectedPreset} alt="Preview" className="h-full w-full object-cover" />
                    ) : (
                      initials
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      Tải ảnh từ thiết bị
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      PNG, JPG, WebP · Tối đa 2 MB
                    </p>
                  </div>
                </div>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => void handleUploadAvatarFile(e.target.files?.[0])}
                />
                <button
                  type="button"
                  disabled={avatarBusy}
                  onClick={() => avatarInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-orange-700 disabled:opacity-50"
                >
                  {avatarBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  Tải ảnh lên
                </button>
              </div>

              {/* 10 preset scholarly cartoon animal avatars */}
              <div>
                <h3 className="mb-3 text-sm font-bold text-slate-900 dark:text-white">
                  Hoặc chọn 1 trong 10 avatar có sẵn
                </h3>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  {PRESET_AVATARS.map((item) => {
                    const selected = selectedPreset === item.url;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedPreset(item.url)}
                        className={`group relative flex flex-col items-center gap-1.5 rounded-2xl border p-2 transition ${
                          selected
                            ? "border-orange-500 bg-orange-50 ring-2 ring-orange-200 dark:bg-orange-500/15 dark:ring-orange-500/40"
                            : "border-slate-200 bg-white hover:border-orange-300 dark:border-slate-700 dark:bg-slate-800/60"
                        }`}
                      >
                        <div className="relative aspect-square w-full overflow-hidden rounded-full border border-orange-100">
                          <img
                            src={item.url}
                            alt={item.label}
                            className="h-full w-full object-cover transition group-hover:scale-105"
                          />
                          {selected && (
                            <span className="absolute bottom-1 right-1 flex h-6 w-6 items-center justify-center rounded-full bg-orange-600 text-white shadow-sm">
                              <Check className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          {item.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setAvatarModalOpen(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={avatarBusy || !selectedPreset}
                onClick={() => void handleSavePresetAvatar(selectedPreset)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-orange-700 disabled:opacity-50"
              >
                {avatarBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Lưu ảnh đại diện
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
