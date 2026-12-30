"""File utilities: discovery, quarantine, reports and annotation sync."""

from __future__ import annotations

import csv
import hashlib
import json
import math
import shutil
from pathlib import Path

from .extractors import IMAGE_EXTENSIONS


def _strip_yaml_comment(line: str) -> str:
    """Remove a trailing ``#`` comment that sits outside quotes."""
    in_single, in_double = False, False
    for i, ch in enumerate(line):
        if ch == "'" and not in_double:
            in_single = not in_single
        elif ch == '"' and not in_single:
            in_double = not in_double
        elif ch == "#" and not in_single and not in_double:
            return line[:i]
    return line


def _unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        return value[1:-1]
    return value


def _split_inline(text: str) -> list[str]:
    """Split a YAML inline list/dict body on commas outside quotes."""
    parts: list[str] = []
    buf: list[str] = []
    in_single = in_double = False
    for i, ch in enumerate(text):
        prev = text[i - 1] if i > 0 else ""
        if ch == "'" and not in_double:
            in_single = not in_single
        elif ch == '"' and not in_single and prev != "\\":
            in_double = not in_double
        if ch == "," and not in_single and not in_double:
            piece = "".join(buf).strip()
            if piece:
                parts.append(piece)
            buf = []
        else:
            buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        parts.append(tail)
    return parts


def _pairs_to_names(pairs: list[tuple[int, str]]) -> list[str]:
    """Convert ``(class_id, name)`` pairs into an index-aligned list."""
    if not pairs:
        return []
    max_id = max(k for k, _ in pairs)
    out = [""] * (max_id + 1)
    for k, v in pairs:
        out[k] = v
    return out


def parse_data_yaml(path: str | Path) -> dict:
    """Parse the small subset of a YOLO ``data.yaml`` that we need.

    Returns ``{"names": list[str] | None, "nc": int | None,
    "split_paths": {split: str}, "path": str | None}`` for
    ``train``/``val``/``test`` entries. ``names`` accepts the list
    form (block ``- name`` or inline ``[a, b]``) and the Ultralytics
    dict form (block ``0: name`` or inline ``{0: name}``). Sparse
    dict IDs are padded with ``""`` so class IDs never shift. ``path``
    is the optional dataset base directory that ``train``/``val``/
    ``test`` are relative to. Everything else is ignored, and
    malformed input never raises: it just yields whatever could be
    parsed.
    """
    names: list[str] | None = None
    nc: int | None = None
    split_paths: dict[str, str] = {}
    path_base: str | None = None
    try:
        lines = Path(path).read_text(encoding="utf-8-sig").splitlines()
    except (OSError, UnicodeDecodeError):
        return {"names": None, "nc": None, "split_paths": {}, "path": None}
    i = 0
    while i < len(lines):
        raw = _strip_yaml_comment(lines[i]).rstrip()
        i += 1
        if not raw.strip():
            continue
        # Only parse top-level keys (ignore nested mappings like meta.path).
        if raw != raw.lstrip():
            continue
        if ":" not in raw:
            continue
        key, _, val = raw.partition(":")
        key, val = key.strip(), val.strip()
        if key == "names":
            if val.startswith("[") and val.endswith("]"):
                names = [_unquote(v) for v in _split_inline(val[1:-1]) if v.strip()]
            elif val.startswith("{") and val.endswith("}"):
                pairs = []
                for piece in _split_inline(val[1:-1]):
                    if ":" not in piece:
                        continue
                    k, _, v = piece.partition(":")
                    if k.strip().isdigit() and v.strip():
                        pairs.append((int(k.strip()), _unquote(v)))
                names = _pairs_to_names(pairs)
            else:
                items = []
                dict_items = []
                while i < len(lines):
                    raw_item = _strip_yaml_comment(lines[i]).rstrip()
                    item = raw_item.strip()
                    if not item:
                        i += 1
                        continue
                    if raw_item == raw_item.lstrip() and not item.startswith("- "):
                        break
                    if item.startswith("- "):
                        items.append(_unquote(item[2:]))
                        i += 1
                    else:
                        k, _, v = item.partition(":")
                        if k.strip().isdigit() and v.strip():
                            dict_items.append((int(k.strip()), _unquote(v)))
                            i += 1
                        else:
                            break
                names = _pairs_to_names(dict_items) if dict_items else items
        elif key == "nc":
            try:
                nc = int(val)
            except ValueError:
                pass
        elif key == "path" and val:
            path_base = _unquote(val)
        elif key in ("train", "val", "test", "validation", "training") and val:
            canonical = "val" if key == "validation" else ("train" if key == "training" else key)
            split_paths[canonical] = _unquote(val)
    if not names:
        names = None
    return {"names": names, "nc": nc, "split_paths": split_paths, "path": path_base}


