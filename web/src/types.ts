export type ScanSource = "device" | "drive" | "saved";

export type SidebarSection =
  | "home"
  | "search"
  | "profile"
  | "upload"
  | "dataset"
  | "yourwork"
  | "community"
  | "settings"
  | "saved";

export type TabId =
  | "stats"
  | "gallery"
  | "scan"
  | "duplicates"
  | "conflicts"
  | "health"
  | "charts"
  | "quarantine";

export interface DuplicateGroup {
  group_id: number | string;
  method: "exact" | "near" | string;
  kept: string[];
  removed: string[];
  conflict: boolean;
}

export interface RemovalItem {
  path: string;
  reason?: string;
  kept_path?: string;
  label_path?: string | null;
}

export interface HealthFinding {
  severity: "error" | "warning" | string;
  check: string;
  check_label?: string;
  path: string;
  detail?: string;
}

export interface LabelDiagnostics {
  label_files: number;
  lines_scanned: number;
  malformed_lines: number;
  empty_label_files: number;
  empty_label_rate: number | null;
  unknown_class_ids?: (string | number)[];
}

export interface HealthSummary {
  clean: boolean;
  counts?: {
    total: number;
    errors: number;
    warnings: number;
  };
  findings: HealthFinding[];
  label_diagnostics?: LabelDiagnostics;
}

export interface CleanReport {
  clean: boolean;
  dry_run: boolean;
  near_mode?: string;
  splits_scanned?: string[];
  splits_missing?: string[];
  images_found: number;
  images_unreadable?: string[];
  duplicate_groups: number;
  groups_exact: number;
  groups_near: number;
  to_quarantine: number;
  label_conflicts: number;
  groups: DuplicateGroup[];
  removals: RemovalItem[];
  conflicts?: Record<string, unknown>[];
  health?: HealthSummary;
  quarantine_dir?: string;
  manifest?: string;
  html_report?: string;
  coco_sync?: Record<string, unknown>;
  scan_id?: string;
  gallery_indexed?: number;
  warnings?: string[];
}

export interface ScanRequest {
  root: string;
  splits: string[];
  phash_threshold: number;
  dhash_threshold: number;
  hash_algo: "md5" | "sha256";
  near_mode: "or" | "and";
  apply: boolean;
  quarantine_dir?: string;
  report_dir?: string;
  coco_path?: string;
  lang: "vi" | "en" | "zh";
  min_size: number;
  yolo: boolean;
  charts: boolean;
  keeper_overrides?: Record<number, string>;
  skip_removals?: string[];
}

export interface ScanResponse {
  report: CleanReport;
  report_dir: string;
  charts: string[];
}

export interface DatasetCardData {
  id: string;
  title: string;
  description: string;
  thumbnailUrl?: string;
  thumbnailGradient?: string;
  samplesCount: string;
  sizeLabel: string;
  format: string;
  tags: string[];
  author: string;
  updatedAt: string;
  version: string;
  license: string;
  labeled: boolean;
  missingRate?: string;
  qualityScore?: number;
  downloads: number;
  stars: number;
  notebooks: number;
  starred?: boolean;
  visibility?: "private" | "public";
  accessLevel?: "owner" | "editor" | "viewer";
  path?: string;
  reportPath?: string;
}

export interface DatasetShareItem {
  user_id: string;
  username: string;
  display_name: string;
  access_level: "viewer" | "editor";
  granted_at?: string;
}

export interface ProfilePinnedItem {
  id: string;
  title: string;
  description: string;
  visibility: string;
  forked_from: string | null;
  tag_label: string;
  dot_color: string;
}

export interface ProfileSocialLink {
  id?: string;
  platform: string;
  label: string;
  url: string;
}

export interface ProfileAchievement {
  id: string;
  title: string;
  description: string;
  icon_name: string;
  badge_color: string;
  level_count: number;
}

export interface ProfileActivitySummary {
  year: number;
  scans_total: number;
  dedup_total: number;
  reviews_total: number;
  posts_total: number;
}

export interface UserProfileRecord {
  user_id: string;
  username: string;
  display_name: string;
  email: string;
  avatar_url?: string;
  bio: string;
  location: string;
  followers_count: number;
  following_count: number;
  is_following?: boolean;
  datasets_count: number;
  posts_count: number;
  pinned_items: ProfilePinnedItem[];
  social_links: ProfileSocialLink[];
  achievements: ProfileAchievement[];
  skills: string[];
  activity_summaries: ProfileActivitySummary[];
}

export interface UpdateProfileRequest {
  display_name: string;
  bio: string;
  location: string;
  email: string;
  avatar_url?: string;
}

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  display_name: string;
  role: string;
  avatar_url?: string;
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export interface ManifestEntry {
  image?: string;
  quarantined_to?: string;
  reason?: string;
  kept_path?: string;
  moved?: { from: string; to: string }[];
}
