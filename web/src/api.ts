import type {
  AuthResponse,
  AuthUser,
  DatasetCardData,
  DatasetShareItem,
  ManifestEntry,
  ScanRequest,
  ScanResponse,
  UpdateProfileRequest,
  UserProfileRecord,
} from "./types";

function getStoredToken(): string {
  return localStorage.getItem("vc_auth_token") ?? sessionStorage.getItem("vc_auth_token") ?? "";
}

function authHeaders(): Record<string, string> {
  const token = getStoredToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function formatApiErrorDetail(body: unknown, fallback: string): string {
  if (!body || typeof body !== "object") return fallback;
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const msgs = detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "msg" in item) {
          return String((item as { msg: unknown }).msg);
        }
        return "";
      })
      .filter(Boolean);
    if (msgs.length > 0) return msgs.join("; ");
  }
  return fallback;
}

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body: unknown = await res.json();
      detail = formatApiErrorDetail(body, detail);
    } catch {
      // ignore non-JSON errors
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export function runScan(payload: ScanRequest): Promise<ScanResponse> {
  return jsonRequest<ScanResponse>("/api/scan", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export interface ScanJobStatus {
  job_id: string;
  name: string;
  mode: "preview" | "apply";
  status: "running" | "done" | "error";
  progress: number;
  stage: string;
  detail: string;
  started_at: string;
  finished_at: string | null;
  error: string | null;
  version: number;
  result?: ScanResponse;
  summary?: { images: number; duplicate_groups: number; report_dir?: string | null };
}

export function startScanJob(payload: ScanRequest): Promise<ScanJobStatus> {
  return jsonRequest<ScanJobStatus>("/api/scan/jobs", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchScanJob(jobId: string): Promise<ScanJobStatus> {
  return jsonRequest<ScanJobStatus>(`/api/scan/jobs/${encodeURIComponent(jobId)}`);
}

export function subscribeScanJobEvents(
  jobId: string,
  onUpdate: (snap: ScanJobStatus) => void,
  onFallbackError?: () => void,
): () => void {
  const url = `/api/scan/jobs/${encodeURIComponent(jobId)}/events`;
  const es = new EventSource(url, { withCredentials: true });
  let closed = false;

  const stop = () => {
    if (!closed) {
      closed = true;
      es.close();
    }
  };

  es.onmessage = (ev) => {
    try {
      const snap = JSON.parse(ev.data) as ScanJobStatus;
      onUpdate(snap);
      if (snap.status === "done" || snap.status === "error") {
        stop();
      }
    } catch {
      // Ignore malformed chunk
    }
  };

  es.onerror = () => {
    stop();
    if (onFallbackError) onFallbackError();
  };

  return stop;
}

export function loadReportFile(path: string): Promise<ScanResponse> {
  return jsonRequest<ScanResponse>("/api/report/load", {
    method: "POST",
    body: JSON.stringify({ path }),
  });
}

export function fetchManifest(
  manifest_path: string,
): Promise<{ manifest_path: string; entries: ManifestEntry[] }> {
  return jsonRequest("/api/quarantine/manifest", {
    method: "POST",
    body: JSON.stringify({ manifest_path }),
  });
}

export function restoreManifest(
  manifest_path: string,
): Promise<{ restored: number; errors: string[] }> {
  return jsonRequest("/api/quarantine/restore", {
    method: "POST",
    body: JSON.stringify({ manifest_path }),
  });
}

export async function uploadDatasetZip(
  file: File,
): Promise<{ root: string; filename: string; files_extracted: number }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/upload-zip", {
    method: "POST",
    credentials: "include",
    headers: authHeaders(),
    body: form,
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      detail = formatApiErrorDetail(await res.json(), detail);
    } catch {
      // ignore non-JSON errors
    }
    throw new Error(detail);
  }
  return (await res.json()) as { root: string; filename: string; files_extracted: number };
}

export async function uploadCocoJson(
  file: File,
): Promise<{ path: string; filename: string; images_count: number }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/upload-json", {
    method: "POST",
    credentials: "include",
    headers: authHeaders(),
    body: form,
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      detail = formatApiErrorDetail(await res.json(), detail);
    } catch {
      // ignore non-JSON errors
    }
    throw new Error(detail);
  }
  return (await res.json()) as { path: string; filename: string; images_count: number };
}