IMAGE_EXTENSIONS_SAFE = IMAGE_EXTENSIONS
MAX_LABEL_BYTES = 10 * 1024 * 1024  # 10 MB cap per annotation file


def _is_within(path: Path, root_resolved: Path) -> bool:
    """True when ``path`` (symlinks resolved) is ``root`` or below it."""
    try:
        Path(path).resolve().relative_to(root_resolved)
    except (OSError, ValueError):
        return False
    return True


def read_safe_text(
    path: Path,
    *,
    root_resolved: Path | None = None,
    max_bytes: int = MAX_LABEL_BYTES,
) -> str:
    """Read UTF-8 text safely with optional containment and size cap."""
    p = Path(path)
    if root_resolved is not None and not _is_within(p, root_resolved):
        raise PermissionError(f"path resolves outside root: {p}")
    size = p.stat().st_size
    if size > max_bytes:
        raise ValueError(f"text file exceeds {max_bytes} bytes: {p}")
    return p.read_text(encoding="utf-8-sig")


def _csv_safe(value: object) -> str:
    """Neutralize spreadsheet formula injection in CSV cells."""
    text = str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


def detect_layout(root: str | Path, allow_external_splits: bool = False) -> dict:
    """Detect classic vs YOLO dataset layout.

    Classic: ``root/<split>/[<class>/]<image>`` with ``.txt`` labels
    sitting next to each image.
    YOLO: ``root/images/<split>/`` + ``root/labels/<split>/`` (+
    optional ``data.yaml`` with class ``names``). A ``data.yaml``
    whose ``train``/``val``/``test`` entries resolve to existing
    directories also triggers YOLO mode, with those directories as
    the image dirs. When ``data.yaml`` has a ``path`` entry, split
    paths resolve against it first and fall back to the ``data.yaml``
    directory, so Ultralytics-style files keep working.

    A ``data.yaml`` ships with the dataset, so it is untrusted input:
    split paths (absolute, ``../`` or via a symlinked directory) that
    resolve outside ``root`` are refused by default and recorded in
    ``warnings`` / ``skipped_external_splits``. Pass
    ``allow_external_splits=True`` only when the user explicitly
    trusts the dataset to point elsewhere.

    Returns ``{"mode", "image_dirs", "label_dirs", "names",
    "data_yaml", "warnings", "skipped_external_splits"}``. In
    classic mode the dir maps are empty.
    """
    import os

    root = Path(root)
    root_resolved = root.resolve()
    warnings: list[str] = []
    skipped_external: list[dict] = []

    def _accept(split: str, cand: Path) -> bool:
        if allow_external_splits or _is_within(cand, root_resolved):
            return True
        skipped_external.append({"split": split, "path": str(cand)})
        warnings.append(
            f"split {split!r} points outside the dataset root "
            f"({cand}); skipped. Pass --allow-external-splits to scan it."
        )
        return False

    names: list[str] | None = None
    data_yaml: str | None = None
    split_paths: dict[str, Path] = {}
    yaml_path = root / "data.yaml"
    if yaml_path.is_file():
        data_yaml = str(yaml_path)
        parsed = parse_data_yaml(yaml_path)
        names = parsed["names"]
        base_dir = None
        if parsed.get("path"):
            pb = Path(parsed["path"])
            if not pb.is_absolute():
                pb = yaml_path.parent / pb
            base_dir = Path(os.path.normpath(pb))
        for split, val in parsed["split_paths"].items():
            p = Path(val)
            if p.is_absolute():
                candidates = [p]
            else:
                candidates = []
                if base_dir is not None:
                    candidates.append(base_dir / p)
                candidates.append(yaml_path.parent / p)
            for cand in candidates:
                cand = Path(os.path.normpath(cand))
                if not _accept(split, cand):
                    continue
                if cand.is_dir():
                    split_paths[split] = cand
                    break
    images_dir = root / "images"
    if not split_paths and not images_dir.is_dir():
        return {"mode": "classic", "image_dirs": {}, "label_dirs": {},
                "names": None, "data_yaml": data_yaml,
                "warnings": warnings,
                "skipped_external_splits": skipped_external}
    image_dirs = dict(split_paths)
    if images_dir.is_dir():
        for sub in sorted(images_dir.iterdir()):
            if sub.is_dir() and sub.name not in image_dirs and _accept(sub.name, sub):
                image_dirs[sub.name] = sub
    label_dirs: dict[str, Path | None] = {}
    for split, idir in image_dirs.items():
        cand = None
        if idir.parent.name == "images":
            cand = idir.parent.parent / "labels" / split
        if cand is not None and _accept(split, cand) and cand.is_dir():
            label_dirs[split] = cand
        else:
            root_labels = root / "labels" / split
            label_dirs[split] = (
                root_labels
                if root_labels != cand
                and _accept(split, root_labels)
                and root_labels.is_dir()
                else None
            )
    return {"mode": "yolo", "image_dirs": image_dirs, "label_dirs": label_dirs,
            "names": names, "data_yaml": data_yaml,
            "warnings": warnings,
            "skipped_external_splits": skipped_external}


