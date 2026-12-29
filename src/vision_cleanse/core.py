"""Core engine: run rings 1-2, resolve conflicts, quarantine.

Safety contract (read this before using ``apply`` mode):

* Dry-run is the default: nothing moves unless ``dry_run=False``.
* Removal never deletes: files are *moved* to a quarantine tree
  that mirrors the dataset layout, with ``manifest.json`` so every
  move is reversible.
* Label conflicts are never auto-resolved: the whole group is kept
  and written to ``conflict_report.csv`` for human review.
* Split priority protects evaluation data: ``test > val > train``.
  A duplicate found in test and train is kept in test.
* ``data.yaml`` is untrusted input: split paths resolving outside
  the dataset root are skipped with a warning unless the caller
  explicitly passes ``allow_external_splits=True``.
* Within one split, the keeper is deterministic: highest
  resolution, then largest file, then lexicographically smallest
  path. Re-running gives the same result.
"""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import utils
from .extractors import extract_features
from .health import run_health_checks
from .i18n import normalize_lang
from .matchers import group_duplicates

# Lower rank = higher priority (kept first).
SPLIT_PRIORITY = {"test": 0, "val": 1, "validation": 1, "train": 2, "training": 2}


def _split_rank(split: str) -> int:
    return SPLIT_PRIORITY.get(split, 3)


def _keeper_key(rec: dict) -> tuple:
    """Sort key for choosing the keeper: smaller wins."""
    w, h = rec.get("width", 0), rec.get("height", 0)
    return (_split_rank(rec["split"]), -(w * h), -rec.get("size", 0), str(rec["path"]))


def _resolve_safe(path: str | Path) -> Path | None:
    try:
        return Path(path).resolve()
    except OSError:
        return None


def resolve_group(
    group_id: int,
    group: dict,
    records: list[dict],
    *,
    keeper_override: str | None = None,
    skip_removals: set[Path] | None = None,
) -> dict:
    """Resolve one duplicate group into kept / removed / conflict.

    Returns ``{"group_id", "method", "kept", "removed", "conflict"}``
    where ``kept``/``removed`` are record dicts and ``conflict`` is
    a conflict-report row (or ``None``).

    Human-in-the-loop overrides:
    - ``keeper_override``: path of a member in this group to keep instead
      of the default priority winner (ignored on conflict groups or if
      the path is not a member of this group).
    - ``skip_removals``: set of resolved paths the user chose to keep
      anyway (not quarantined).
    """
    members = [records[i] for i in group["members"]]
    # Conflict = same (near-)duplicate content annotated differently.
    # ``classes`` is the folder label in classic mode, or the sorted
    # class-id tuple from the YOLO .txt file in YOLO mode. Members
    # without any class never create a conflict on their own.
    class_sets = {m["classes"] for m in members if m.get("classes")}
    has_labeled = any(bool(m.get("classes")) for m in members)
    has_unlabeled = any(not m.get("classes") for m in members)
    if len(class_sets) > 1 or (has_labeled and has_unlabeled):
        return {
            "group_id": group_id,
            "method": group["method"],
            "kept": members,
            "removed": [],
            "conflict": {
                "group_id": group_id,
                "method": group["method"],
                "labels": sorted(
                    {m["label"] for m in members if m["label"]}
                    | ({"(unlabeled)"} if has_unlabeled else set())
                ),
                "splits": sorted({m["split"] for m in members}),
                "files": [str(m["path"]) for m in members],
            },
        }
    ordered = sorted(members, key=_keeper_key)
    overridden = False
    if keeper_override:
        override_res = _resolve_safe(keeper_override)
        for idx, m in enumerate(ordered):
            if str(m["path"]) == keeper_override or (
                override_res is not None and _resolve_safe(m["path"]) == override_res
            ):
                ordered = [m] + ordered[:idx] + ordered[idx + 1:]
                overridden = idx != 0
                break

    kept_records = [ordered[0]]
    removed_records: list[dict] = []
    for m in ordered[1:]:
        if skip_removals and _resolve_safe(m["path"]) in skip_removals:
            kept_records.append(m)
        else:
            removed_records.append(m)

    keeper = kept_records[0]
    return {
        "group_id": group_id,
        "method": group["method"],
        "kept": kept_records,
        "removed": [
            {
                "path": str(m["path"]),
                "split": m["split"],
                "label": m["label"],
                "label_path": str(m["label_path"]) if m.get("label_path") else None,
                "kept_path": str(keeper["path"]),
                "reason": (
                    "user_override_duplicate"
                    if overridden
                    else (
                        "duplicate_in_lower_priority_split"
                        if m["split"] != keeper["split"]
                        else "duplicate_within_same_split"
                    )
                ),
            }
            for m in removed_records
        ],
        "conflict": None,
    }


