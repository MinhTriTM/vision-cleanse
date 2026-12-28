"""Main workspace shell mirroring VIVU_APP/views/admin_view.py.

Layout:
- Shared white top header bar (tao_header)
- Left fixed sidebar (250px, white, 1px GREY_200 right border)
- Right scrollable content area on GREY_100 background
"""

from __future__ import annotations

import asyncio
import json
import math
import shutil
import threading
from pathlib import Path

import flet as ft

from gui.components.cards import (
    create_duplicate_group_card,
    create_pagination_control,
    create_section_card,
    create_stat_card,
)
from gui.components.header import tao_header
from vision_cleanse.core import clean
from vision_cleanse.i18n import t


class WorkspaceView:
    """Controller for VisionCleanse's VIVU_APP-inspired desktop/web workspace."""

    def __init__(self, page: ft.Page) -> None:
        self.page = page
        self.current_tab = "thong_ke"

        # Dataset & report state
        self.dataset_root: str = ""
        self.report_dir: str = str(Path.cwd() / "vision_cleanse_report")
        self.quarantine_dir: str = ""
        self.coco_path: str = ""
        self.report: dict | None = None
        self.report_source_path: str | None = None
        self.is_scanning: bool = False
        self.last_error: str = ""

        # Scan configuration (defaults mirror CLI)
        self.split_train = True
        self.split_val = True
        self.split_test = True
        self.phash_threshold = 10
        self.dhash_threshold = 10
        self.near_mode = "or"
        self.hash_algo = "md5"
        self.min_size = 32
        self.lang = "vi"
        self.force_yolo = False
        self.enable_charts = False

        # Duplicate review filter & pagination
        self.dup_method_filter = "all"
        self.dup_conflict_only = False
        self.dup_search = ""
        self.dup_page = 1
        self.dup_page_size = 10

        # Health filter
        self.health_severity_filter = "all"

        # File picker service (Flet 0.84.0)
        self.file_picker = ft.FilePicker()

        # Layout containers
        self.header_slot = ft.Container()
        self.sidebar_content = ft.Column(spacing=6)
        self.content_area = ft.Container(expand=True, padding=28)

    def build(self) -> ft.Control:
        """Assemble the root page layout."""
        self.refresh_chrome()
        self.render_tab(self.current_tab)
        return ft.Column(
            [
                self.header_slot,
                ft.Row(
                    [
                        ft.Container(
                            width=250,
                            bgcolor=ft.Colors.WHITE,
                            padding=15,
                            border=ft.Border.only(right=ft.BorderSide(1, ft.Colors.GREY_200)),
                            content=self.sidebar_content,
                        ),
                        self.content_area,
                    ],
                    expand=True,
                    spacing=0,
                    vertical_alignment=ft.CrossAxisAlignment.STRETCH,
                ),
            ],
            expand=True,
            spacing=0,
        )

    # ------------------------------------------------------------------
    # Navigation & chrome
    # ------------------------------------------------------------------
    def _status_summary(self) -> tuple[str, bool | None]:
        if self.is_scanning:
            return "Đang quét dataset...", None
        if not self.report:
            return "Chưa quét dataset", None
        is_clean = bool(self.report.get("clean", False))
        if is_clean:
            return "Dataset sạch", True
        counts = (self.report.get("health") or {}).get("counts") or {}
        err = counts.get("errors", 0)
        warn = counts.get("warnings", 0)
        return f"{err} lỗi · {warn} cảnh báo", False

    def refresh_chrome(self) -> None:
        status_text, is_clean = self._status_summary()
        self.header_slot.content = tao_header(
            page=self.page,
            current_tab=self.current_tab,
            on_navigate=self.switch_tab,
            on_open_report=self.open_report_dialog,
            status_text=status_text,
            is_clean=is_clean,
        )

        def create_item(label: str, icon: ft.Icons, tab_id: str, badge: str = "") -> ft.Container:
            active = self.current_tab == tab_id
            row_controls: list[ft.Control] = [
                ft.Icon(icon, color=ft.Colors.ORANGE_700 if active else ft.Colors.BLUE_GREY_400, size=22),
                ft.Text(
                    label,
                    color=ft.Colors.ORANGE_700 if active else ft.Colors.BLUE_GREY_700,
                    weight=ft.FontWeight.BOLD if active else ft.FontWeight.NORMAL,
                    size=15,
                    expand=True,
                ),
            ]
            if badge:
                row_controls.append(
                    ft.Container(
                        content=ft.Text(
                            badge,
                            size=11,
                            weight=ft.FontWeight.BOLD,
                            color=ft.Colors.ORANGE_800 if active else ft.Colors.BLUE_GREY_700,
                        ),
                        bgcolor=ft.Colors.ORANGE_100 if active else ft.Colors.GREY_200,
                        padding=ft.Padding.symmetric(horizontal=7, vertical=2),
                        border_radius=999,
                    )
                )
            return ft.Container(
                content=ft.Row(row_controls, spacing=12),
                padding=ft.Padding.symmetric(vertical=12, horizontal=14),
                border_radius=10,
                bgcolor=ft.Colors.ORANGE_50 if active else ft.Colors.TRANSPARENT,
                on_click=lambda _: self.switch_tab(tab_id),
            )

        dup_badge = str(self.report.get("duplicate_groups", "")) if self.report else ""
        conf_badge = str(self.report.get("label_conflicts", "")) if self.report else ""
        health_total = ((self.report or {}).get("health") or {}).get("counts", {}).get("total", "")
        health_badge = str(health_total) if self.report else ""

        self.sidebar_content.controls = [
            ft.Container(
                padding=ft.Padding.only(bottom=8, left=10, top=4),
                content=ft.Text(
                    "HỆ THỐNG LÀM SẠCH",
                    size=12,
                    weight=ft.FontWeight.BOLD,
                    color=ft.Colors.GREY_400,
                ),
            ),
            create_item("Thống kê", ft.Icons.ANALYTICS, "thong_ke"),
            create_item("Quét dataset", ft.Icons.FOLDER_OPEN, "quet"),
            create_item("Nhóm trùng lặp", ft.Icons.COMPARE, "nhom_trung", dup_badge),
            create_item("Xung đột nhãn", ft.Icons.REPORT_PROBLEM, "xung_dot", conf_badge),
            create_item("Sức khỏe ảnh", ft.Icons.HEALTH_AND_SAFETY, "suc_khoe", health_badge),
            create_item("Biểu đồ", ft.Icons.INSERT_CHART, "bieu_do"),
            create_item("Quarantine", ft.Icons.INVENTORY_2, "quarantine"),
            ft.Divider(height=24, color=ft.Colors.GREY_200),
            ft.Container(
                padding=ft.Padding.symmetric(horizontal=10),
                content=ft.Column(
                    [
                        ft.Text("MẸO AN TOÀN", size=11, weight=ft.FontWeight.BOLD, color=ft.Colors.GREY_400),
                        ft.Text(
                            "Mặc định luôn chạy Dry-run (không đụng file). "
                            "Khi Apply, ảnh trùng được chuyển vào quarantine kèm manifest.json.",
                            size=12,
                            color=ft.Colors.GREY_600,
                        ),
                    ],
                    spacing=4,
                ),
            ),
        ]

    def switch_tab(self, tab_id: str) -> None:
        self.current_tab = tab_id
        self.refresh_chrome()
        self.render_tab(tab_id)
        self.page.update()

    def render_tab(self, tab_id: str) -> None:
        if tab_id == "thong_ke":
            self.content_area.content = self._view_thong_ke()
        elif tab_id == "quet":
            self.content_area.content = self._view_quet()
        elif tab_id == "nhom_trung":
            self.content_area.content = self._view_nhom_trung()
        elif tab_id == "xung_dot":
            self.content_area.content = self._view_xung_dot()
        elif tab_id == "suc_khoe":
            self.content_area.content = self._view_suc_khoe()
        elif tab_id == "bieu_do":
            self.content_area.content = self._view_bieu_do()
        elif tab_id == "quarantine":
            self.content_area.content = self._view_quarantine()

    # ------------------------------------------------------------------
    # Dialogs & helpers
    # ------------------------------------------------------------------
    def _show_snack(self, msg: str, color: str = ft.Colors.BLUE_GREY_800) -> None:
        snack = ft.SnackBar(ft.Text(msg, color=ft.Colors.WHITE), bgcolor=color, duration=3000)
        self.page.overlay.append(snack)
        snack.open = True
        self.page.update()

    def _confirm_dialog(self, title: str, message: str, on_confirm, danger: bool = False) -> None:
        def close_dlg(_e: ft.ControlEvent) -> None:
            dlg.open = False
            self.page.update()

        def ok_dlg(_e: ft.ControlEvent) -> None:
            dlg.open = False
            self.page.update()
            on_confirm()

        dlg = ft.AlertDialog(
            modal=True,
            title=ft.Text(title, weight=ft.FontWeight.BOLD),
            content=ft.Text(message),
            actions=[
                ft.TextButton("Hủy", on_click=close_dlg),
                ft.ElevatedButton(
                    "Đồng ý",
                    on_click=ok_dlg,
                    bgcolor=ft.Colors.RED_700 if danger else ft.Colors.ORANGE_700,
                    color=ft.Colors.WHITE,
                ),
            ],
            actions_alignment=ft.MainAxisAlignment.END,
        )
        self.page.overlay.append(dlg)
        dlg.open = True
        self.page.update()

    def open_report_dialog(self) -> None:
        """Load an existing report.json (e.g., from CLI or Colab/Kaggle output)."""

        async def pick_and_load() -> None:
            files = await self.file_picker.pick_files(
                dialog_title="Chọn file report.json",
                allowed_extensions=["json"],
                allow_multiple=False,
            )
            if not files:
                return
            path = files[0].path
            if not path:
                return
            try:
                data = json.loads(Path(path).read_text(encoding="utf-8"))
                self.report = data
                self.report_source_path = path
                self.report_dir = str(Path(path).parent)
                self.dup_page = 1
                self.refresh_chrome()
                self.render_tab("thong_ke")
                self.current_tab = "thong_ke"
                self.refresh_chrome()
                self._show_snack(f"Đã mở báo cáo: {Path(path).name}", ft.Colors.GREEN_700)
            except Exception as exc:  # noqa: BLE001
                self._show_snack(f"Lỗi đọc report.json: {exc}", ft.Colors.RED_700)

        self.page.run_task(pick_and_load)

    def _empty_state(self, title: str, subtitle: str) -> ft.Control:
        return create_section_card(
            ft.Column(
                [
                    ft.Icon(ft.Icons.FOLDER_SEARCH if hasattr(ft.Icons, "FOLDER_SEARCH") else ft.Icons.SEARCH,
                            size=48, color=ft.Colors.ORANGE_400),
                    ft.Text(title, size=18, weight=ft.FontWeight.BOLD, color=ft.Colors.BLUE_GREY_900),
                    ft.Text(subtitle, size=14, color=ft.Colors.GREY_600, text_align=ft.TextAlign.CENTER),
                    ft.Row(
                        [
                            ft.ElevatedButton(
                                "Quét dataset ngay",
                                icon=ft.Icons.PLAY_ARROW,
                                bgcolor=ft.Colors.ORANGE_700,
                                color=ft.Colors.WHITE,
                                on_click=lambda _: self.switch_tab("quet"),
                                style=ft.ButtonStyle(shape=ft.RoundedRectangleBorder(radius=10)),
                            ),
                            ft.OutlinedButton(
                                "Mở report.json có sẵn",
                                icon=ft.Icons.UPLOAD_FILE,
                                on_click=lambda _: self.open_report_dialog(),
                                style=ft.ButtonStyle(shape=ft.RoundedRectangleBorder(radius=10)),
                            ),
                        ],
                        alignment=ft.MainAxisAlignment.CENTER,
                        spacing=12,
                    ),
                ],
                horizontal_alignment=ft.CrossAxisAlignment.CENTER,
                spacing=12,
            ),
            padding=40,
        )

    def _page_header(self, title: str, subtitle: str) -> ft.Control:
        return ft.Column(
            [
                ft.Text(title, size=26, weight=ft.FontWeight.BOLD, color=ft.Colors.BLUE_GREY_900),
                ft.Text(subtitle, size=14, color=ft.Colors.GREY_600),
            ],
            spacing=2,
        )

    # ------------------------------------------------------------------
    # Tab 1: Thống kê (mirrors VIVU_APP view_thong_ke)
    # ------------------------------------------------------------------
    def _view_thong_ke(self) -> ft.Control:
        if not self.report:
            return ft.ListView(
                [
                    self._page_header(
                        "Tổng quan VisionCleanse",
                        "Giao diện desktop/web theo phong cách ViVu App để kiểm tra trùng lặp và sức khỏe dataset.",
                    ),
                    ft.Divider(height=16, color=ft.Colors.TRANSPARENT),
                    self._empty_state(
                        "Chưa có dữ liệu báo cáo",
                        "Chọn thư mục dataset để chạy Dry-run hoặc mở một file report.json đã xuất trước đó.",
                    ),
                ],
                expand=True,
                spacing=12,
            )

        r = self.report
        health = r.get("health") or {}
        counts = health.get("counts") or {}
        diag = health.get("label_diagnostics") or {}

        kpi_row = ft.Row(
            [
                create_stat_card("Ảnh đã quét", r.get("images_found", 0), ft.Icons.IMAGE, ft.Colors.ORANGE_700),
                create_stat_card("Nhóm exact", r.get("groups_exact", 0), ft.Icons.CONTENT_COPY, ft.Colors.GREEN_700),
                create_stat_card("Nhóm near", r.get("groups_near", 0), ft.Icons.COMPARE, ft.Colors.AMBER_700),
                create_stat_card("Quarantine", r.get("to_quarantine", 0), ft.Icons.INVENTORY_2, ft.Colors.DEEP_ORANGE_700),
                create_stat_card("Xung đột nhãn", r.get("label_conflicts", 0), ft.Icons.REPORT_PROBLEM, ft.Colors.RED_700),
                create_stat_card("Cảnh báo / Lỗi", counts.get("total", 0), ft.Icons.HEALTH_AND_SAFETY, ft.Colors.INDIGO_600),
            ],
            wrap=True,
            spacing=16,
            run_spacing=16,
        )

        # Horizontal bar chart inspired by VIVU_APP's ranked trend bars
        metrics = [
            ("Ảnh không đọc được", len(r.get("images_unreadable") or []), ft.Colors.RED_400),
            ("Nhóm trùng exact (MD5/SHA)", r.get("groups_exact", 0), ft.Colors.ORANGE_600),
            ("Nhóm trùng near (pHash/dHash)", r.get("groups_near", 0), ft.Colors.ORANGE_400),
            ("File đưa vào quarantine", r.get("to_quarantine", 0), ft.Colors.AMBER_600),
            ("Nhóm xung đột nhãn", r.get("label_conflicts", 0), ft.Colors.RED_600),
            ("Phát hiện health", counts.get("total", 0), ft.Colors.BLUE_GREY_400),
        ]
        max_val = max([m[1] for m in metrics] + [1])
        bars: list[ft.Control] = []
        for idx, (label, val, color) in enumerate(metrics):
            pct = val / max_val
            bar_w = max(8, int(pct * 520)) if val > 0 else 4
            bars.append(
                ft.Container(
                    content=ft.Column(
                        [
                            ft.Row(
                                [
                                    ft.Row(
                                        [
                                            ft.Container(
                                                content=ft.Text(
                                                    str(idx + 1),
                                                    color=ft.Colors.WHITE,
                                                    weight=ft.FontWeight.BOLD,
                                                    size=12,
                                                ),
                                                bgcolor=color,
                                                width=24,
                                                height=24,
                                                border_radius=12,
                                                alignment=ft.Alignment(0, 0),
                                            ),
                                            ft.Text(label, weight=ft.FontWeight.BOLD, size=14, color=ft.Colors.BLUE_GREY_800),
                                        ],
                                        spacing=10,
                                    ),
                                    ft.Text(str(val), size=14, weight=ft.FontWeight.BOLD, color=ft.Colors.BLUE_GREY_900),
                                ],
                                alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                            ),
                            ft.Container(
                                width=bar_w,
                                height=14,
                                bgcolor=color,
                                border_radius=8,
                                animate=ft.Animation(400, ft.AnimationCurve.DECELERATE),
                            ),
                        ],
                        spacing=6,
                    ),
                    padding=14,
                    bgcolor=ft.Colors.GREY_50,
                    border_radius=12,
                    border=ft.Border.all(1, ft.Colors.GREY_200),
                )
            )

        mode_label = "Dry-run (chỉ báo cáo, chưa di chuyển file)" if r.get("dry_run", True) else "Apply (đã chuyển vào quarantine)"
        info_lines = [
            ft.Text(f"Chế độ chạy: {mode_label}", size=14, weight=ft.FontWeight.BOLD, color=ft.Colors.BLUE_GREY_800),
            ft.Text(f"Splits đã quét: {', '.join(r.get('splits_scanned') or []) or 'none'}", size=13, color=ft.Colors.GREY_700),
            ft.Text(f"Quy tắc near-duplicate: {r.get('near_mode', 'or').upper()}", size=13, color=ft.Colors.GREY_700),
        ]
        if self.report_source_path:
            info_lines.append(
                ft.Text(f"Nguồn báo cáo: {self.report_source_path}", size=12, color=ft.Colors.GREY_600, selectable=True)
            )
        if diag:
            rate = diag.get("empty_label_rate")
            rate_txt = f"{100.0 * rate:.1f}%" if rate is not None else "—"
            info_lines.append(
                ft.Text(
                    f"Chẩn đoán YOLO: {diag.get('label_files', 0)} file · "
                    f"{diag.get('lines_scanned', 0)} dòng · "
                    f"{diag.get('malformed_lines', 0)} lỗi cú pháp · "
                    f"{diag.get('empty_label_files', 0)} rỗng ({rate_txt})",
                    size=13,
                    color=ft.Colors.BLUE_GREY_700,
                )
            )

        return ft.ListView(
            [
                self._page_header(
                    "Thống kê tổng quan",
                    "Tóm tắt kết quả phát hiện trùng lặp, rò rỉ split và sức khỏe dataset.",
                ),
                kpi_row,
                create_section_card(ft.Column(info_lines, spacing=6)),
                create_section_card(
                    ft.Column(
                        [
                            ft.Row(
                                [
                                    ft.Icon(ft.Icons.BAR_CHART, color=ft.Colors.ORANGE_700),
                                    ft.Text(
                                        "PHÂN BỐ VẤN ĐỀ PHÁT HIỆN",
                                        size=16,
                                        weight=ft.FontWeight.BOLD,
                                        color=ft.Colors.BLUE_GREY_800,
                                    ),
                                ],
                                spacing=8,
                            ),
                            *bars,
                        ],
                        spacing=10,
                    )
                ),
            ],
            expand=True,
            spacing=18,
            padding=ft.Padding.only(bottom=24),
        )

    # ------------------------------------------------------------------
    # Tab 2: Quét dataset
    # ------------------------------------------------------------------
    def _run_scan(self, apply_changes: bool) -> None:
        root = self.dataset_root.strip()
        if not root or not Path(root).is_dir():
            self._show_snack("Vui lòng chọn thư mục dataset hợp lệ.", ft.Colors.RED_700)
            return

        splits = [
            s
            for s, enabled in [
                ("train", self.split_train),
                ("val", self.split_val),
                ("test", self.split_test),
            ]
            if enabled
        ]
        if not splits:
            self._show_snack("Cần chọn ít nhất một split (train/val/test).", ft.Colors.RED_700)
            return

        def execute() -> None:
            self.is_scanning = True
            self.last_error = ""
            self.refresh_chrome()
            self.render_tab("quet")
            self.page.update()

            def worker() -> None:
                try:
                    report_dir = self.report_dir.strip() or str(Path(root) / "vision_cleanse_report")
                    charts_dir = str(Path(report_dir) / "charts") if self.enable_charts else None
                    qdir = self.quarantine_dir.strip() or None
                    coco = self.coco_path.strip() or None
                    result = clean(
                        root=root,
                        splits=tuple(splits),
                        phash_threshold=int(self.phash_threshold),
                        dhash_threshold=int(self.dhash_threshold),
                        hash_algo=self.hash_algo,
                        near_mode=self.near_mode,
                        dry_run=not apply_changes,
                        quarantine_dir=qdir,
                        report_dir=report_dir,
                        coco_path=coco,
                        lang=self.lang,
                        min_size=int(self.min_size),
                        yolo=True if self.force_yolo else None,
                        charts_dir=charts_dir,
                    )
                    self.report = result
                    self.report_dir = report_dir
                    self.report_source_path = str(Path(report_dir) / "report.json")
                    self.dup_page = 1
                    if "quarantine_dir" in result:
                        self.quarantine_dir = result["quarantine_dir"]
                    self.is_scanning = False
                    self.current_tab = "thong_ke"
                    self.refresh_chrome()
                    self.render_tab("thong_ke")
                    msg = "Hoàn tất quét Dry-run!" if not apply_changes else "Đã áp dụng Quarantine thành công!"
                    self._show_snack(msg, ft.Colors.GREEN_700)
                except Exception as exc:  # noqa: BLE001
                    self.is_scanning = False
                    self.last_error = str(exc)
                    self.refresh_chrome()
                    self.render_tab("quet")
                    self._show_snack(f"Lỗi khi quét: {exc}", ft.Colors.RED_700)

            threading.Thread(target=worker, daemon=True).start()

        if apply_changes:
            self._confirm_dialog(
                "Xác nhận áp dụng Quarantine",
                "Các file bị xác định là trùng lặp (và file nhãn YOLO tương ứng nếu có) "
                "sẽ được CHUYỂN vào thư mục quarantine kèm manifest.json. Không xóa cứng. Tiếp tục?",
                on_confirm=execute,
                danger=True,
            )
        else:
            execute()

    def _view_quet(self) -> ft.Control:
        root_field = ft.TextField(
            label="Đường dẫn thư mục dataset (Classic hoặc YOLO)",
            value=self.dataset_root,
            hint_text=r"VD: K:\datasets\my_yolo_dataset",
            expand=True,
            border_radius=10,
            on_change=lambda e: setattr(self, "dataset_root", e.control.value or ""),
        )
        report_dir_field = ft.TextField(
            label="Thư mục xuất báo cáo (report.json / report.html)",
            value=self.report_dir,
            expand=True,
            border_radius=10,
            on_change=lambda e: setattr(self, "report_dir", e.control.value or ""),
        )
        coco_field = ft.TextField(
            label="File COCO JSON (tùy chọn)",
            value=self.coco_path,
            expand=True,
            border_radius=10,
            on_change=lambda e: setattr(self, "coco_path", e.control.value or ""),
        )
        phash_label = ft.Text(f"Ngưỡng pHash: {self.phash_threshold}", weight=ft.FontWeight.BOLD, size=13)
        dhash_label = ft.Text(f"Ngưỡng dHash: {self.dhash_threshold}", weight=ft.FontWeight.BOLD, size=13)

        async def browse_dataset(_e: ft.ControlEvent) -> None:
            path = await self.file_picker.get_directory_path(dialog_title="Chọn thư mục dataset")
            if path:
                self.dataset_root = path
                root_field.value = path
                self.page.update()

        async def browse_report(_e: ft.ControlEvent) -> None:
            path = await self.file_picker.get_directory_path(dialog_title="Chọn thư mục lưu báo cáo")
            if path:
                self.report_dir = path
                report_dir_field.value = path
                self.page.update()

        async def browse_coco(_e: ft.ControlEvent) -> None:
            files = await self.file_picker.pick_files(
                dialog_title="Chọn file COCO JSON",
                allowed_extensions=["json"],
                allow_multiple=False,
            )
            if files and files[0].path:
                self.coco_path = files[0].path
                coco_field.value = files[0].path
                self.page.update()

        def on_phash(e: ft.ControlEvent) -> None:
            self.phash_threshold = int(round(e.control.value))
            phash_label.value = f"Ngưỡng pHash: {self.phash_threshold}"
            self.page.update()

        def on_dhash(e: ft.ControlEvent) -> None:
            self.dhash_threshold = int(round(e.control.value))
            dhash_label.value = f"Ngưỡng dHash: {self.dhash_threshold}"
            self.page.update()

        controls: list[ft.Control] = [
            self._page_header(
                "Cấu hình & Quét dataset",
                "Chọn thư mục dataset và điều chỉnh tham số phát hiện trùng lặp.",
            ),
        ]

        if self.is_scanning:
            controls.append(
                create_section_card(
                    ft.Row(
                        [
                            ft.ProgressRing(width=28, height=28, color=ft.Colors.ORANGE_700),
                            ft.Text(
                                "Đang quét ảnh, tính hash và kiểm tra sức khỏe dataset...",
                                size=15,
                                weight=ft.FontWeight.BOLD,
                                color=ft.Colors.ORANGE_800,
                            ),
                        ],
                        spacing=14,
                    )
                )
            )

        if self.last_error:
            controls.append(
                ft.Container(
                    padding=14,
                    border_radius=12,
                    bgcolor=ft.Colors.RED_50,
                    border=ft.Border.all(1, ft.Colors.RED_200),
                    content=ft.Text(f"Lỗi: {self.last_error}", color=ft.Colors.RED_800, size=13),
                )
            )

        controls.append(
            create_section_card(
                ft.Column(
                    [
                        ft.Text("1. Đường dẫn dữ liệu", size=16, weight=ft.FontWeight.BOLD, color=ft.Colors.BLUE_GREY_900),
                        ft.Row(
                            [
                                root_field,
                                ft.ElevatedButton(
                                    "Chọn thư mục",
                                    icon=ft.Icons.FOLDER_OPEN,
                                    on_click=lambda e: self.page.run_task(browse_dataset, e),
                                    style=ft.ButtonStyle(shape=ft.RoundedRectangleBorder(radius=10)),
                                ),
                            ],
                            spacing=10,
                        ),
                        ft.Row(
                            [
                                report_dir_field,
                                ft.OutlinedButton(
                                    "Đổi nơi lưu",
                                    icon=ft.Icons.CREATE_NEW_FOLDER,
                                    on_click=lambda e: self.page.run_task(browse_report, e),
                                    style=ft.ButtonStyle(shape=ft.RoundedRectangleBorder(radius=10)),
                                ),
                            ],
                            spacing=10,
                        ),
                        ft.Row(
                            [
                                coco_field,
                                ft.OutlinedButton(
                                    "Chọn JSON",
                                    icon=ft.Icons.DESCRIPTION,
                                    on_click=lambda e: self.page.run_task(browse_coco, e),
                                    style=ft.ButtonStyle(shape=ft.RoundedRectangleBorder(radius=10)),
                                ),
                            ],
                            spacing=10,
                        ),
                    ],
                    spacing=14,
                )
            )
        )

        controls.append(
            create_section_card(
                ft.Column(
                    [
                        ft.Text("2. Tham số thuật toán", size=16, weight=ft.FontWeight.BOLD, color=ft.Colors.BLUE_GREY_900),
                        ft.Row(
                            [
                                ft.Text("Splits cần quét:", size=14, weight=ft.FontWeight.BOLD),
                                ft.Checkbox(
                                    label="train",
                                    value=self.split_train,
                                    active_color=ft.Colors.ORANGE_700,
                                    on_change=lambda e: setattr(self, "split_train", bool(e.control.value)),
                                ),
                                ft.Checkbox(
                                    label="val",
                                    value=self.split_val,
                                    active_color=ft.Colors.ORANGE_700,
                                    on_change=lambda e: setattr(self, "split_val", bool(e.control.value)),
                                ),
                                ft.Checkbox(
                                    label="test",
                                    value=self.split_test,
                                    active_color=ft.Colors.ORANGE_700,
                                    on_change=lambda e: setattr(self, "split_test", bool(e.control.value)),
                                ),
                            ],
                            spacing=16,
                            wrap=True,
                        ),
                        ft.Row(
                            [
                                ft.Column(
                                    [
                                        phash_label,
                                        ft.Slider(
                                            min=0,
                                            max=32,
                                            divisions=32,
                                            value=self.phash_threshold,
                                            active_color=ft.Colors.ORANGE_700,
                                            on_change=on_phash,
                                        ),
                                    ],
                                    expand=True,
                                    spacing=2,
                                ),
                                ft.Column(
                                    [
                                        dhash_label,
                                        ft.Slider(
                                            min=0,
                                            max=32,
                                            divisions=32,
                                            value=self.dhash_threshold,
                                            active_color=ft.Colors.ORANGE_700,
                                            on_change=on_dhash,
                                        ),
                                    ],
                                    expand=True,
                                    spacing=2,
                                ),
                            ],
                            spacing=24,
                        ),
                        ft.Row(
                            [
                                ft.Dropdown(
                                    label="Quy tắc near-duplicate",
                                    value=self.near_mode,
                                    width=220,
                                    options=[
                                        ft.dropdown.Option("or", "OR (mặc định)"),
                                        ft.dropdown.Option("and", "AND (chặt hơn)"),
                                    ],
                                    on_select=lambda e: setattr(self, "near_mode", e.control.value or "or"),
                                ),
                                ft.Dropdown(
                                    label="Hash exact (Vòng 1)",
                                    value=self.hash_algo,
                                    width=180,
                                    options=[
                                        ft.dropdown.Option("md5", "MD5"),
                                        ft.dropdown.Option("sha256", "SHA-256"),
                                    ],
                                    on_select=lambda e: setattr(self, "hash_algo", e.control.value or "md5"),
                                ),
                                ft.Dropdown(
                                    label="Ngôn ngữ báo cáo",
                                    value=self.lang,
                                    width=180,
                                    options=[
                                        ft.dropdown.Option("vi", "Tiếng Việt"),
                                        ft.dropdown.Option("en", "English"),
                                        ft.dropdown.Option("zh", "中文"),
                                    ],
                                    on_select=lambda e: setattr(self, "lang", e.control.value or "vi"),
                                ),
                                ft.TextField(
                                    label="Min size (px)",
                                    value=str(self.min_size),
                                    width=130,
                                    border_radius=10,
                                    on_change=lambda e: setattr(
                                        self,
                                        "min_size",
                                        int(e.control.value) if (e.control.value or "").isdigit() else 32,
                                    ),
                                ),
                            ],
                            wrap=True,
                            spacing=16,
                        ),
                        ft.Row(
                            [
                                ft.Switch(
                                    label="Ép bật kiểm tra nhãn YOLO (--yolo)",
                                    value=self.force_yolo,
                                    active_color=ft.Colors.ORANGE_700,
                                    on_change=lambda e: setattr(self, "force_yolo", bool(e.control.value)),
                                ),
                                ft.Switch(
                                    label="Xuất biểu đồ PNG (--charts, cần extra [charts])",
                                    value=self.enable_charts,
                                    active_color=ft.Colors.ORANGE_700,
                                    on_change=lambda e: setattr(self, "enable_charts", bool(e.control.value)),
                                ),
                            ],
                            wrap=True,
                            spacing=24,
                        ),
                        ft.Divider(height=8, color=ft.Colors.GREY_200),
                        ft.Row(
                            [
                                ft.ElevatedButton(
                                    "Chạy xem trước (Dry-run)",
                                    icon=ft.Icons.PLAY_ARROW,
                                    bgcolor=ft.Colors.ORANGE_700,
                                    color=ft.Colors.WHITE,
                                    disabled=self.is_scanning,
                                    on_click=lambda _: self._run_scan(apply_changes=False),
                                    style=ft.ButtonStyle(
                                        padding=ft.Padding.symmetric(horizontal=22, vertical=16),
                                        shape=ft.RoundedRectangleBorder(radius=10),
                                    ),
                                ),
                                ft.OutlinedButton(
                                    "Áp dụng Quarantine (--apply)",
                                    icon=ft.Icons.MOVE_TO_INBOX,
                                    disabled=self.is_scanning,
                                    on_click=lambda _: self._run_scan(apply_changes=True),
                                    style=ft.ButtonStyle(
                                        padding=ft.Padding.symmetric(horizontal=20, vertical=16),
                                        shape=ft.RoundedRectangleBorder(radius=10),
                                    ),
                                ),
                            ],
                            spacing=14,
                            wrap=True,
                        ),
                    ],
                    spacing=14,
                )
            )
        )

        return ft.ListView(controls, expand=True, spacing=18, padding=ft.Padding.only(bottom=24))

    # ------------------------------------------------------------------
    # Tab 3: Nhóm trùng lặp (side-by-side review)
    # ------------------------------------------------------------------
    def _filtered_groups(self) -> list[dict]:
        if not self.report:
            return []
        q = self.dup_search.strip().lower()
        out = []
        for g in self.report.get("groups", []):
            if self.dup_method_filter != "all" and g.get("method") != self.dup_method_filter:
                continue
            if self.dup_conflict_only and not g.get("conflict"):
                continue
            if q:
                haystack = " ".join(
                    [str(g.get("group_id", "")), *(str(p) for p in g.get("kept", [])), *(str(p) for p in g.get("removed", []))]
                ).lower()
                if q not in haystack:
                    continue
            out.append(g)
        return out

    def _view_nhom_trung(self) -> ft.Control:
        if not self.report:
            return ft.ListView(
                [
                    self._page_header("Duyệt nhóm trùng lặp", "So sánh ảnh giữ lại (viền xanh) và ảnh quarantine (viền cam)."),
                    self._empty_state("Chưa có kết quả quét", "Hãy quét dataset hoặc mở report.json để duyệt nhóm trùng."),
                ],
                expand=True,
                spacing=12,
            )

        filtered = self._filtered_groups()
        total_pages = max(1, math.ceil(len(filtered) / self.dup_page_size))
        self.dup_page = min(max(1, self.dup_page), total_pages)
        start = (self.dup_page - 1) * self.dup_page_size
        page_items = filtered[start : start + self.dup_page_size]
        removal_reasons = {r.get("path", ""): r.get("reason", "") for r in self.report.get("removals", [])}

        def apply_filter_reload() -> None:
            self.dup_page = 1
            self.render_tab("nhom_trung")
            self.page.update()

        toolbar = create_section_card(
            ft.Row(
                [
                    ft.Dropdown(
                        label="Phương pháp",
                        value=self.dup_method_filter,
                        width=170,
                        options=[
                            ft.dropdown.Option("all", "Tất cả"),
                            ft.dropdown.Option("exact", "Exact (MD5/SHA)"),
                            ft.dropdown.Option("near", "Near (pHash/dHash)"),
                        ],
                        on_select=lambda e: (setattr(self, "dup_method_filter", e.control.value or "all"), apply_filter_reload()),
                    ),
                    ft.Checkbox(
                        label="Chỉ xung đột nhãn",
                        value=self.dup_conflict_only,
                        active_color=ft.Colors.RED_700,
                        on_change=lambda e: (setattr(self, "dup_conflict_only", bool(e.control.value)), apply_filter_reload()),
                    ),
                    ft.TextField(
                        label="Tìm tên file / mã nhóm",
                        value=self.dup_search,
                        width=280,
                        border_radius=10,
                        prefix_icon=ft.Icons.SEARCH,
                        on_submit=lambda e: (setattr(self, "dup_search", e.control.value or ""), apply_filter_reload()),
                        on_change=lambda e: setattr(self, "dup_search", e.control.value or ""),
                    ),
                    ft.ElevatedButton(
                        "Lọc",
                        icon=ft.Icons.FILTER_LIST,
                        bgcolor=ft.Colors.ORANGE_700,
                        color=ft.Colors.WHITE,
                        on_click=lambda _: apply_filter_reload(),
                        style=ft.ButtonStyle(shape=ft.RoundedRectangleBorder(radius=10)),
                    ),
                    ft.Text(f"Hiển thị {len(filtered)} nhóm", size=13, color=ft.Colors.GREY_600),
                ],
                wrap=True,
                spacing=14,
                vertical_alignment=ft.CrossAxisAlignment.CENTER,
            ),
            padding=16,
        )

        controls: list[ft.Control] = [
            self._page_header(
                "Duyệt nhóm trùng lặp",
                "Ảnh giữ lại có viền xanh lá, ảnh dự kiến/đã đưa vào quarantine có viền cam kèm lý do.",
            ),
            toolbar,
        ]

        if not page_items:
            controls.append(
                create_section_card(
                    ft.Text("Không có nhóm trùng lặp nào khớp bộ lọc hiện tại.", color=ft.Colors.GREY_600),
                    padding=30,
                )
            )
        else:
            for g in page_items:
                controls.append(create_duplicate_group_card(g, removal_reasons))
            controls.append(
                create_pagination_control(
                    self.dup_page,
                    total_pages,
                    on_prev=lambda _: (setattr(self, "dup_page", max(1, self.dup_page - 1)), self.render_tab("nhom_trung"), self.page.update()),
                    on_next=lambda _: (setattr(self, "dup_page", min(total_pages, self.dup_page + 1)), self.render_tab("nhom_trung"), self.page.update()),
                )
            )

        return ft.ListView(controls, expand=True, spacing=16, padding=ft.Padding.only(bottom=24))

    # ------------------------------------------------------------------
    # Tab 4: Xung đột nhãn
    # ------------------------------------------------------------------
    def _view_xung_dot(self) -> ft.Control:
        if not self.report:
            return ft.ListView(
                [
                    self._page_header("Xung đột nhãn", "Các nhóm giống nhau nhưng khác class (không bao giờ tự xóa)."),
                    self._empty_state("Chưa có dữ liệu", "Quét dataset hoặc mở report.json để kiểm tra xung đột nhãn."),
                ],
                expand=True,
                spacing=12,
            )

        conflicts = self.report.get("conflicts") or []
        conflict_groups = [g for g in self.report.get("groups", []) if g.get("conflict")]
        controls: list[ft.Control] = [
            self._page_header(
                "Xung đột nhãn (Label Conflicts)",
                "VisionCleanse giữ nguyên toàn bộ nhóm xung đột để bạn rà soát tay, tuyệt đối không tự xóa.",
            ),
        ]

        if not conflicts and not conflict_groups:
            controls.append(
                create_section_card(
                    ft.Row(
                        [
                            ft.Icon(ft.Icons.CHECK_CIRCLE, color=ft.Colors.GREEN_700, size=32),
                            ft.Text(
                                "Không phát hiện xung đột nhãn nào!",
                                size=16,
                                weight=ft.FontWeight.BOLD,
                                color=ft.Colors.GREEN_800,
                            ),
                        ],
                        spacing=12,
                    ),
                    padding=28,
                )
            )
        else:
            for g in conflict_groups:
                controls.append(create_duplicate_group_card(g, {}))
            if conflicts and not conflict_groups:
                controls.append(
                    create_section_card(
                        ft.Text(json.dumps(conflicts, ensure_ascii=False, indent=2), selectable=True, size=12)
                    )
                )

        return ft.ListView(controls, expand=True, spacing=16, padding=ft.Padding.only(bottom=24))

    # ------------------------------------------------------------------
    # Tab 5: Sức khỏe ảnh (health findings)
    # ------------------------------------------------------------------
    def _view_suc_khoe(self) -> ft.Control:
        if not self.report:
            return ft.ListView(
                [
                    self._page_header("Sức khỏe dataset", "Phát hiện file rỗng, hỏng, ảnh trơn, ảnh quá nhỏ và lỗi nhãn YOLO."),
                    self._empty_state("Chưa có dữ liệu", "Quét dataset hoặc mở report.json để xem kết quả kiểm tra sức khỏe."),
                ],
                expand=True,
                spacing=12,
            )

        health = self.report.get("health") or {}
        findings = health.get("findings") or []
        if self.health_severity_filter != "all":
            findings = [f for f in findings if f.get("severity") == self.health_severity_filter]

        def on_sev(e: ft.ControlEvent) -> None:
            self.health_severity_filter = e.control.value or "all"
            self.render_tab("suc_khoe")
            self.page.update()

        rows: list[ft.DataRow] = []
        for f in findings[:200]:
            sev = str(f.get("severity", "warning"))
            sev_color = ft.Colors.RED_700 if sev == "error" else ft.Colors.AMBER_800
            check_key = "check_" + str(f.get("check", ""))
            check_label = t(check_key, self.lang)
            if check_label == check_key:
                check_label = str(f.get("check", ""))
            rows.append(
                ft.DataRow(
                    cells=[
                        ft.DataCell(
                            ft.Container(
                                content=ft.Text(sev.upper(), size=11, weight=ft.FontWeight.BOLD, color=sev_color),
                                bgcolor=ft.Colors.RED_50 if sev == "error" else ft.Colors.AMBER_50,
                                padding=ft.Padding.symmetric(horizontal=8, vertical=2),
                                border_radius=999,
                            )
                        ),
                        ft.DataCell(ft.Text(check_label, size=13)),
                        ft.DataCell(ft.Text(str(f.get("path", "")), size=12, selectable=True)),
                        ft.DataCell(ft.Text(str(f.get("detail", "") or "—"), size=12, color=ft.Colors.GREY_700)),
                    ]
                )
            )

        controls: list[ft.Control] = [
            self._page_header(
                "Sức khỏe ảnh & nhãn YOLO",
                "Liệt kê các phát hiện từ bộ kiểm tra health suite của VisionCleanse.",
            ),
            create_section_card(
                ft.Row(
                    [
                        ft.Dropdown(
                            label="Mức độ",
                            value=self.health_severity_filter,
                            width=180,
                            options=[
                                ft.dropdown.Option("all", "Tất cả"),
                                ft.dropdown.Option("error", "Error (Lỗi)"),
                                ft.dropdown.Option("warning", "Warning (Cảnh báo)"),
                            ],
                            on_select=on_sev,
                        ),
                        ft.Text(
                            f"Hiển thị {min(len(findings), 200)} / {len(findings)} phát hiện",
                            size=13,
                            color=ft.Colors.GREY_600,
                        ),
                    ],
                    spacing=16,
                    vertical_alignment=ft.CrossAxisAlignment.CENTER,
                ),
                padding=16,
            ),
        ]

        if not rows:
            controls.append(
                create_section_card(
                    ft.Row(
                        [
                            ft.Icon(ft.Icons.VERIFIED, color=ft.Colors.GREEN_700, size=28),
                            ft.Text("Không có phát hiện lỗi/cảnh báo ở bộ lọc này.", color=ft.Colors.GREEN_800, weight=ft.FontWeight.BOLD),
                        ],
                        spacing=10,
                    ),
                    padding=26,
                )
            )
        else:
            controls.append(
                create_section_card(
                    ft.DataTable(
                        columns=[
                            ft.DataColumn(ft.Text("Mức độ", weight=ft.FontWeight.BOLD)),
                            ft.DataColumn(ft.Text("Kiểm tra", weight=ft.FontWeight.BOLD)),
                            ft.DataColumn(ft.Text("Đường dẫn", weight=ft.FontWeight.BOLD)),
                            ft.DataColumn(ft.Text("Chi tiết", weight=ft.FontWeight.BOLD)),
                        ],
                        rows=rows,
                        heading_row_color=ft.Colors.GREY_100,
                    ),
                    padding=12,
                )
            )

        return ft.ListView(controls, expand=True, spacing=16, padding=ft.Padding.only(bottom=24))

    # ------------------------------------------------------------------
    # Tab 6: Biểu đồ (gallery PNG charts from <report_dir>/charts)
    # ------------------------------------------------------------------
    def _view_bieu_do(self) -> ft.Control:
        charts_dir = Path(self.report_dir) / "charts"
        pngs = sorted(charts_dir.glob("*.png")) if charts_dir.is_dir() else []

        controls: list[ft.Control] = [
            self._page_header(
                "Thư viện biểu đồ dataset",
                f"Nguồn: {charts_dir}",
            ),
        ]
        if not pngs:
            controls.append(
                create_section_card(
                    ft.Column(
                        [
                            ft.Icon(ft.Icons.INSERT_CHART_OUTLINED, size=48, color=ft.Colors.ORANGE_400),
                            ft.Text("Chưa tìm thấy biểu đồ PNG nào.", size=16, weight=ft.FontWeight.BOLD),
                            ft.Text(
                                "Bật tùy chọn 'Xuất biểu đồ PNG (--charts)' trong tab Quét dataset "
                                "(hoặc chạy CLI kèm --charts) để xem 25 biểu đồ phân tích ở đây.",
                                size=13,
                                color=ft.Colors.GREY_600,
                                text_align=ft.TextAlign.CENTER,
                            ),
                        ],
                        horizontal_alignment=ft.CrossAxisAlignment.CENTER,
                        spacing=10,
                    ),
                    padding=36,
                )
            )
        else:
            cards = [
                ft.Container(
                    width=360,
                    bgcolor=ft.Colors.WHITE,
                    padding=12,
                    border_radius=14,
                    shadow=ft.BoxShadow(blur_radius=10, color=ft.Colors.BLACK12),
                    content=ft.Column(
                        [
                            ft.Image(src=str(p), width=336, height=230, fit=ft.BoxFit.CONTAIN, border_radius=10),
                            ft.Text(p.stem, size=12, weight=ft.FontWeight.BOLD, color=ft.Colors.BLUE_GREY_800),
                        ],
                        spacing=6,
                    ),
                )
                for p in pngs
            ]
            controls.append(ft.Row(cards, wrap=True, spacing=16, run_spacing=16))

        return ft.ListView(controls, expand=True, spacing=16, padding=ft.Padding.only(bottom=24))

    # ------------------------------------------------------------------
    # Tab 7: Quarantine & Hoàn tác (Undo via manifest.json)
    # ------------------------------------------------------------------
    def _manifest_path(self) -> Path | None:
        if self.report and self.report.get("manifest"):
            p = Path(self.report["manifest"])
            if p.is_file():
                return p
        if self.quarantine_dir:
            p = Path(self.quarantine_dir) / "manifest.json"
            if p.is_file():
                return p
        return None

    def _restore_manifest(self, manifest_path: Path) -> None:
        try:
            entries = json.loads(manifest_path.read_text(encoding="utf-8"))
            restored = 0
            for entry in entries:
                moved_items = entry.get("moved")
                if isinstance(moved_items, list) and moved_items:
                    pairs = [(m.get("to"), m.get("from")) for m in moved_items if isinstance(m, dict)]
                else:
                    pairs = [(entry.get("quarantined_to"), entry.get("image"))]
                for src_s, dst_s in pairs:
                    if src_s and dst_s and Path(src_s).is_file():
                        dst = Path(dst_s)
                        dst.parent.mkdir(parents=True, exist_ok=True)
                        shutil.move(src_s, str(dst))
                        restored += 1
            self._show_snack(f"Đã khôi phục {restored} file từ quarantine!", ft.Colors.GREEN_700)
            self.render_tab("quarantine")
            self.page.update()
        except Exception as exc:  # noqa: BLE001
            self._show_snack(f"Lỗi khi khôi phục: {exc}", ft.Colors.RED_700)

    def _view_quarantine(self) -> ft.Control:
        mpath = self._manifest_path()

        async def pick_manifest(_e: ft.ControlEvent) -> None:
            files = await self.file_picker.pick_files(
                dialog_title="Chọn manifest.json trong thư mục quarantine",
                allowed_extensions=["json"],
                allow_multiple=False,
            )
            if files and files[0].path:
                self.quarantine_dir = str(Path(files[0].path).parent)
                self.render_tab("quarantine")
                self.page.update()

        controls: list[ft.Control] = [
            self._page_header(
                "Quarantine & Hoàn tác (Undo)",
                "Xem danh sách file đã chuyển vào quarantine và khôi phục lại vị trí gốc từ manifest.json.",
            ),
            create_section_card(
                ft.Row(
                    [
                        ft.OutlinedButton(
                            "Chọn manifest.json",
                            icon=ft.Icons.UPLOAD_FILE,
                            on_click=lambda e: self.page.run_task(pick_manifest, e),
                            style=ft.ButtonStyle(shape=ft.RoundedRectangleBorder(radius=10)),
                        ),
                        ft.Text(
                            f"Manifest hiện tại: {mpath}" if mpath else "Chưa chọn manifest.json",
                            size=13,
                            color=ft.Colors.GREY_700,
                            selectable=True,
                        ),
                    ],
                    spacing=14,
                    wrap=True,
                ),
                padding=16,
            ),
        ]

        if mpath and mpath.is_file():
            try:
                entries = json.loads(mpath.read_text(encoding="utf-8"))
                if not isinstance(entries, list):
                    entries = []
            except Exception as exc:  # noqa: BLE001
                entries = []
                controls.append(ft.Text(f"Không đọc được manifest.json: {exc}", color=ft.Colors.RED_700))

            controls.append(
                create_section_card(
                    ft.Column(
                        [
                            ft.Row(
                                [
                                    ft.Text(
                                        f"Tổng cộng {len(entries)} mục trong manifest",
                                        size=15,
                                        weight=ft.FontWeight.BOLD,
                                    ),
                                    ft.ElevatedButton(
                                        "Khôi phục toàn bộ",
                                        icon=ft.Icons.RESTORE,
                                        bgcolor=ft.Colors.ORANGE_700,
                                        color=ft.Colors.WHITE,
                                        disabled=not entries,
                                        on_click=lambda _: self._confirm_dialog(
                                            "Khôi phục toàn bộ quarantine?",
                                            "Các file sẽ được chuyển ngược lại vị trí gốc ghi trong manifest.json.",
                                            on_confirm=lambda: self._restore_manifest(mpath),
                                        ),
                                        style=ft.ButtonStyle(shape=ft.RoundedRectangleBorder(radius=10)),
                                    ),
                                ],
                                alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                            ),
                            ft.Divider(height=10, color=ft.Colors.GREY_200),
                            *[
                                ft.ListTile(
                                    leading=ft.Icon(ft.Icons.IMAGE_NOT_SUPPORTED, color=ft.Colors.AMBER_800),
                                    title=ft.Text(Path(e.get("image", "")).name, weight=ft.FontWeight.BOLD, size=13),
                                    subtitle=ft.Text(
                                        f"Lý do: {e.get('reason', '—')}  •  Gốc: {e.get('image', '')}",
                                        size=11,
                                        color=ft.Colors.GREY_700,
                                    ),
                                )
                                for e in entries[:50]
                            ],
                        ],
                        spacing=8,
                    )
                )
            )

        return ft.ListView(controls, expand=True, spacing=16, padding=ft.Padding.only(bottom=24))
