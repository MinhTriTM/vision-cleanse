"""Self-contained HTML verification report for duplicate groups.

``write_html_report`` renders one card per duplicate group so a human
can *verify* each kept/removed decision visually: kept images on one
side, removed images on the other, each with its split, label and
removal reason, plus a conflict badge when the group was kept whole
because its members disagree on labels. The file is a single HTML
document: thumbnails are downscaled JPEGs embedded as data URIs, so
it opens anywhere without the dataset next to it. No JavaScript
library is needed; the filter/search script is inline and vanilla.

The report also carries the surrounding context: run summary, health
counts, label diagnostics, the health-findings table and the chart
gallery (when the charts live next to the report).
"""

from __future__ import annotations

import base64
import html
import io
import os
from pathlib import Path
from urllib.parse import quote

from PIL import Image

from .i18n import normalize_lang

MAX_THUMB = 256
MAX_PER_GROUP = 100
MAX_FINDINGS = 200

_HTML_TEXT: dict[str, dict[str, str]] = {
    "vi": {
        "title": "VisionCleanse — kiểm tra nhóm trùng lặp",
        "subtitle": (
            "Ảnh <b>giữ lại</b> viền xanh, ảnh <b>chuyển quarantine</b> "
            "viền cam kèm lý do. Nhóm có xung đột nhãn được giữ nguyên toàn bộ "
            "để rà soát, không tự xóa."
        ),
        "stat_scanned": "Ảnh đã quét",
        "stat_exact": "Nhóm exact",
        "stat_near": "Nhóm near",
        "stat_quarantine": "Chuyển quarantine",
        "stat_conflicts": "Xung đột nhãn",
        "stat_errors": "Health lỗi",
        "stat_warnings": "Health cảnh báo",
        "diag_line": (
            "Chẩn đoán nhãn: {files} file, {lines} dòng, {malformed} dòng sai định dạng, "
            "{empty} file rỗng ({rate}), class id ngoài names: {unknown}{fmt}."
        ),
        "warnings_label": "Cảnh báo",
        "unreadable_label": "Ảnh không đọc được ({count})",
        "charts_heading": "Biểu đồ",
        "filter_method": "Phương pháp",
        "filter_all": "Tất cả",
        "filter_conflict_only": "Chỉ nhóm xung đột",
        "filter_search": "Tìm",
        "filter_placeholder": "tên file, nhóm…",
        "group_heading": "Nhóm #{gid}",
        "conflict_badge": "xung đột nhãn — giữ nguyên",
        "conflict_note": "Nhóm xung đột: các ảnh giống nhau nhưng nhãn khác nhau nên không tự xóa ảnh nào.",
        "group_truncated": "Nhóm có {total} ảnh, chỉ hiển thị {shown} ảnh đầu — xem đủ danh sách trong report.json.",
        "nothumb": "Không đọc được ảnh",
        "findings_heading": "Phát hiện sức khỏe dataset",
        "col_check": "Kiểm tra",
        "col_severity": "Mức",
        "col_file": "File",
        "col_detail": "Chi tiết",
        "findings_truncated": "Hiển thị {shown}/{total} findings — xem đủ trong report.json.",
        "footer_json": "Báo cáo chi tiết dạng máy:",
    },
    "en": {
        "title": "VisionCleanse — duplicate group review",
        "subtitle": (
            "<b>Kept</b> images are outlined in green; <b>quarantined</b> images "
            "are outlined in amber with their reason. Label-conflict groups are "
            "kept intact for human review and never auto-removed."
        ),
        "stat_scanned": "Images scanned",
        "stat_exact": "Exact groups",
        "stat_near": "Near groups",
        "stat_quarantine": "To quarantine",
        "stat_conflicts": "Label conflicts",
        "stat_errors": "Health errors",
        "stat_warnings": "Health warnings",
        "diag_line": (
            "Label diagnostics: {files} files, {lines} lines, {malformed} malformed lines, "
            "{empty} empty files ({rate}), class IDs outside names: {unknown}{fmt}."
        ),
        "warnings_label": "Warnings",
        "unreadable_label": "Unreadable images ({count})",
        "charts_heading": "Charts",
        "filter_method": "Method",
        "filter_all": "All",
        "filter_conflict_only": "Conflicts only",
        "filter_search": "Search",
        "filter_placeholder": "filename, group…",
        "group_heading": "Group #{gid}",
        "conflict_badge": "label conflict — kept intact",
        "conflict_note": "Conflict group: similar images have differing labels, so none were removed automatically.",
        "group_truncated": "Group has {total} images; showing first {shown} — see report.json for the full list.",
        "nothumb": "Unreadable image",
        "findings_heading": "Health findings",
        "col_check": "Check",
        "col_severity": "Severity",
        "col_file": "File",
        "col_detail": "Detail",
        "findings_truncated": "Showing {shown}/{total} findings — see report.json for the full list.",
        "footer_json": "Machine-readable report:",
    },
    "zh": {
        "title": "VisionCleanse — 重复组审核报告",
        "subtitle": (
            "<b>保留</b>图片为绿框，<b>移入隔离区</b>图片为橙框并附原因。"
            "标签冲突组将完整保留供人工审核，不会自动删除。"
        ),
        "stat_scanned": "已扫描图片",
        "stat_exact": "完全重复组",
        "stat_near": "近似重复组",
        "stat_quarantine": "待隔离",
        "stat_conflicts": "标签冲突",
        "stat_errors": "健康错误",
        "stat_warnings": "健康警告",
        "diag_line": (
            "标签诊断：{files} 个文件，{lines} 行，{malformed} 行格式错误，"
            "{empty} 个空文件（{rate}），超出 names 的类别 ID：{unknown}{fmt}。"
        ),
        "warnings_label": "警告",
        "unreadable_label": "无法读取的图片 ({count})",
        "charts_heading": "图表",
        "filter_method": "方法",
        "filter_all": "全部",
        "filter_conflict_only": "仅冲突组",
        "filter_search": "搜索",
        "filter_placeholder": "文件名、组号…",
        "group_heading": "第 #{gid} 组",
        "conflict_badge": "标签冲突 — 已保留",
        "conflict_note": "冲突组：相似图片拥有不同标签，因此未自动移除任何图片。",
        "group_truncated": "该组共有 {total} 张图片，仅显示前 {shown} 张 — 完整列表见 report.json。",
        "nothumb": "无法读取图片",
        "findings_heading": "健康检查明细",
        "col_check": "检查项",
        "col_severity": "级别",
        "col_file": "文件",
        "col_detail": "详情",
        "findings_truncated": "显示 {shown}/{total} 条结果 — 完整列表见 report.json。",
        "footer_json": "机器可读报告：",
    },
}

