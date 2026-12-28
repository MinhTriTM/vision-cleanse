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

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("vc_auth_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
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
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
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
  return (await res.json()) as { root: string; filename: string; files_extracted: number };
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

export function chartUrl(filename: string, reportDir: string | null): string {
  const qs = reportDir ? `?report_dir=${encodeURIComponent(reportDir)}` : "";
  return `/api/chart/${encodeURIComponent(filename)}${qs}`;
}
