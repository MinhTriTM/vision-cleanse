import type { ManifestEntry, ScanRequest, ScanResponse } from "./types";

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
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

export function imageUrl(path: string): string {
  return `/api/image?path=${encodeURIComponent(path)}`;
}

export function chartUrl(filename: string, reportDir: string | null): string {
  const qs = reportDir ? `?report_dir=${encodeURIComponent(reportDir)}` : "";
  return `/api/chart/${encodeURIComponent(filename)}${qs}`;
}