CSS = """
body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
background:#EDF1F7;color:#1e293b;margin:0;padding:24px}
main{max-width:1200px;margin:0 auto}
h1{font-size:28px;margin:0 0 4px}
.sub{color:#64748b;margin:0 0 20px}
.card{background:#fff;border-radius:16px;padding:20px;margin-bottom:16px;
box-shadow:0 2px 8px rgba(0,0,0,.06)}
.stat{display:inline-block;background:#EEF2FF;border-radius:999px;
padding:6px 14px;margin:0 8px 8px 0;font-size:14px}
.stat b{color:#4F46E5}
.badge{display:inline-block;border-radius:999px;padding:2px 10px;
font-size:12px;font-weight:700}
.badge.exact{background:#DCFCE7;color:#166534}
.badge.near{background:#FEF3C7;color:#92400E}
.badge.conflict{background:#FEE2E2;color:#991B1B}
.badge.kept{border:2px solid #16A34A;color:#166534}
.badge.removed{border:2px solid #D97706;color:#92400E}
.group{border:1px solid #E2E8F0}
.group h2{font-size:18px;margin:0 0 8px}
figure{display:inline-block;vertical-align:top;width:270px;margin:0 12px 12px 0}
figure img{width:100%;border-radius:12px;display:block}
figure.kept img{outline:3px solid #16A34A}
figure.removed img{outline:3px solid #D97706}
figcaption{font-size:13px;margin-top:6px;word-break:break-all}
figcaption .path{color:#64748b;display:block;font-size:12px}
figcaption .reason{color:#92400E}
.nothumb{background:#F1F5F9;border-radius:12px;height:160px;
display:flex;align-items:center;justify-content:center;color:#64748b}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{border-bottom:1px solid #E2E8F0;text-align:left;padding:6px 8px;
vertical-align:top}
.toolbar label{margin-right:16px;font-size:14px}
.toolbar input,.toolbar select{padding:6px 10px;border-radius:8px;
border:1px solid #CBD5E1;font-size:14px}
.note{color:#64748b;font-size:13px}
"""