def _rel_or_str(path: Path, root: Path) -> str:
    try:
        return str(path.relative_to(root))
    except ValueError:
        return str(path)


def _yolo_label_for(image_path: Path, split: str, layout: dict) -> Path:
    """Label file for an image in YOLO mode (preserving nested subdirs)."""
    label_dir = layout["label_dirs"].get(split)
    if label_dir is not None:
        idir = layout["image_dirs"].get(split)
        if idir is not None:
            try:
                rel = image_path.relative_to(idir)
                return label_dir / rel.with_suffix(".txt")
            except ValueError:
                pass
        return label_dir / (image_path.stem + ".txt")
    return image_path.with_suffix(".txt")


def parse_yolo_line(line: str) -> tuple[int, list[float], str] | None:
    """Parse one Ultralytics YOLO annotation row (detect, seg, or OBB).

    Returns ``(class_id, coords, fmt)`` where ``fmt`` is:
    - ``"detect"``: 5 tokens (``cls xc yc w h``)
    - ``"obb"``:    9 tokens (``cls x1 y1 x2 y2 x3 y3 x4 y4``)
    - ``"seg"``:    >= 7 odd tokens (``cls x1 y1 x2 y2 x3 y3 ...``)

    All coordinates must be finite floats in ``[0.0, 1.0]`` and ``class_id >= 0``.
    Returns ``None`` if the row is malformed.
    """
    parts = line.split()
    n = len(parts)
    if n == 5:
        fmt = "detect"
    elif n == 9:
        fmt = "obb"
    elif n >= 7 and (n - 1) % 2 == 0:
        fmt = "seg"
    else:
        return None
    try:
        cls = int(parts[0])
        coords = [float(v) for v in parts[1:]]
    except ValueError:
        return None
    if cls < 0 or not all(math.isfinite(c) and 0.0 <= c <= 1.0 for c in coords):
        return None
    return cls, coords, fmt


def _classes_from_label(
    label_path: Path | None,
    names: list[str] | None,
    *,
    root_resolved: Path | None = None,
) -> tuple[tuple, str]:
    """Class ids + display label parsed from a YOLO ``.txt`` file.

    Returns ``(classes, display)`` where ``classes`` is the sorted
    tuple of unique class ids (empty when the file is missing or
    holds no valid rows) and ``display`` joins class names from
    ``data.yaml`` when available, else the raw ids. Invalid rows are
    ignored here; the health checks flag them separately.
    """
    if label_path is None or not Path(label_path).is_file():
        return (), ""
    ids: set[int] = set()
    try:
        lines = read_safe_text(Path(label_path), root_resolved=root_resolved).splitlines()
    except (OSError, UnicodeDecodeError, PermissionError, ValueError):
        return (), ""
    for ln in lines:
        parsed = parse_yolo_line(ln)
        if parsed is not None:
            ids.add(parsed[0])
    if not ids:
        return (), ""
    classes = tuple(sorted(ids))
    if names:
        display = ",".join(
            names[i] if 0 <= i < len(names) else str(i) for i in classes
        )
    else:
        display = ",".join(str(i) for i in classes)
    return classes, display