def clean(
    root: str | Path,
    splits: tuple[str, ...] = ("train", "val", "test"),
    phash_threshold: int = 10,
    dhash_threshold: int = 10,
    hash_algo: str = "md5",
    near_mode: str = "or",
    dry_run: bool = True,
    quarantine_dir: str | Path | None = None,
    report_dir: str | Path | None = None,
    coco_path: str | Path | None = None,
    coco_output: str | Path | None = None,
    lang: str = "vi",
    min_size: int = 32,
    yolo: bool | None = None,
    charts_dir: str | Path | None = None,
    allow_external_splits: bool = False,
    keeper_overrides: dict[int, str] | None = None,
    skip_removals: list[str] | set[str] | tuple[str, ...] | None = None,
    cache_path: str | Path | None = None,
    on_complete=None,
    on_progress=None,
) -> dict:
    """Run the MVP pipeline over ``root`` and return a report dict.

    Parameters
    ----------
    root: dataset root. Two layouts are supported (auto-detected):
        classic ``<split>/[<class>/]<image>`` with ``.txt`` labels
        next to the images, or YOLO ``images/<split>/`` +
        ``labels/<split>/`` + optional ``data.yaml`` (class names
        come from ``names`` when present).
    splits: split names to scan (missing ones are skipped).
    phash_threshold, dhash_threshold: max Hamming distance for a
        near-duplicate pair (either hash within threshold groups
        the pair -- see matchers.py for why OR, not AND).
    near_mode: "or" (default) or "and" (both hashes within
        threshold). "and" is stricter: it removes borderline
        single-hash collisions on similar-composition photo sets,
        at the cost of missing heavily compressed smooth pairs
        that OR catches. Recorded in report["near_mode"].
    dry_run: when True (default) nothing moves; the report only
        lists what *would* be quarantined.
    quarantine_dir: where removed files are moved in apply mode.
        Defaults to ``<root>_quarantine`` (a sibling of root).
    report_dir: if given, ``report.json`` and ``conflict_report.csv``
        are written there.
    coco_path / coco_output: optional COCO annotation file to sync.
        The original is never overwritten; the cleaned copy goes to
        ``coco_output`` (default ``<coco_path>.cleaned.json``).
        In dry-run mode the sync is only counted, not written.
    lang: message language for the CLI summary (``vi`` / ``en`` /
        ``zh``). Report JSON keys always stay in English.
    min_size: images whose longest side is below this are flagged
        as ``tiny`` by the health checks (default 32 px).
    yolo: force YOLO annotation checks on (True) or off (False).
        Default (None) auto-enables them when any ``.txt`` label
        file is found under the scanned splits.
    charts_dir: if given, PNG charts are written there (see
        charts.py) and listed in ``report["charts"]``. Requires the
        ``charts`` extra (weasyprint + pdftoppm); otherwise a
        ``ChartsUnavailableError`` is raised.
    allow_external_splits: by default, ``data.yaml`` split paths
        (absolute, ``../`` or symlinked) resolving outside ``root``
        are skipped and reported in ``report["warnings"]`` -- the
        file ships with the dataset, so it is untrusted. Set True
        only for a trusted dataset that deliberately lives outside
        ``root`` (Ultralytics ``path:`` style).
    """
    if hash_algo not in ("md5", "sha256"):
        raise ValueError(f"Unsupported hash_algo: {hash_algo!r} (expected 'md5' or 'sha256')")
    if near_mode not in ("or", "and"):
        raise ValueError(f"Unsupported near_mode: {near_mode!r} (expected 'or' or 'and')")
    if phash_threshold < 0 or dhash_threshold < 0:
        raise ValueError("Hash thresholds must be >= 0")
    if min_size < 1:
        raise ValueError("min_size must be >= 1")
    def _emit(pct: int, stage: str, detail: str = "") -> None:
        if on_progress is not None:
            on_progress(max(0, min(100, int(pct))), stage, detail)

    unique_splits = list(dict.fromkeys(splits))
    root = Path(root)
    _emit(5, "discover", "Đang quét cấu trúc thư mục và danh sách ảnh...")
    records, missing, layout = utils.discover(
        root, unique_splits, allow_external_splits=allow_external_splits
    )
    total_records = len(records)
    _emit(15, "extract", f"Đã tìm thấy {total_records} ảnh, đang trích xuất đặc trưng...")

    # --- Feature extraction (rings 1 + 2, single-pass + optional incremental cache) ---
    unreadable: list[str] = []
    cache_obj = None
    cached_map: dict[str, tuple[int, int, dict]] = {}
    if cache_path is not None:
        from .cache import FeatureCache

        cache_obj = FeatureCache(cache_path)
        cached_map = cache_obj.load_all(hash_algo)

    cache_hits = 0
    new_cache_entries: list[tuple[str, int, int, dict]] = []
    to_extract: list[tuple[dict, str, int, int]] = []

    for rec in records:
        p = Path(rec["path"])
        try:
            st = p.stat()
            key = str(p.resolve())
        except OSError as exc:
            unreadable.append(f"{p}: {exc}")
            continue
        hit = cached_map.get(key) if cache_obj is not None else None
        if hit is not None and hit[0] == st.st_size and hit[1] == st.st_mtime_ns:
            rec.update(hit[2])
            cache_hits += 1
        else:
            to_extract.append((rec, key, st.st_size, st.st_mtime_ns))

    prog_lock = threading.Lock()
    done_count = cache_hits
    last_reported_pct = 15

    def _bump_progress() -> None:
        nonlocal done_count, last_reported_pct
        if on_progress is None or total_records == 0:
            return
        with prog_lock:
            done_count += 1
            pct = 15 + int((done_count / total_records) * 55)
            if pct >= last_reported_pct + 4 or done_count == total_records:
                last_reported_pct = pct
                on_progress(min(70, pct), "extract", f"{done_count}/{total_records} ảnh")

    def _extract_one(item: tuple[dict, str, int, int]) -> tuple[dict, str, int, int, dict | None, str | None]:
        rec, key, size_b, mtime_ns = item
        p = Path(rec["path"])
        try:
            feats = extract_features(p, hash_algo=hash_algo)
            return rec, key, size_b, mtime_ns, feats, None
        except Exception as exc:  # noqa: BLE001 - any unreadable file is corrupt input, not a bug
            return rec, key, size_b, mtime_ns, None, f"{p}: {exc}"
        finally:
            _bump_progress()

    if len(to_extract) > 16:
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(_extract_one, to_extract))
    else:
        results = [_extract_one(it) for it in to_extract]

    for rec, key, size_b, mtime_ns, feats, err in results:
        if err is not None:
            unreadable.append(err)
        elif feats is not None:
            rec.update(feats)
            if cache_obj is not None:
                new_cache_entries.append((key, size_b, mtime_ns, feats))

    if cache_obj is not None and new_cache_entries:
        cache_obj.put_many(hash_algo, new_cache_entries)

    overrides = keeper_overrides or {}
    skip_set = {
        r for p in (skip_removals or ()) if (r := _resolve_safe(p)) is not None
    }
    usable = [r for r in records if "md5" in r]
    _emit(75, "match", f"Đang gom nhóm trùng lặp ({len(usable)} ảnh hợp lệ)...")
    groups = group_duplicates(usable, phash_threshold, dhash_threshold, near_mode)
    # group_duplicates indexes into ``usable``; resolve against it.
    resolved = [
        resolve_group(
            i,
            g,
            usable,
            keeper_override=overrides.get(i),
            skip_removals=skip_set or None,
        )
        for i, g in enumerate(groups)
    ]
    # Full member list per group (kept + removed) for the Venn chart:
    # kept entries are full records, removed entries are small dicts.
    duplicate_groups_detail = [
        {
            "group_id": r["group_id"],
            "method": r["method"],
            "members": (
                [{"path": str(k["path"]), "split": k["split"]} for k in r["kept"]]
                + [{"path": x["path"], "split": x["split"]} for x in r["removed"]]
            ),
        }
        for r in resolved
    ]
    conflicts = [r["conflict"] for r in resolved if r["conflict"] is not None]
    removals = [x for r in resolved for x in r["removed"]]
    kept_paths = {str(k["path"]) for r in resolved for k in r["kept"]}
    scanned_splits = [s for s in unique_splits if s not in missing]
    _emit(85, "health", "Đang kiểm tra sức khỏe ảnh và nhãn...")
    health = run_health_checks(
        root, records, resolved, scanned_splits, min_size=min_size, yolo=yolo,
        layout=layout, allow_external_splits=allow_external_splits,
    )

    report: dict = {
        "root": str(root),
        "lang": normalize_lang(lang),
        "layout": {
            "mode": layout["mode"],
            "data_yaml": layout["data_yaml"],
            "names": layout["names"],
            "image_dirs": {
                split: str(d) for split, d in layout["image_dirs"].items()
            },
            "skipped_external_splits": layout.get("skipped_external_splits", []),
        },
        "warnings": list(layout.get("warnings", [])),
        "clean": health["clean"],
        "health": health,
        "splits_scanned": scanned_splits,
        "splits_missing": missing,
        "images_found": len(records),
        "cache_hits": cache_hits,
        "images_unreadable": unreadable,
        "duplicate_groups": len(groups),
        "near_mode": near_mode,
        "blank_images": sum(1 for r in usable if r.get("blank")),
        "groups_exact": sum(1 for g in groups if g["method"] == "exact"),
        "groups_near": sum(1 for g in groups if g["method"] == "near"),
        "to_quarantine": len(removals),
        "label_conflicts": len(conflicts),
        "dry_run": dry_run,
        "groups": [
            {
                "group_id": r["group_id"],
                "method": r["method"],
                "kept": [str(k["path"]) for k in r["kept"]],
                "removed": [x["path"] for x in r["removed"]],
                "conflict": r["conflict"] is not None,
            }
            for r in resolved
        ],
        "removals": removals,
        "conflicts": conflicts,
        "duplicate_groups_detail": duplicate_groups_detail,
        "kept_sample": sorted(kept_paths)[:10],
    }

    # --- Charts (before reports are written, so report.json lists them) ---
    _emit(92, "report", "Đang xuất biểu đồ và báo cáo...")
    if charts_dir is not None:
        from .charts import generate_charts

        report["charts"] = generate_charts(report, records, charts_dir)

    # --- Side effects (apply mode & COCO sync before writing final reports) ---
    removed_paths = [r["path"] for r in removals]
    if coco_path is not None:
        out = Path(coco_output) if coco_output else Path(str(coco_path) + ".cleaned.json")
        if dry_run:
            report["coco_sync"] = {"planned_output": str(out), "would_remove_images": len(removed_paths)}
        else:
            report["coco_sync"] = utils.sync_coco(coco_path, removed_paths, out)

    if not dry_run:
        qdir = Path(quarantine_dir) if quarantine_dir else Path(str(root) + "_quarantine")
        if utils._is_within(qdir, root.resolve()):
            raise ValueError(
                f"quarantine_dir cannot be inside dataset root ({root}); "
                "choose a sibling or external directory."
            )
        removed_path_set = {Path(p).resolve() for p in removed_paths}
        protected_labels: set[Path] = set()
        for rec in records:
            lp = rec.get("label_path")
            if lp is None:
                continue
            try:
                if Path(rec["path"]).resolve() not in removed_path_set:
                    protected_labels.add(Path(lp).resolve())
            except OSError:
                continue

        manifest: list[dict] = []
        try:
            for r in removals:
                lp = r.get("label_path")
                move_lbl = True
                if lp:
                    try:
                        move_lbl = Path(lp).resolve() not in protected_labels
                    except OSError:
                        move_lbl = False
                entry = utils.move_to_quarantine(
                    r["path"],
                    root,
                    qdir,
                    move_yolo_label=move_lbl,
                    label_path=lp,
                    allow_external=allow_external_splits,
                )
                entry.update({"reason": r["reason"], "kept_path": r["kept_path"]})
                manifest.append(entry)
        finally:
            report["quarantine_dir"] = str(qdir)
            if manifest or not (qdir / "manifest.json").exists():
                report["manifest"] = str(utils.write_manifest(qdir, manifest))
            else:
                report["manifest"] = str(qdir / "manifest.json")

    if report_dir is not None:
        from .html_report import write_html_report

        report["html_report"] = str(write_html_report(report_dir, report, records))
        utils.write_json_report(report_dir, report)
        if conflicts:
            utils.write_conflict_report(report_dir, conflicts)

    if on_complete is not None:
        on_complete(records, resolved, health, report)

    _emit(100, "done", "Hoàn tất")
    return report