JS = """
function applyFilter(){
  const method = document.getElementById('f-method').value;
  const confOnly = document.getElementById('f-conflict').checked;
  const q = document.getElementById('f-search').value.toLowerCase();
  document.querySelectorAll('section.group').forEach(card => {
    let show = true;
    if (method !== 'all' && card.dataset.method !== method) show = false;
    if (confOnly && card.dataset.conflict !== '1') show = false;
    if (q && !card.dataset.text.includes(q)) show = false;
    card.style.display = show ? '' : 'none';
  });
}
document.getElementById('f-method').addEventListener('change', applyFilter);
document.getElementById('f-conflict').addEventListener('change', applyFilter);
document.getElementById('f-search').addEventListener('input', applyFilter);
"""


def _thumb_data_uri(path: str) -> str | None:
    """Downscaled JPEG thumbnail as a data URI, or None if unreadable."""
    try:
        with Image.open(path) as im:
            im = im.convert("RGB")
            im.thumbnail((MAX_THUMB, MAX_THUMB))
            buf = io.BytesIO()
            im.save(buf, format="JPEG", quality=65)
            return "data:image/jpeg;base64," + base64.b64encode(
                buf.getvalue()
            ).decode("ascii")
    except Exception:  # noqa: BLE001 - unreadable image: show a placeholder
        return None


def _figure(
    path: str,
    role: str,
    split: str,
    label: str,
    reason: str = "",
    *,
    nothumb_text: str = "Không đọc được ảnh",
) -> str:
    uri = _thumb_data_uri(path)
    if uri:
        media = f'<img src="{uri}" alt="{html.escape(Path(path).name)}" loading="lazy">'
    else:
        media = f'<div class="nothumb">{html.escape(nothumb_text)}</div>'
    reason_html = (
        f'<div class="reason">{html.escape(reason)}</div>' if reason else ""
    )
    meta = f"{html.escape(split)} · {html.escape(label)}" if label else html.escape(split)
    return (
        f'<figure class="{role}"><div>{media}</div>'
        f"<figcaption><b>{html.escape(Path(path).name)}</b>"
        f"<span class=\"path\">{meta}</span>{reason_html}"
        f"<span class=\"path\">{html.escape(path)}</span></figcaption></figure>"
    )