def discover(
    root: str | Path,
    splits: list[str],
    allow_external_splits: bool = False,
) -> tuple[list[dict], list[str], dict]:
    """Discover images under ``root`` in either supported layout.

    Returns ``(records, missing_splits, layout)``. Each record has
    ``path``, ``split``, ``label`` (display string), ``classes``
    (tuple used for conflict comparison), ``label_path`` (``Path``
    or ``None``) and ``rel``. Unless ``allow_external_splits`` is
    set, split directories and individual files (e.g. symlinks)
    resolving outside ``root`` are skipped with a layout warning,
    so an untrusted ``data.yaml`` cannot pull outside files into
    the scan -- or, in apply mode, into quarantine.
    """
    root = Path(root)
    if not root.exists():
        raise FileNotFoundError(f"Dataset root does not exist: {root}")
    if not root.is_dir():
        raise NotADirectoryError(f"Dataset root is not a directory: {root}")
    root_resolved = root.resolve()
    unique_splits = list(dict.fromkeys(splits))
    layout = detect_layout(root, allow_external_splits=allow_external_splits)
    records: list[dict] = []
    missing: list[str] = []
    seen_paths: set[Path] = set()

    def _inside(path: Path) -> bool:
        if allow_external_splits or _is_within(path, root_resolved):
            return True
        layout["warnings"].append(
            f"file outside the dataset root skipped: {path}. "
            "Pass --allow-external-splits to include it."
        )
        return False

    def _safe_label(lp: Path | None) -> Path | None:
        if lp is None:
            return None
        if not allow_external_splits and (lp.exists() or lp.is_symlink()):
            if not _is_within(lp, root_resolved):
                layout["warnings"].append(
                    f"label outside the dataset root skipped: {lp}. "
                    "Pass --allow-external-splits to include it."
                )
                return None
        return lp

    def _claim(path: Path) -> bool:
        try:
            key = path.resolve()
        except OSError:
            return False
        if key in seen_paths:
            return False
        seen_paths.add(key)
        return True

    if layout["mode"] == "yolo":
        for split in unique_splits:
            idir = layout["image_dirs"].get(split)
            if idir is None or not idir.is_dir():
                missing.append(split)
                continue
            for path in sorted(idir.rglob("*")):
                if path.is_file() and path.suffix.lower() in IMAGE_EXTENSIONS \
                        and _inside(path) and _claim(path):
                    label_path = _safe_label(_yolo_label_for(path, split, layout))
                    classes, display = _classes_from_label(
                        label_path,
                        layout["names"],
                        root_resolved=None if allow_external_splits else root_resolved,
                    )
                    records.append(
                        {
                            "path": path,
                            "split": split,
                            "label": display,
                            "classes": classes,
                            "label_path": label_path,
                            "rel": _rel_or_str(path, root),
                        }
                    )
        return records, missing, layout
    for split in unique_splits:
        split_dir = root / split
        if not split_dir.is_dir() or not _inside(split_dir):
            missing.append(split)
            continue
        for path in sorted(split_dir.rglob("*")):
            if path.is_file() and path.suffix.lower() in IMAGE_EXTENSIONS \
                    and _inside(path) and _claim(path):
                if path.parent == split_dir:
                    label = ""
                else:
                    label = path.parent.name
                records.append(
                    {
                        "path": path,
                        "split": split,
                        "label": label,
                        "classes": (label,) if label else (),
                        "label_path": _safe_label(path.with_suffix(".txt")),
                        "rel": _rel_or_str(path, root),
                    }
                )
    return records, missing, layout


def yolo_label_path(image_path: str | Path) -> Path:
    """YOLO label file sitting next to the image (same stem, .txt)."""
    p = Path(image_path)
    return p.with_suffix(".txt")


