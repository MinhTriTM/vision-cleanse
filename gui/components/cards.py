"""Reusable card builders inspired by VIVU_APP (rounded white cards + soft shadow)."""

from __future__ import annotations

import io
from pathlib import Path
from typing import Callable

import flet as ft
from PIL import Image

MAX_THUMB = 260


def load_thumb_bytes(path: str, max_size: int = MAX_THUMB) -> bytes | None:
    """Create a downscaled JPEG thumbnail as bytes for safe Flet rendering."""
    try:
        p = Path(path)
        if not p.is_file():
            return None
        with Image.open(p) as im:
            im = im.convert("RGB")
            im.thumbnail((max_size, max_size))
            buf = io.BytesIO()
            im.save(buf, format="JPEG", quality=75)
            return buf.getvalue()
    except Exception:  # noqa: BLE001
        return None


def create_stat_card(
    title: str,
    value: str | int,
    icon: ft.Icons,
    color: str,
    width: int = 210,
) -> ft.Container:
    """KPI card matching VIVU_APP/views/admin_view.py::create_card."""
    return ft.Container(
        content=ft.Column(
            [
                ft.Icon(icon, size=36, color=color),
                ft.Text(str(value), size=32, weight=ft.FontWeight.BOLD, color=ft.Colors.BLUE_GREY_900),
                ft.Text(title, size=14, color=ft.Colors.GREY_600, text_align=ft.TextAlign.CENTER),
            ],
            horizontal_alignment=ft.CrossAxisAlignment.CENTER,
            spacing=4,
        ),
        bgcolor=ft.Colors.WHITE,
        padding=22,
        border_radius=20,
        width=width,
        shadow=ft.BoxShadow(blur_radius=15, color=ft.Colors.BLACK12),
    )


def create_section_card(content: ft.Control, padding: int = 20) -> ft.Container:
    """White rounded container matching VIVU_APP cards."""
    return ft.Container(
        content=content,
        bgcolor=ft.Colors.WHITE,
        padding=padding,
        border_radius=15,
        shadow=ft.BoxShadow(blur_radius=12, color=ft.Colors.BLACK12),
    )


def _image_tile(
    path: str,
    role: str,
    reason: str = "",
) -> ft.Container:
    """Single image card inside a duplicate group (kept = green, removed = amber)."""
    is_kept = role == "kept"
    border_color = ft.Colors.GREEN_600 if is_kept else ft.Colors.AMBER_700
    badge_bg = ft.Colors.GREEN_50 if is_kept else ft.Colors.AMBER_50
    badge_fg = ft.Colors.GREEN_800 if is_kept else ft.Colors.AMBER_900
    badge_label = "GIỮ LẠI" if is_kept else "QUARANTINE"

    thumb = load_thumb_bytes(path)
    if thumb is not None:
        media: ft.Control = ft.Image(
            src=thumb,
            width=230,
            height=170,
            fit=ft.BoxFit.COVER,
            border_radius=10,
        )
    else:
        media = ft.Container(
            width=230,
            height=170,
            border_radius=10,
            bgcolor=ft.Colors.GREY_100,
            alignment=ft.Alignment(0, 0),
            content=ft.Column(
                [
                    ft.Icon(ft.Icons.BROKEN_IMAGE_OUTLINED, size=32, color=ft.Colors.GREY_500),
                    ft.Text("Không tìm thấy / lỗi đọc ảnh", size=11, color=ft.Colors.GREY_600),
                ],
                horizontal_alignment=ft.CrossAxisAlignment.CENTER,
                alignment=ft.MainAxisAlignment.CENTER,
                spacing=4,
            ),
        )

    p = Path(path)
    caption_controls: list[ft.Control] = [
        ft.Container(
            content=ft.Text(badge_label, size=10, weight=ft.FontWeight.BOLD, color=badge_fg),
            bgcolor=badge_bg,
            padding=ft.Padding.symmetric(horizontal=8, vertical=2),
            border_radius=999,
        ),
        ft.Text(
            p.name,
            size=13,
            weight=ft.FontWeight.BOLD,
            color=ft.Colors.BLUE_GREY_900,
            max_lines=1,
            overflow=ft.TextOverflow.ELLIPSIS,
        ),
    ]
    if reason:
        caption_controls.append(
            ft.Text(
                f"Lý do: {reason}",
                size=11,
                color=ft.Colors.AMBER_900,
                max_lines=2,
                overflow=ft.TextOverflow.ELLIPSIS,
            )
        )
    caption_controls.append(
        ft.Text(
            str(path),
            size=10,
            color=ft.Colors.GREY_600,
            max_lines=2,
            overflow=ft.TextOverflow.ELLIPSIS,
            selectable=True,
        )
    )

    return ft.Container(
        width=250,
        padding=10,
        border_radius=12,
        bgcolor=ft.Colors.WHITE,
        border=ft.Border.all(2, border_color),
        content=ft.Column(
            [media, *caption_controls],
            spacing=6,
            tight=True,
        ),
    )


