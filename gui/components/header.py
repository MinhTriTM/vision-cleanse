"""Top navigation bar mirroring VIVU_APP/components/header.py."""

from __future__ import annotations

import os
import threading
from typing import Callable

import flet as ft


def tao_header(
    page: ft.Page,
    current_tab: str,
    on_navigate: Callable[[str], None],
    on_open_report: Callable[[], None],
    status_text: str = "Chưa quét dataset",
    is_clean: bool | None = None,
) -> ft.Container:
    """Create the shared white top header bar with orange active pills."""

    def nav_btn(label: str, icon: ft.Icons, tab_id: str) -> ft.TextButton:
        is_active = current_tab == tab_id
        active_color = ft.Colors.ORANGE_700
        default_color = ft.Colors.BLACK87
        return ft.TextButton(
            content=ft.Row(
                [
                    ft.Icon(
                        icon,
                        color=active_color if is_active else default_color,
                        size=20,
                    ),
                    ft.Text(
                        label,
                        color=active_color if is_active else default_color,
                        size=14,
                        weight=ft.FontWeight.BOLD if is_active else ft.FontWeight.NORMAL,
                    ),
                ],
                tight=True,
                spacing=6,
            ),
            on_click=lambda _: on_navigate(tab_id),
            style=ft.ButtonStyle(
                padding=ft.Padding.symmetric(horizontal=14, vertical=10),
                shape=ft.RoundedRectangleBorder(radius=10),
                bgcolor=ft.Colors.ORANGE_50 if is_active else ft.Colors.TRANSPARENT,
                overlay_color=ft.Colors.ORANGE_50 if is_active else ft.Colors.BLACK12,
            ),
        )

    def confirm_exit(_e: ft.ControlEvent) -> None:
        def close_dlg(_e: ft.ControlEvent) -> None:
            dlg.open = False
            page.update()

        def do_exit(_e: ft.ControlEvent) -> None:
            dlg.open = False
            page.update()

            def delayed_exit() -> None:
                import time

                time.sleep(0.1)
                os._exit(0)

            threading.Thread(target=delayed_exit, daemon=True).start()

        dlg = ft.AlertDialog(
            modal=True,
            title=ft.Text("Thoát VisionCleanse?"),
            content=ft.Text("Bạn có chắc chắn muốn đóng cửa sổ ứng dụng không?"),
            actions=[
                ft.TextButton("Hủy", on_click=close_dlg),
                ft.ElevatedButton(
                    "Thoát",
                    on_click=do_exit,
                    bgcolor=ft.Colors.ORANGE_700,
                    color=ft.Colors.WHITE,
                ),
            ],
            actions_alignment=ft.MainAxisAlignment.END,
        )
        page.overlay.append(dlg)
        dlg.open = True
        page.update()

    if is_clean is True:
        badge_bg, badge_fg, badge_icon = ft.Colors.GREEN_50, ft.Colors.GREEN_800, ft.Icons.CHECK_CIRCLE
    elif is_clean is False:
        badge_bg, badge_fg, badge_icon = ft.Colors.AMBER_50, ft.Colors.AMBER_900, ft.Icons.WARNING_AMBER
    else:
        badge_bg, badge_fg, badge_icon = ft.Colors.GREY_100, ft.Colors.BLUE_GREY_600, ft.Icons.INFO_OUTLINE

    status_pill = ft.Container(
        content=ft.Row(
            [
                ft.Icon(badge_icon, size=16, color=badge_fg),
                ft.Text(status_text, size=12, weight=ft.FontWeight.BOLD, color=badge_fg),
            ],
            spacing=5,
            tight=True,
        ),
        bgcolor=badge_bg,
        padding=ft.Padding.symmetric(horizontal=12, vertical=6),
        border_radius=999,
    )

    brand = ft.GestureDetector(
        on_tap=lambda _: on_navigate("thong_ke"),
        content=ft.Row(
            [
                ft.Container(
                    content=ft.Icon(ft.Icons.AUTO_FIX_HIGH, color=ft.Colors.WHITE, size=20),
                    bgcolor=ft.Colors.ORANGE_700,
                    width=36,
                    height=36,
                    border_radius=10,
                    alignment=ft.Alignment(0, 0),
                ),
                ft.Column(
                    [
                        ft.Text(
                            "VisionCleanse",
                            size=18,
                            weight=ft.FontWeight.BOLD,
                            color=ft.Colors.ORANGE_700,
                        ),
                        ft.Text(
                            "Làm sạch dataset CV",
                            size=11,
                            color=ft.Colors.GREY_600,
                        ),
                    ],
                    spacing=0,
                    tight=True,
                ),
            ],
            spacing=10,
            tight=True,
        ),
    )

    nav_row = ft.Row(
        [
            nav_btn("Thống kê", ft.Icons.ANALYTICS, "thong_ke"),
            nav_btn("Quét", ft.Icons.FOLDER_OPEN, "quet"),
            nav_btn("Nhóm trùng", ft.Icons.COMPARE, "nhom_trung"),
            nav_btn("Xung đột", ft.Icons.REPORT_PROBLEM, "xung_dot"),
            nav_btn("Sức khỏe", ft.Icons.HEALTH_AND_SAFETY, "suc_khoe"),
        ],
        spacing=4,
        tight=True,
    )

    actions_row = ft.Row(
        [
            status_pill,
            ft.IconButton(
                icon=ft.Icons.UPLOAD_FILE,
                tooltip="Mở báo cáo report.json cũ",
                icon_color=ft.Colors.BLUE_GREY_700,
                on_click=lambda _: on_open_report(),
            ),
            ft.IconButton(
                icon=ft.Icons.POWER_SETTINGS_NEW,
                tooltip="Thoát ứng dụng",
                icon_color=ft.Colors.RED_600,
                on_click=confirm_exit,
            ),
        ],
        spacing=4,
        tight=True,
    )

    return ft.Container(
        height=68,
        bgcolor=ft.Colors.WHITE,
        padding=ft.Padding.symmetric(horizontal=20, vertical=8),
        border=ft.Border.only(bottom=ft.BorderSide(1, ft.Colors.GREY_200)),
        shadow=ft.BoxShadow(blur_radius=8, color=ft.Colors.BLACK12, offset=ft.Offset(0, 1)),
        content=ft.Row(
            [
                brand,
                nav_row,
                actions_row,
            ],
            alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
            vertical_alignment=ft.CrossAxisAlignment.CENTER,
        ),
    )