def move_to_quarantine(
    image_path: str | Path,
    root: str | Path,
    quarantine_dir: str | Path,
    move_yolo_label: bool = True,
    label_path: str | Path | None = None,
    allow_external: bool = False,
) -> dict:
    """Move one image (plus its YOLO .txt label, if any) to quarantine.

    The quarantine tree mirrors the path relative to ``root`` so two
    files with the same name in different splits/classes never clash.
    In YOLO layout the label lives in the labels tree, so it is
    mirrored under its own relative path (``labels/<split>/...``),
    not next to the quarantined image. Returns a manifest entry dict.

    Defense in depth: unless ``allow_external`` is set, an image or
    label resolving (symlinks followed) outside ``root`` is refused
    with ``ValueError`` before anything moves, even if discovery
    was bypassed.
    """
    root, quarantine_dir = Path(root), Path(quarantine_dir)
    image_path = Path(image_path)
    if not allow_external:
        root_resolved = root.resolve()
        if not _is_within(image_path, root_resolved):
            raise ValueError(
                f"refusing to quarantine file outside the dataset root: "
                f"{image_path} (root: {root}). "
                "Pass allow_external=True / --allow-external-splits to allow it."
            )
        if move_yolo_label:
            label_src = Path(label_path) if label_path else yolo_label_path(image_path)
            if label_src.is_file() and not _is_within(label_src, root_resolved):
                raise ValueError(
                    f"refusing to quarantine label outside the dataset root: "
                    f"{label_src} (root: {root}). "
                    "Pass allow_external=True / --allow-external-splits to allow it."
                )
    try:
        rel = image_path.relative_to(root)
    except ValueError:
        # Image dir outside root (data.yaml absolute path): mirror by
        # parent dir + filename instead of failing.
        rel = Path(image_path.parent.name) / image_path.name
    dest = _unique_dest(quarantine_dir / rel, image_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(image_path), str(dest))
    moved = [{"from": str(image_path), "to": str(dest)}]
    if move_yolo_label:
        label_src = Path(label_path) if label_path else yolo_label_path(image_path)
        if label_src.is_file():
            try:
                label_dest = quarantine_dir / label_src.relative_to(root)
            except ValueError:
                label_dest = dest.with_suffix(".txt")
            label_dest = _unique_dest(label_dest, label_src)
            try:
                label_dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(label_src), str(label_dest))
                moved.append({"from": str(label_src), "to": str(label_dest)})
            except Exception:
                # Roll back the image move so image/label stay consistent.
                if dest.exists() and not image_path.exists():
                    shutil.move(str(dest), str(image_path))
                raise
    return {"image": str(image_path), "quarantined_to": str(dest), "moved": moved}


def _unique_dest(dest: Path, source: Path) -> Path:
    """Avoid silently overwriting an existing quarantine file.

    The normal quarantine tree mirrors the path relative to the
    dataset root, so collisions cannot happen there. The
    outside-root fallback (``parent/filename``) can collide when
    two image dirs share a parent name and a filename; the second
    file used to overwrite the first. Suffix the source path's
    hash (plus a counter if still taken) instead of overwriting.
    """
    if not dest.exists():
        return dest
    digest = hashlib.sha1(str(source).encode("utf-8")).hexdigest()[:8]
    stem, suffix = dest.stem, dest.suffix
    candidate = dest.with_name(f"{stem}_{digest}{suffix}")
    i = 2
    while candidate.exists():
        candidate = dest.with_name(f"{stem}_{digest}_{i}{suffix}")
        i += 1
    return candidate


def write_manifest(quarantine_dir: str | Path, entries: list[dict]) -> Path:
    """Atomically append/write ``manifest.json`` preserving prior quarantine history."""
    import os
    import tempfile

    quarantine_dir = Path(quarantine_dir)
    quarantine_dir.mkdir(parents=True, exist_ok=True)
    out = quarantine_dir / "manifest.json"
    existing: list[dict] = []
    if out.is_file():
        try:
            loaded = json.loads(out.read_text(encoding="utf-8"))
            if isinstance(loaded, list):
                existing = loaded
        except (OSError, json.JSONDecodeError):
            existing = []
    merged = existing + list(entries)
    payload = json.dumps(merged, indent=2, ensure_ascii=False)
    fd, tmp_name = tempfile.mkstemp(dir=str(quarantine_dir), prefix=".manifest_", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(payload)
        os.replace(tmp_name, out)
    except Exception:
        Path(tmp_name).unlink(missing_ok=True)
        raise
    return out


def write_conflict_report(report_dir: str | Path, conflicts: list[dict]) -> Path:
    """Write ``conflict_report.csv``: one row per label-conflict group.

    Nothing in a conflict group is ever auto-deleted; a human reviews
    this file instead.
    """
    report_dir = Path(report_dir)
    report_dir.mkdir(parents=True, exist_ok=True)
    out = report_dir / "conflict_report.csv"
    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["group_id", "method", "labels", "splits", "files"])
        for c in conflicts:
            w.writerow(
                [
                    _csv_safe(c["group_id"]),
                    _csv_safe(c["method"]),
                    _csv_safe(";".join(sorted(c["labels"]))),
                    _csv_safe(";".join(sorted(c["splits"]))),
                    _csv_safe(";".join(c["files"])),
                ]
            )
    return out