def create_duplicate_group_card(
    group: dict,
    removal_reasons: dict[str, str],
) -> ft.Container:
    """Side-by-side comparison card for one duplicate group."""
    gid = group.get("group_id", "?")
    method = group.get("method", "unknown")
    conflict = bool(group.get("conflict"))
    kept = [str(p) for p in group.get("kept", [])]
    removed = [str(p) for p in group.get("removed", [])]

    method_bg = ft.Colors.GREEN_50 if method == "exact" else ft.Colors.AMBER_50
    method_fg = ft.Colors.GREEN_800 if method == "exact" else ft.Colors.AMBER_900

    badges: list[ft.Control] = [
        ft.Container(
            content=ft.Text(method.upper(), size=11, weight=ft.FontWeight.BOLD, color=method_fg),
            bgcolor=method_bg,
            padding=ft.Padding.symmetric(horizontal=10, vertical=3),
            border_radius=999,
        ),
    ]
    if conflict:
        badges.append(
            ft.Container(
                content=ft.Text(
                    "XUNG ĐỘT NHÃN — GIỮ NGUYÊN",
                    size=11,
                    weight=ft.FontWeight.BOLD,
                    color=ft.Colors.RED_800,
                ),
                bgcolor=ft.Colors.RED_50,
                padding=ft.Padding.symmetric(horizontal=10, vertical=3),
                border_radius=999,
            )
        )

    kept_tiles = [_image_tile(p, "kept") for p in kept[:12]]
    removed_tiles = [
        _image_tile(p, "removed", reason=removal_reasons.get(p, ""))
        for p in removed[:12]
    ]

    if not kept_tiles and not removed_tiles:
        body: ft.Control = ft.Text("Không có ảnh trong nhóm này.", color=ft.Colors.GREY_600)
    else:
        columns: list[ft.Control] = []
        if kept_tiles:
            columns.append(
                ft.Column(
                    [
                        ft.Text(
                            f"Giữ lại ({len(kept)})",
                            size=13,
                            weight=ft.FontWeight.BOLD,
                            color=ft.Colors.GREEN_800,
                        ),
                        ft.Row(kept_tiles, wrap=True, spacing=12, run_spacing=12),
                    ],
                    spacing=8,
                    expand=True,
                )
            )
        if removed_tiles:
            columns.append(
                ft.Column(
                    [
                        ft.Text(
                            f"Chuyển quarantine ({len(removed)})",
                            size=13,
                            weight=ft.FontWeight.BOLD,
                            color=ft.Colors.AMBER_900,
                        ),
                        ft.Row(removed_tiles, wrap=True, spacing=12, run_spacing=12),
                    ],
                    spacing=8,
                    expand=True,
                )
            )
        body = ft.Row(
            columns,
            vertical_alignment=ft.CrossAxisAlignment.START,
            spacing=18,
            wrap=True,
        )

    return ft.Container(
        bgcolor=ft.Colors.WHITE,
        padding=20,
        border_radius=15,
        border=ft.Border.all(1, ft.Colors.RED_200 if conflict else ft.Colors.GREY_200),
        shadow=ft.BoxShadow(blur_radius=10, color=ft.Colors.BLACK12),
        content=ft.Column(
            [
                ft.Row(
                    [
                        ft.Row(
                            [
                                ft.Icon(
                                    ft.Icons.WARNING_ROUNDED if conflict else ft.Icons.COMPARE_ARROWS,
                                    color=ft.Colors.RED_700 if conflict else ft.Colors.ORANGE_700,
                                ),
                                ft.Text(
                                    f"Nhóm #{gid}",
                                    size=17,
                                    weight=ft.FontWeight.BOLD,
                                    color=ft.Colors.BLUE_GREY_900,
                                ),
                                *badges,
                            ],
                            spacing=8,
                            wrap=True,
                        ),
                        ft.Text(
                            f"{len(kept)} giữ · {len(removed)} loại",
                            size=13,
                            color=ft.Colors.GREY_600,
                        ),
                    ],
                    alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                ),
                ft.Divider(height=10, color=ft.Colors.GREY_200),
                body,
            ],
            spacing=10,
        ),
    )


def create_pagination_control(
    current_page: int,
    total_pages: int,
    on_prev: Callable[[ft.ControlEvent], None],
    on_next: Callable[[ft.ControlEvent], None],
) -> ft.Container:
    """Pagination footer matching VIVU_APP/views/admin_view.py."""
    return ft.Container(
        content=ft.Row(
            [
                ft.ElevatedButton(
                    "Trang trước",
                    icon=ft.Icons.ARROW_BACK_IOS_NEW,
                    on_click=on_prev,
                    disabled=current_page <= 1,
                    style=ft.ButtonStyle(shape=ft.RoundedRectangleBorder(radius=10)),
                ),
                ft.Container(
                    content=ft.Text(
                        f"Trang {current_page} / {max(1, total_pages)}",
                        weight=ft.FontWeight.BOLD,
                        size=15,
                    ),
                    padding=ft.Padding.symmetric(horizontal=20),
                ),
                ft.ElevatedButton(
                    "Trang sau",
                    icon=ft.Icons.ARROW_FORWARD_IOS,
                    on_click=on_next,
                    disabled=current_page >= total_pages,
                    style=ft.ButtonStyle(shape=ft.RoundedRectangleBorder(radius=10)),
                ),
            ],
            alignment=ft.MainAxisAlignment.CENTER,
            spacing=10,
        ),
        padding=ft.Padding.only(top=12, bottom=8),
    )
