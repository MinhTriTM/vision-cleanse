---
name: "VisionCleanse Desktop — Design System"
description: "Modern, clean light-mode design system in Vietnamese for VisionCleanse Desktop, a computer-vision dataset cleaning application anchored by deep teal (#0F766E) and emerald (#14B8A6) on #F6F8F8 surfaces."
---

## Overview

**VisionCleanse Desktop** is a precision desktop application for computer-vision engineers, data curators, and AI annotation leads to inspect, deduplicate, and clean large-scale image datasets before model training.

- **Brand Personality:** Calm, analytical, trustworthy, and razor-sharp. Every surface stays uncluttered so engineers can spot corrupt images, bounding-box drift, and class imbalances at a glance.
- **Design Style:** Modern Clean Operational UI — crisp `#FFFFFF` cards with `16px` (`rounded-lg`) corners and soft ambient shadows floating over a cool light-gray `#F6F8F8` canvas, anchored by deep teal (`#0F766E`) and vibrant emerald-teal (`#14B8A6`) interactive accents and dark slate typography.
- **Language:** All interface labels, navigation items, status badges, and microcopy are written in natural, concise Vietnamese.

## Colors

The palette pairs high-legibility dark slate ink with a dual-teal brand axis (`#0F766E` for primary actions and WCAG AA text contrast; `#14B8A6` for active indicators, chart highlights, and progress fills). Functional status colors remain strictly reserved for dataset quality states (`Tốt`, `Cảnh báo`, `Lỗi`, `Đang quét`).

```yaml
colors:
  primary: "#0F766E"
  on-primary: "#FFFFFF"
  primary-hover: "#0D655E"
  primary-accent: "#14B8A6"
  on-primary-accent: "#042F2E"
  primary-container: "#CCFBF1"
  on-primary-container: "#115E59"
  secondary: "#E6F4F1"
  on-secondary: "#0F766E"
  secondary-hover: "#D1ECE7"
  background: "#F6F8F8"
  on-background: "#0F172A"
  surface: "#FFFFFF"
  on-surface: "#0F172A"
  on-surface-muted: "#475569"
  on-surface-subtle: "#64748B"
  surface-container: "#F1F5F5"
  on-surface-container: "#1E293B"
  surface-hover: "#F8FAFA"
  outline: "#CBD5E1"
  outline-variant: "#E2E8F0"
  success: "#047857"
  on-success: "#FFFFFF"
  success-container: "#ECFDF5"
  on-success-container: "#065F46"
  warning: "#B45309"
  on-warning: "#FFFFFF"
  warning-container: "#FEF3C7"
  on-warning-container: "#92400E"
  warning-accent: "#F59E0B"
  error: "#DC2626"
  on-error: "#FFFFFF"
  error-hover: "#B91C1C"
  error-container: "#FEE2E2"
  on-error-container: "#991B1B"
  info: "#0369A1"
  on-info: "#FFFFFF"
  info-container: "#E0F2FE"
  on-info-container: "#075985"
  chart-teal: "#0F766E"
  chart-emerald: "#14B8A6"
  chart-sky: "#0284C7"
  chart-amber: "#F59E0B"
  chart-rose: "#E11D48"
  chart-slate: "#64748B"
```

## Typography

A three-role Google Fonts system with full Vietnamese diacritic support: **Red Hat Text** for clean geometric headings, **Radio Canada Big** for crisp, open-aperture UI and body copy, and **Fira Code** for hex codes, image IDs, confidence scores, and tabular metrics (`tabular-nums`).

```yaml
typography:
  display-lg:
    fontFamily: "Red Hat Text"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 44px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Red Hat Text"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Red Hat Text"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.3px
  headline-md:
    fontFamily: "Red Hat Text"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 30px
    letterSpacing: -0.2px
  title-lg:
    fontFamily: "Red Hat Text"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 26px
    letterSpacing: -0.1px
  title-md:
    fontFamily: "Radio Canada Big"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Radio Canada Big"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body-md:
    fontFamily: "Radio Canada Big"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Radio Canada Big"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0.1px
  label-lg:
    fontFamily: "Radio Canada Big"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Radio Canada Big"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.2px
  label-sm:
    fontFamily: "Radio Canada Big"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.3px
  mono-md:
    fontFamily: "Fira Code"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "Fira Code"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
```

## Layout & Spacing

Desktop-first application shell with a persistent `260px` left sidebar and a fluid main workspace (`max-w-[1440px]`, `24px` outer padding, `20px`–`24px` grid gaps). A strict `4px` / `8px` spacing scale keeps cards, form controls, and data tables aligned.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 40px
  page-margin: 24px
```

## Elevation & Depth

Surfaces rely on clean separation between the `#F6F8F8` canvas and `#FFFFFF` cards, reinforced by subtle `1px` `outline-variant` (`#E2E8F0`) hairline borders and soft ambient shadows (`0 4px 20px -2px rgba(15, 23, 42, 0.05)`). Modals and floating toasts step up to medium diffused shadows (`0 12px 32px -4px rgba(15, 23, 42, 0.10)`) without heavy drop shadows or glassmorphism blur.

## Shapes

Cards, modals, and sidebar containers use `16px` (`rounded-lg`) corners. Nested elements step down cleanly: inputs, selects, buttons, and toast notifications use `10px` (`rounded`) or `12px` (`rounded-md`); checkboxes and micro-swatches use `6px` (`rounded-sm`); status badges, toggles, and progress bars use full pill (`9999px`) radii.

```yaml
rounded:
  sm: 6px
  DEFAULT: 10px
  md: 12px
  lg: 16px
  xl: 20px
  full: 9999px
```

## Motion & Micro-interaction

Transitions are crisp and purposeful (`120ms`–`200ms`), animating only `color`, `opacity`, and `transform` (`prefers-reduced-motion` respected). Progress bars and active scan indicators (`Đang quét`) use smooth linear/ease-out transitions without decorative bouncing.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Direct, technical, and reassuring — e.g. *"Đã quét 12.480 ảnh · Phát hiện 142 ảnh mờ"* rather than marketing fluff.
- **Capitalisation:** Sentence case in Vietnamese across headings, buttons, and table headers.
- **Action Labels:** Clear verb + object in Vietnamese (`Quét dữ liệu`, `Xuất bộ dữ liệu`, `Cách ly ảnh lỗi`, `Áp dụng bộ lọc`).
- **Numbers & Units:** Use `tabular-nums` for all counts, percentages, and file sizes (`12.480 ảnh`, `98,4%`, `4,2 GB`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