def write_json_report(report_dir: str | Path, report: dict) -> Path:
    report_dir = Path(report_dir)
    report_dir.mkdir(parents=True, exist_ok=True)
    out = report_dir / "report.json"
    out.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    return out


def _coco_matches(file_name: str, removed: Path, basename_counts: dict[str, int]) -> bool:
    """Whether a COCO ``file_name`` entry refers to the removed image.

    Matching is path-aware, because plain basename comparison is
    wrong in both directions:

    - Directory-prefixed names (``"train/a.jpg"``) never equal a
      bare basename, so the old code silently removed nothing.
    - Bare names shared by two splits (``"a.jpg"`` in train and
      val) matched both, so the old code deleted the innocent
      split's annotations too.

    Rules: the basename must match, and then either the COCO path
    is a suffix of the removed path (same relative layout under a
    possibly renamed root), or its immediate parent directory
    matches the removed image's parent directory (same split
    name). A bare name only matches when it is unique across the
    whole COCO file; ambiguous bare names are left alone and
    reported as warnings by the caller.
    """
    name = Path(file_name).name
    if name != removed.name:
        return False
    parts = Path(file_name).parts
    if len(parts) == 1:
        return basename_counts.get(name, 0) == 1
    normalized = file_name.replace("\\", "/")
    if str(removed).replace("\\", "/").endswith("/" + normalized):
        return True
    return len(parts) >= 2 and parts[-2] == removed.parent.name


def sync_coco(coco_path: str | Path, removed_image_paths: list[str | Path], output_path: str | Path) -> dict:
    """Return a COCO dict with removed images (and their annotations) dropped.

    ``removed_image_paths`` are matched against COCO ``file_name``
    with :func:`_coco_matches` (path-aware, not bare-basename).
    COCO entries whose bare name is shared by several images and
    carries no directory information cannot be attributed to one
    split, so they are kept and listed in ``warnings`` instead of
    being deleted on a guess. The original file is never
    overwritten: the cleaned copy goes to ``output_path``.
    """
    src_path = Path(coco_path)
    dst_path = Path(output_path)
    if src_path.resolve() == dst_path.resolve():
        raise ValueError("COCO output_path must be different from coco_path (original file is never overwritten)")
    coco = json.loads(src_path.read_text(encoding="utf-8-sig"))
    images = coco.get("images", [])
    basename_counts: dict[str, int] = {}
    has_dir_for_name: set[str] = set()
    for im in images:
        fn = im.get("file_name") or ""
        fp = Path(fn)
        name = fp.name
        basename_counts[name] = basename_counts.get(name, 0) + 1
        if len(fp.parts) > 1:
            has_dir_for_name.add(name)

    removed_by_name: dict[str, list[Path]] = {}
    for p in removed_image_paths:
        rp = Path(p)
        removed_by_name.setdefault(rp.name, []).append(rp)

    warnings: list[str] = []
    for name in removed_by_name:
        if basename_counts.get(name, 0) > 1 and name not in has_dir_for_name:
            warnings.append(
                f"basename {name!r} matches {basename_counts[name]} COCO images "
                "with no directory information; kept (ambiguous)"
            )

    drop_ids = set()
    for im in images:
        fn = im.get("file_name") or ""
        candidates = removed_by_name.get(Path(fn).name)
        if not candidates:
            continue
        if any(_coco_matches(fn, r, basename_counts) for r in candidates):
            drop_ids.add(im["id"])
    kept_images = [im for im in images if im["id"] not in drop_ids]
    kept_ids = {im["id"] for im in kept_images}
    kept_anns = [a for a in coco.get("annotations", []) if a.get("image_id") in kept_ids]
    cleaned = dict(coco)
    cleaned["images"] = kept_images
    cleaned["annotations"] = kept_anns
    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    Path(output_path).write_text(json.dumps(cleaned, indent=2, ensure_ascii=False), encoding="utf-8")
    return {
        "images_before": len(images),
        "images_after": len(kept_images),
        "annotations_before": len(coco.get("annotations", [])),
        "annotations_after": len(kept_anns),
        "output": str(output_path),
        "warnings": warnings,
    }