def write_html_report(report_dir: str | Path, report: dict, records: list[dict]) -> Path:
    """Write ``report.html`` next to ``report.json``; return its path."""
    report_dir = Path(report_dir)
    report_dir.mkdir(parents=True, exist_ok=True)
    rec_by_path = {str(r["path"]): r for r in records}
    removal_reason = {r["path"]: r.get("reason", "") for r in report.get("removals", [])}

    health = report.get("health", {}) or {}
    counts = health.get("counts", {}) or {}
    diag = health.get("label_diagnostics") or {}
    groups = report.get("groups", [])

    parts: list[str] = []
    lang_code = normalize_lang(report.get("lang"))
    tr = _HTML_TEXT[lang_code]
    report_lang = html.escape(lang_code)
    parts.append(
        f'<!DOCTYPE html><html lang="{report_lang}"><head><meta charset="utf-8">'
        '<meta http-equiv="Content-Security-Policy" '
        'content="default-src \'none\'; img-src \'self\' data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'">'
        f"<title>{html.escape(tr['title'])}</title>"
        f"<style>{CSS}</style></head><body><main>"
    )
    parts.append(
        f"<h1>{html.escape(tr['title'])}</h1>"
        f"<p class=\"sub\">{tr['subtitle']}</p>"
    )
    stats = [
        (tr["stat_scanned"], report.get("images_found", 0)),
        (tr["stat_exact"], report.get("groups_exact", 0)),
        (tr["stat_near"], report.get("groups_near", 0)),
        (tr["stat_quarantine"], report.get("to_quarantine", 0)),
        (tr["stat_conflicts"], report.get("label_conflicts", 0)),
        (tr["stat_errors"], counts.get("errors", 0)),
        (tr["stat_warnings"], counts.get("warnings", 0)),
    ]
    parts.append(
        '<div class="card">' + "".join(
            f'<span class="stat">{html.escape(str(k))}: <b>{html.escape(str(v))}</b></span>'
            for k, v in stats
        )
    )
    if diag:
        rate = diag.get("empty_label_rate")
        rate_txt = f"{100.0 * rate:.1f}%" if rate is not None else "—"
        unknown = ", ".join(map(str, diag.get("unknown_class_ids", []))) or "—"
        fmts = diag.get("formats") or {}
        fmt_parts = [f"{k}={v}" for k, v in fmts.items() if v]
        fmt_suffix = f" ({', '.join(fmt_parts)})" if fmt_parts else ""
        parts.append(
            '<p class="note">'
            + html.escape(
                tr["diag_line"].format(
                    files=diag.get("label_files", 0),
                    lines=diag.get("lines_scanned", 0),
                    malformed=diag.get("malformed_lines", 0),
                    empty=diag.get("empty_label_files", 0),
                    rate=rate_txt,
                    unknown=unknown,
                    fmt=fmt_suffix,
                )
            )
            + "</p>"
        )
    warnings = report.get("warnings") or []
    if warnings:
        parts.append(
            f'<p class="note"><b>{html.escape(tr["warnings_label"])}:</b> '
            + "; ".join(html.escape(str(w)) for w in warnings[:20])
            + "</p>"
        )
    unreadable = report.get("images_unreadable") or []
    if unreadable:
        parts.append(
            f'<p class="note"><b>{html.escape(tr["unreadable_label"].format(count=len(unreadable)))}:</b> '
            + "; ".join(html.escape(str(u)) for u in unreadable[:20])
            + "</p>"
        )
    parts.append("</div>")

    charts = report.get("charts", {}) or {}
    custom_charts_dir = charts.get("dir") if isinstance(charts, dict) else None
    charts_dir = Path(custom_charts_dir) if custom_charts_dir else (report_dir / "charts")
    charts_dir_resolved = charts_dir.resolve()
    made = charts.get("generated", []) if isinstance(charts, dict) else []
    shown: list[tuple[str, str]] = []
    for raw_name in made:
        name = str(raw_name)
        if not name or "/" in name or "\\" in name or ".." in name:
            continue
        candidate = (charts_dir / name).resolve()
        try:
            candidate.relative_to(charts_dir_resolved)
        except ValueError:
            continue
        if candidate.is_file():
            try:
                rel_src = os.path.relpath(candidate, report_dir.resolve()).replace("\\", "/")
            except ValueError:
                rel_src = f"charts/{name}"
            shown.append((name, "/".join(quote(part) for part in rel_src.split("/"))))
    if shown:
        parts.append(f'<div class="card"><h2>{html.escape(tr["charts_heading"])}</h2>')
        for name, href in shown:
            parts.append(
                f'<figure style="width:360px"><div>'
                f'<img src="{html.escape(href, quote=True)}" alt="{html.escape(name)}" loading="lazy">'
                f"</div><figcaption>{html.escape(name)}</figcaption></figure>"
            )
        parts.append("</div>")

    parts.append(
        f'<div class="card toolbar"><label>{html.escape(tr["filter_method"])}: '
        f'<select id="f-method"><option value="all">{html.escape(tr["filter_all"])}</option>'
        '<option value="exact">exact</option><option value="near">near</option>'
        "</select></label><label><input type=\"checkbox\" id=\"f-conflict\"> "
        f'{html.escape(tr["filter_conflict_only"])}</label><label> {html.escape(tr["filter_search"])}: '
        f'<input type="search" id="f-search" placeholder="{html.escape(tr["filter_placeholder"], quote=True)}">'
        "</label></div>"
    )

    for g in groups:
        kept = g.get("kept", [])
        removed = g.get("removed", [])
        conflict = bool(g.get("conflict"))
        members = [str(p) for p in kept] + [str(p) for p in removed]
        search_text = html.escape(" ".join(members + [str(g.get("group_id", ""))])).lower()
        raw_method = str(g.get("method", ""))
        method_cls = raw_method if raw_method in ("exact", "near") else "unknown"
        badges = (
            f'<span class="badge {method_cls}">{html.escape(raw_method)}</span> '
        )
        if conflict:
            badges += f'<span class="badge conflict">{html.escape(tr["conflict_badge"])}</span> '
        parts.append(
            f'<section class="card group" data-method="{html.escape(raw_method)}" '
            f'data-conflict="{"1" if conflict else "0"}" data-text="{search_text}">'
            f'<h2>{html.escape(tr["group_heading"].format(gid=g.get("group_id")))} {badges}</h2>'
        )
        shown_members = 0
        for path in kept:
            if shown_members >= MAX_PER_GROUP:
                break
            rec = rec_by_path.get(str(path), {})
            parts.append(
                _figure(
                    str(path),
                    "kept",
                    rec.get("split", ""),
                    rec.get("label", ""),
                    nothumb_text=tr["nothumb"],
                )
            )
            shown_members += 1
        for path in removed:
            if shown_members >= MAX_PER_GROUP:
                break
            rec = rec_by_path.get(str(path), {})
            parts.append(
                _figure(
                    str(path),
                    "removed",
                    rec.get("split", ""),
                    rec.get("label", ""),
                    removal_reason.get(str(path), ""),
                    nothumb_text=tr["nothumb"],
                )
            )
            shown_members += 1
        total_members = len(kept) + len(removed)
        if total_members > MAX_PER_GROUP:
            parts.append(
                '<p class="note">'
                + html.escape(tr["group_truncated"].format(total=total_members, shown=MAX_PER_GROUP))
                + "</p>"
            )
        if conflict:
            parts.append(f'<p class="note">{html.escape(tr["conflict_note"])}</p>')
        parts.append("</section>")

    findings = health.get("findings", [])
    if findings:
        parts.append(
            f'<div class="card"><h2>{html.escape(tr["findings_heading"])}</h2><table>'
            f'<tr><th>{html.escape(tr["col_check"])}</th><th>{html.escape(tr["col_severity"])}</th>'
            f'<th>{html.escape(tr["col_file"])}</th><th>{html.escape(tr["col_detail"])}</th></tr>'
        )
        for f in findings[:MAX_FINDINGS]:
            parts.append(
                "<tr><td>" + html.escape(str(f.get("check", ""))) + "</td><td>"
                + html.escape(str(f.get("severity", ""))) + "</td><td>"
                + html.escape(str(f.get("path", ""))) + "</td><td>"
                + html.escape(str(f.get("detail", ""))) + "</td></tr>"
            )
        parts.append("</table>")
        if len(findings) > MAX_FINDINGS:
            parts.append(
                '<p class="note">'
                + html.escape(tr["findings_truncated"].format(shown=MAX_FINDINGS, total=len(findings)))
                + "</p>"
            )
        parts.append("</div>")

    parts.append(
        f'<p class="note">{html.escape(tr["footer_json"])} '
        '<a href="report.json">report.json</a></p>'
        f"<script>{JS}</script></main></body></html>"
    )
    out = report_dir / "report.html"
    out.write_text("".join(parts), encoding="utf-8")
    return out
