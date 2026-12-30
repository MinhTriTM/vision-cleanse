"""Entry point for VisionCleanse Flet GUI (design inspired by VIVU_APP).

Run:
    python gui/main.py
"""

from __future__ import annotations

import sys
from pathlib import Path

# Ensure both repo root (for `gui.*`) and `src/` (for `vision_cleanse.*`) are importable
# even when the user hasn't run `pip install -e .`.
REPO_ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = REPO_ROOT / "src"
for _p in (str(REPO_ROOT), str(SRC_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import flet as ft  # noqa: E402

from gui.views.workspace_view import WorkspaceView  # noqa: E402


def main(page: ft.Page) -> None:
    """Configure window/theme matching VIVU_APP and mount the workspace."""
    page.title = "VisionCleanse — Làm sạch dataset Computer Vision"
    page.window.width = 1440
    page.window.height = 900
    page.window.min_width = 1024
    page.window.min_height = 640
    page.padding = 0
    page.bgcolor = ft.Colors.GREY_100
    page.theme_mode = ft.ThemeMode.LIGHT
    page.theme = ft.Theme(
        color_scheme_seed=ft.Colors.ORANGE_700,
        page_transitions=ft.PageTransitionsTheme(
            android=ft.PageTransitionTheme.NONE,
            ios=ft.PageTransitionTheme.NONE,
            macos=ft.PageTransitionTheme.NONE,
            linux=ft.PageTransitionTheme.NONE,
            windows=ft.PageTransitionTheme.NONE,
        ),
    )

    workspace = WorkspaceView(page)
    page.add(workspace.build())
    page.update()


if __name__ == "__main__":
    ft.run(main)