export async function downloadExportFile(url: string, fallbackName: string): Promise<void> {
  const res = await fetch(url, {
    credentials: "include",
    headers: authHeaders(),
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      detail = formatApiErrorDetail(await res.json(), detail);
    } catch {
      // ignore non-JSON errors
    }
    throw new Error(detail);
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objUrl;
  a.download = fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
}

export interface ScanHistoryItem {
  id: string;
  dataset_name: string;
  dataset_root: string;
  report_dir: string | null;
  quarantine_dir: string | null;
  manifest_path: string | null;
  images_found: number;
  duplicate_groups: number;
  to_quarantine: number;
  label_conflicts: number;
  health_errors: number;
  health_warnings: number;
  is_clean: boolean;
  dry_run: boolean;
  created_at: string;
}

export function fetchScanHistory(): Promise<{ items: ScanHistoryItem[] }> {
  return jsonRequest<{ items: ScanHistoryItem[] }>("/api/scans/history");
}

export interface CleaningPreset {
  id: string;
  title: string;
  tag: string;
  phash_threshold: number;
  dhash_threshold: number;
  near_mode: "or" | "and";
  hash_algo: "md5" | "sha256";
  min_size: number;
  yolo: boolean;
  charts: boolean;
}

export function fetchCleaningPresets(): Promise<{ items: CleaningPreset[] }> {
  return jsonRequest<{ items: CleaningPreset[] }>("/api/presets");
}

export interface SavedDatasetItem {
  id: string;
  title: string;
  subtitle: string;
  reportPath?: string;
  savedAt?: string;
}

export function fetchSavedDatasets(): Promise<{ items: SavedDatasetItem[] }> {
  return jsonRequest<{ items: SavedDatasetItem[] }>("/api/saved-datasets");
}

export function saveDatasetBookmark(datasetId: string): Promise<{ ok: boolean; id: string }> {
  return jsonRequest(`/api/saved-datasets/${encodeURIComponent(datasetId)}`, {
    method: "POST",
  });
}

export function removeDatasetBookmark(datasetId: string): Promise<{ ok: boolean; id: string }> {
  return jsonRequest(`/api/saved-datasets/${encodeURIComponent(datasetId)}`, {
    method: "DELETE",
  });
}

export interface UserSettingsPayload {
  theme: "light" | "dark";
  default_lang: "vi" | "en" | "zh";
  default_dry_run: boolean;
}

export function fetchUserSettings(): Promise<UserSettingsPayload> {
  return jsonRequest<UserSettingsPayload>("/api/settings");
}

export function updateUserSettings(payload: UserSettingsPayload): Promise<UserSettingsPayload> {
  return jsonRequest<UserSettingsPayload>("/api/settings", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  target_type: string | null;
  target_id: string | null;
  is_read: boolean;
  created_at: string;
}

export function fetchNotifications(): Promise<{ items: NotificationItem[]; unread_count: number }> {
  return jsonRequest<{ items: NotificationItem[]; unread_count: number }>("/api/notifications");
}

export function markNotificationRead(id: string): Promise<{ ok: boolean; id: string }> {
  return jsonRequest(`/api/notifications/${encodeURIComponent(id)}/read`, { method: "PATCH" });
}

export function markAllNotificationsRead(): Promise<{ ok: boolean }> {
  return jsonRequest("/api/notifications/read-all", { method: "POST" });
}

// ---------- Dataset Stars & Events ----------

export function starDataset(datasetId: string): Promise<{ ok: boolean; id: string; starred: boolean; stars_count: number }> {
  return jsonRequest(`/api/datasets/${encodeURIComponent(datasetId)}/star`, { method: "POST" });
}

export function unstarDataset(datasetId: string): Promise<{ ok: boolean; id: string; starred: boolean; stars_count: number }> {
  return jsonRequest(`/api/datasets/${encodeURIComponent(datasetId)}/star`, { method: "DELETE" });
}

export function recordDatasetEvent(
  datasetId: string,
  eventType: "view" | "download" | "use",
  source: "home" | "search" | "community" | "direct" = "community",
): Promise<{ ok: boolean; id: string; event_type: string; counts: { views: number; downloads: number; usage: number } }> {
  return jsonRequest(`/api/datasets/${encodeURIComponent(datasetId)}/events`, {
    method: "POST",
    body: JSON.stringify({ event_type: eventType, source }),
  });
}

// ---------- Community Posts, Likes, Saves & Comments ----------

export type PostCategory = "discussion" | "showcase" | "preset" | "question" | "guide";

export interface PostAuthor {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
}

export interface CommunityPost {
  id: string;
  title: string;
  content: string;
  category: PostCategory;
  visibility: "public" | "unlisted" | "private";
  dataset: { id: string; title: string; format: string } | null;
  author: PostAuthor;
  tags: string[];
  views_count: number;
  likes_count: number;
  comments_count: number;
  saves_count: number;
  liked: boolean;
  saved: boolean;
  is_owner: boolean;
  created_at: string;
  updated_at: string;
  comments?: PostComment[];
}

export interface PostComment {
  id: string;
  post_id: string;
  parent_id: string | null;
  content: string;
  author: PostAuthor;
  can_delete: boolean;
  created_at: string;
  updated_at: string;
}

export function fetchPosts(params?: {
  cursor?: string | null;
  limit?: number;
  category?: string;
  q?: string;
  saved_only?: boolean;
}): Promise<{ items: CommunityPost[]; next_cursor: string | null; has_more: boolean }> {
  const qs = new URLSearchParams();
  if (params?.cursor) qs.set("cursor", params.cursor);
  if (params?.limit) qs.set("limit", String(params.limit));
  if (params?.category && params.category !== "all") qs.set("category", params.category);
  if (params?.q && params.q.trim()) qs.set("q", params.q.trim());
  if (params?.saved_only) qs.set("saved_only", "true");
  return jsonRequest(`/api/posts${qs.toString() ? `?${qs.toString()}` : ""}`);
}

export function createPost(payload: {
  title: string;
  content: string;
  category: PostCategory;
  visibility?: "public" | "unlisted" | "private";
  dataset_id?: string | null;
  tags?: string[];
}): Promise<CommunityPost> {
  return jsonRequest<CommunityPost>("/api/posts", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchPostDetail(postId: string, incrementView = true): Promise<CommunityPost> {
  return jsonRequest<CommunityPost>(
    `/api/posts/${encodeURIComponent(postId)}?increment_view=${incrementView ? "true" : "false"}`,
  );
}

export function deletePost(postId: string): Promise<{ ok: boolean; id: string }> {
  return jsonRequest(`/api/posts/${encodeURIComponent(postId)}`, { method: "DELETE" });
}

export function likePost(postId: string): Promise<{ ok: boolean; id: string; liked: boolean; likes_count: number }> {
  return jsonRequest(`/api/posts/${encodeURIComponent(postId)}/like`, { method: "POST" });
}

export function unlikePost(postId: string): Promise<{ ok: boolean; id: string; liked: boolean; likes_count: number }> {
  return jsonRequest(`/api/posts/${encodeURIComponent(postId)}/like`, { method: "DELETE" });
}

export function savePost(postId: string): Promise<{ ok: boolean; id: string; saved: boolean; saves_count: number }> {
  return jsonRequest(`/api/posts/${encodeURIComponent(postId)}/save`, { method: "POST" });
}

export function unsavePost(postId: string): Promise<{ ok: boolean; id: string; saved: boolean; saves_count: number }> {
  return jsonRequest(`/api/posts/${encodeURIComponent(postId)}/save`, { method: "DELETE" });
}

export function fetchSavedPosts(limit = 50): Promise<{ items: CommunityPost[] }> {
  return jsonRequest<{ items: CommunityPost[] }>(`/api/saved-posts?limit=${encodeURIComponent(String(limit))}`);
}

// ---------- Dataset CRUD ----------

export function createDataset(payload: {
  title: string;
  description?: string;
  format?: "YOLO" | "COCO" | "Classification" | "CSV" | "Parquet" | "JSON";
  version?: string;
  license?: string;
  visibility?: "private" | "public";
  samples_count?: number;
  size_bytes?: number;
  is_labeled?: boolean;
  tags?: string[];
}): Promise<DatasetCardData> {
  return jsonRequest<DatasetCardData>("/api/datasets", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateDataset(
  datasetId: string,
  payload: Partial<{
    title: string;
    description: string;
    format: "YOLO" | "COCO" | "Classification" | "CSV" | "Parquet" | "JSON";
    version: string;
    license: string;
    visibility: "private" | "public";
    samples_count: number;
    size_bytes: number;
    is_labeled: boolean;
    tags: string[];
  }>,
): Promise<DatasetCardData> {
  return jsonRequest<DatasetCardData>(`/api/datasets/${encodeURIComponent(datasetId)}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function deleteDataset(datasetId: string): Promise<{ ok: boolean; id: string }> {
  return jsonRequest(`/api/datasets/${encodeURIComponent(datasetId)}`, { method: "DELETE" });
}

// ---------- Profile Follows, Pinned Items, Social Links & Skills ----------

export function followUser(targetUserId: string): Promise<{ ok: boolean; is_following: boolean; followers_count: number }> {
  return jsonRequest(`/api/profiles/${encodeURIComponent(targetUserId)}/follow`, { method: "POST" });
}

export function unfollowUser(targetUserId: string): Promise<{ ok: boolean; is_following: boolean; followers_count: number }> {
  return jsonRequest(`/api/profiles/${encodeURIComponent(targetUserId)}/follow`, { method: "DELETE" });
}

export function addPinnedItem(
  userId: string,
  payload: {
    title: string;
    description?: string;
    visibility?: "Public" | "Internal" | "Private";
    tag_label?: string;
    dot_color?: string;
    target_url?: string;
  },
): Promise<{ id: string; title: string; description: string; visibility: string; forked_from: string | null; tag_label: string; dot_color: string }> {
  return jsonRequest(`/api/profiles/${encodeURIComponent(userId)}/pinned`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deletePinnedItem(userId: string, itemId: string): Promise<{ ok: boolean; id: string }> {
  return jsonRequest(`/api/profiles/${encodeURIComponent(userId)}/pinned/${encodeURIComponent(itemId)}`, {
    method: "DELETE",
  });
}

export function addSocialLink(
  userId: string,
  payload: { platform: "github" | "orcid" | "facebook" | "linkedin" | "scholar" | "kaggle" | "website"; label: string; url: string },
): Promise<{ id: string; platform: string; label: string; url: string }> {
  return jsonRequest(`/api/profiles/${encodeURIComponent(userId)}/social-links`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteSocialLink(userId: string, linkId: string): Promise<{ ok: boolean; id: string }> {
  return jsonRequest(`/api/profiles/${encodeURIComponent(userId)}/social-links/${encodeURIComponent(linkId)}`, {
    method: "DELETE",
  });
}

export function addUserSkill(userId: string, skill: string): Promise<{ ok: boolean; skill: string }> {
  return jsonRequest(`/api/profiles/${encodeURIComponent(userId)}/skills`, {
    method: "POST",
    body: JSON.stringify({ skill }),
  });
}

export function deleteUserSkill(userId: string, skill: string): Promise<{ ok: boolean; skill: string }> {
  return jsonRequest(`/api/profiles/${encodeURIComponent(userId)}/skills/${encodeURIComponent(skill)}`, {
    method: "DELETE",
  });
}

export function createPostComment(
  postId: string,
  payload: { content: string; parent_id?: string | null },
): Promise<{ comment: PostComment; comments_count: number }> {
  return jsonRequest(`/api/posts/${encodeURIComponent(postId)}/comments`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deletePostComment(
  postId: string,
  commentId: string,
): Promise<{ ok: boolean; id: string; comments_count: number }> {
  return jsonRequest(
    `/api/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`,
    { method: "DELETE" },
  );
}

export function registerAccount(payload: {
  username: string;
  email: string;
  password: string;
  display_name: string;
}): Promise<AuthResponse> {
  return jsonRequest<AuthResponse>("/api/auth/register", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function loginAccount(payload: {
  identifier: string;
  password: string;
}): Promise<AuthResponse> {
  return jsonRequest<AuthResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function logoutAccount(token: string): Promise<{ ok: boolean }> {
  return jsonRequest<{ ok: boolean }>("/api/auth/logout", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function fetchCurrentUser(token: string): Promise<AuthUser> {
  return jsonRequest<AuthUser>("/api/auth/me", {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function fetchProfile(userId: string): Promise<UserProfileRecord> {
  return jsonRequest<UserProfileRecord>(`/api/profiles/${encodeURIComponent(userId)}`);
}

export function updateProfile(
  payload: UpdateProfileRequest,
  userId: string,
): Promise<UserProfileRecord> {
  return jsonRequest<UserProfileRecord>(`/api/profiles/${encodeURIComponent(userId)}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function uploadProfileAvatar(
  userId: string,
  file: File,
): Promise<{ avatar_url: string }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/profiles/${encodeURIComponent(userId)}/avatar`, {
    method: "POST",
    headers: authHeaders(),
    body: form,
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // ignore non-JSON errors
    }
    throw new Error(detail);
  }
  return (await res.json()) as { avatar_url: string };
}

export interface CommunityPageResponse {
  items: DatasetCardData[];
  next_cursor: string | null;
  has_more: boolean;
}

export function fetchCommunityDatasets(params: {
  cursor?: string | null;
  limit?: number;
  q?: string;
  format?: string;
}): Promise<CommunityPageResponse> {
  const qs = new URLSearchParams();
  if (params.cursor) qs.set("cursor", params.cursor);
  if (params.limit) qs.set("limit", String(params.limit));
  if (params.q?.trim()) qs.set("q", params.q.trim());
  if (params.format && params.format !== "all") qs.set("format", params.format);
  return jsonRequest<CommunityPageResponse>(`/api/community/datasets?${qs.toString()}`);
}

export function fetchMyDatasets(): Promise<{ items: DatasetCardData[] }> {
  return jsonRequest<{ items: DatasetCardData[] }>("/api/datasets/mine");
}

export function updateDatasetVisibility(
  datasetId: string,
  visibility: "private" | "public",
): Promise<{ id: string; visibility: "private" | "public" }> {
  return jsonRequest<{ id: string; visibility: "private" | "public" }>(
    `/api/datasets/${encodeURIComponent(datasetId)}/visibility`,
    {
      method: "PATCH",
      body: JSON.stringify({ visibility }),
    },
  );
}

export function fetchDatasetShares(datasetId: string): Promise<{ items: DatasetShareItem[] }> {
  return jsonRequest<{ items: DatasetShareItem[] }>(
    `/api/datasets/${encodeURIComponent(datasetId)}/shares`,
  );
}

export function shareDatasetWithUser(
  datasetId: string,
  payload: { identifier: string; access_level: "viewer" | "editor" },
): Promise<DatasetShareItem> {
  return jsonRequest<DatasetShareItem>(
    `/api/datasets/${encodeURIComponent(datasetId)}/shares`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export function revokeDatasetShare(
  datasetId: string,
  targetUserId: string,
): Promise<{ ok: boolean }> {
  return jsonRequest<{ ok: boolean }>(
    `/api/datasets/${encodeURIComponent(datasetId)}/shares/${encodeURIComponent(targetUserId)}`,
    {
      method: "DELETE",
    },
  );
}

export interface SearchResultResponse {
  datasets: { id: string; title: string; format: string; author: string; version: string }[];
  users: { id: string; username: string; display_name: string; role: string }[];
}

export function searchDatasetsAndUsers(q: string): Promise<SearchResultResponse> {
  return jsonRequest<SearchResultResponse>(`/api/search?q=${encodeURIComponent(q.trim())}`);
}

export function imageUrl(path: string): string {
  return `/api/image?path=${encodeURIComponent(path)}`;
}

export function thumbUrl(path: string, size: 128 | 256 | 320 | 512 = 256): string {
  return `/api/thumb?path=${encodeURIComponent(path)}&size=${size}`;
}

export type GalleryCategory =
  | "all"
  | "kept"
  | "removed"
  | "conflict"
  | "blank"
  | "tiny"
  | "corrupt"
  | "issue";

export type GallerySort = "path_asc" | "path_desc" | "res_desc" | "size_desc" | "group_asc";

export interface GalleryItem {
  path: string;
  filename: string;
  split: string;
  label: string;
  status: "kept" | "removed" | "conflict" | "corrupt";
  is_blank: boolean;
  is_tiny: boolean;
  has_issue: boolean;
  width: number;
  height: number;
  size_bytes: number;
  group_id: number | null;
  kept_path: string | null;
  reason: string;
}

export interface GalleryResponse {
  scan_id: string | null;
  items: GalleryItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  counts: Record<GalleryCategory, number>;
  splits: string[];
}

export function fetchGallery(params: {
  scan_id?: string | null;
  category?: GalleryCategory;
  split?: string;
  q?: string;
  sort?: GallerySort;
  page?: number;
  page_size?: number;
}): Promise<GalleryResponse> {
  const qs = new URLSearchParams();
  if (params.scan_id) qs.set("scan_id", params.scan_id);
  if (params.category) qs.set("category", params.category);
  if (params.split) qs.set("split", params.split);
  if (params.q) qs.set("q", params.q);
  if (params.sort) qs.set("sort", params.sort);
  if (params.page) qs.set("page", String(params.page));
  if (params.page_size) qs.set("page_size", String(params.page_size));
  return jsonRequest<GalleryResponse>(`/api/gallery?${qs.toString()}`);
}

export function chartUrl(filename: string, reportDir: string | null): string {
  const qs = reportDir ? `?report_dir=${encodeURIComponent(reportDir)}` : "";
  return `/api/chart/${encodeURIComponent(filename)}${qs}`;
}
