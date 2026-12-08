---
name: "HydroSense Lab"
description: "A technical, laboratory-inspired design system for a wireless ESP32 drinking water quality monitoring system."
---

## Overview

HydroSense Lab is an environmental telemetry interface designed for a college engineering project monitoring drinking water quality across two remote ESP32 sensor nodes and one central ESP32 receiver. Inspired by water research laboratories, analytical benchtop instruments, and industrial SCADA documentation, the interface prioritizes data legibility, calm visual hierarchy, and engineering credibility over decorative polish.

The design language blends **Technical Minimalism** with **Swiss Editorial Grid** discipline:
- **Visual Character:** Neutral laboratory grey surfaces paired with charcoal, slate-grey, and restrained semantic status accents, plus a user-controlled Light / Dark grey theme switch.
- **Navigation Style:** A single, fixed top instrument bar (`56px` height) with a left-aligned system identifier, centered flat text-link tabs (`Overview`, `Monitoring Nodes`, `Analytics`, `Alerts & Events`, `System Architecture`, `About`) marked by a `2px` bottom rule on the active route, and a right-aligned theme switch and preview badge. No collapsible sidebars or floating pill navs.
- **Do's and Don'ts:**
  - **Do** use thin `1px` hairline borders, generous whitespace, tabular monospace numerals for all live readings (TDS in `ppm`, Turbidity in `NTU`, Temperature in `°C`), and clear threshold bands.
  - **Don't** use purple/cyan gradients, glassmorphism, backdrop blurs, neon glows, heavy drop shadows, excessive rounded corners (`>8px` on containers), abstract decorative blobs, or repetitive identical card grids.

## Colors

The palette is anchored on a **white-greyish laboratory gradient** (`#FFFFFF` to `#E9ECF0` in Crisp White mode, `#F2F4F7` to `#D3D8E0` in Soft Grey mode) so the interface always feels bright, airy, and clean without dark or black backgrounds. **Slate Grey** (`#2C323B` / `#525B66`) serves as the primary action and primary node anchor, **Cool Grey** (`#5A626D`) handles secondary instrumentation and metadata, and **Medium Steel** (`#434B56`) differentiates comparative node series.

- **Primary (Slate Grey):** Primary actions, active navigation indicators, and primary node series.
- **Secondary (Cool Grey):** Secondary controls, axis labels, and supporting metadata.
- **Tertiary (Medium Steel):** Secondary node comparison series and hardware/RF link indicators.
- **Semantic Status:** Restrained **Success** (`#274E3D`), **Warning** (`#8A5100` amber for approaching WHO/EPA thresholds), and **Error** (`#B02D2C` brick red for threshold breach or ESP32 node timeout). Color is always paired with a text label or icon.

```yaml
colors:
  light:
    primary: "#2C323B"
    on-primary: "#FFFFFF"
    primary-container: "#434B56"
    on-primary-container: "#F2F4F7"
    secondary: "#5A626D"
    on-secondary: "#FFFFFF"
    secondary-container: "#E8EBF0"
    on-secondary-container: "#374151"
    tertiary: "#434B56"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#5A6370"
    on-tertiary-container: "#F2F4F7"
    success: "#274E3D"
    on-success: "#FFFFFF"
    success-container: "#DFF3E8"
    on-success-container: "#163327"
    warning: "#8A5100"
    on-warning: "#FFFFFF"
    warning-container: "#FFDCBD"
    on-warning-container: "#2C1600"
    error: "#B02D2C"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#8E1217"
    background: "#F7F8FA"
    on-background: "#2C323B"
    surface: "#F7F8FA"
    surface-dim: "#E9ECF0"
    surface-bright: "#FFFFFF"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F2F4F7"
    surface-container: "#EBEEF2"
    surface-container-high: "#E3E6EC"
    surface-container-highest: "#DCE0E7"
    on-surface: "#2C323B"
    surface-variant: "#E6E9EF"
    on-surface-variant: "#525862"
    outline: "#7A808A"
    outline-variant: "#D0D5DD"
    inverse-surface: "#3B424C"
    inverse-on-surface: "#F7F8FA"
    inverse-primary: "#C8CDD4"
    shadow: "#2C323B"
    scrim: "#2C323B"
  dark:
    primary: "#2C323B"
    on-primary: "#FFFFFF"
    primary-container: "#434B56"
    on-primary-container: "#F2F4F7"
    secondary: "#525A65"
    on-secondary: "#FFFFFF"
    secondary-container: "#DCE0E7"
    on-secondary-container: "#2C323B"
    tertiary: "#3E4652"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#525B68"
    on-tertiary-container: "#F2F4F7"
    success: "#274E3D"
    on-success: "#FFFFFF"
    success-container: "#D8EDE2"
    on-success-container: "#163327"
    warning: "#8A5100"
    on-warning: "#FFFFFF"
    warning-container: "#FDE3C8"
    on-warning-container: "#2C1600"
    error: "#B02D2C"
    on-error: "#FFFFFF"
    error-container: "#FADBD8"
    on-error-container: "#7E1518"
    background: "#E4E7EC"
    on-background: "#252A32"
    surface: "#E4E7EC"
    surface-dim: "#D3D8E0"
    surface-bright: "#F2F4F7"
    surface-container-lowest: "#F7F8FA"
    surface-container-low: "#EDF0F4"
    surface-container: "#E3E6EC"
    surface-container-high: "#DCE0E7"
    surface-container-highest: "#D2D7DF"
    on-surface: "#252A32"
    surface-variant: "#DCE0E7"
    on-surface-variant: "#464C56"
    outline: "#6E7580"
    outline-variant: "#BFC6D0"
    inverse-surface: "#3B424C"
    inverse-on-surface: "#F7F8FA"
    inverse-primary: "#C8CDD4"
    shadow: "#252A32"
    scrim: "#252A32"
```

## Typography

A three-role technical type system balances editorial authority with strict numerical alignment:
- **Headline (`Mona Sans`):** A clean, authoritative grotesque for page headers, node titles, and section headings.
- **Body (`Commissioner`):** A high-legibility humanist sans-serif for descriptions, calibration notes, and interface controls.
- **Monospace (`Red Hat Mono`):** Used exclusively for live sensor readouts (`142 ppm`, `0.84 NTU`, `21.4 °C`), timestamps, ESP32 MAC/node IDs, and RF signal strength (`-64 dBm`) with `tabular-nums` enabled so updating values never jitter.

```yaml
typography:
  display-lg:
    fontFamily: "Mona Sans"
    fontSize: 40px
    fontWeight: 600
    lineHeight: 46px
    letterSpacing: -0.75px
  display-lg-mobile:
    fontFamily: "Mona Sans"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 34px
    letterSpacing: -0.5px
  headline-lg:
    fontFamily: "Mona Sans"
    fontSize: 24px
    fontWeight: 600
    lineHeight: 30px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Mona Sans"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.15px
  title-md:
    fontFamily: "Commissioner"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-md:
    fontFamily: "Commissioner"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 21px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Commissioner"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0.1px
  label-lg:
    fontFamily: "Commissioner"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0.2px
  label-sm:
    fontFamily: "Commissioner"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.6px
  mono-lg:
    fontFamily: "Red Hat Mono"
    fontSize: 34px
    fontWeight: 500
    lineHeight: 40px
    letterSpacing: -0.5px
    fontFeature: "tnum"
  mono-lg-mobile:
    fontFamily: "Red Hat Mono"
    fontSize: 26px
    fontWeight: 500
    lineHeight: 32px
    letterSpacing: -0.25px
    fontFeature: "tnum"
  mono-md:
    fontFamily: "Red Hat Mono"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
    fontFeature: "tnum"
  mono-sm:
    fontFamily: "Red Hat Mono"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0px
    fontFeature: "tnum"
```

## Layout & Spacing

The layout uses a **12-column Fixed-Max-Width Grid** (`max-width: 1280px`) on desktop viewports (`>= 1024px`) with `24px` outer page margins and `16px` column gutters, collapsing to a **6-column grid** at tablet (`640px–1023px`) and a **single-column fluid stack** with `16px` margins on mobile (`< 640px`).

Whitespace is treated as a structural instrument: telemetry panels sit within asymmetrical, purposeful zones (e.g., an 8-column live chart or dual-node comparison matrix beside a 4-column threshold & receiver diagnostics rail) rather than uniform card grids. A strict `4px` / `8px` base rhythm governs all spacing, keeping internal component padding (`8px`–`16px`) clearly distinct from macro section gaps (`32px`–`48px`).

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 48px
  page-margin: 24px
```

## Elevation & Depth

Depth is conveyed through **low-contrast hairline borders** and **subtle tonal surface stepping**, not heavy shadows or blur effects:
- **Base Canvas:** `surface` (`#FCF9F1`) acts as the continuous laboratory sheet.
- **Primary Instruments & Data Panels:** `surface-container-lowest` (`#FFFFFF`) or `surface-container-low` (`#F6F3EC`) bounded by a crisp `1px solid` `outline-variant` (`#C1C8C2`) border.
- **Nested Wells & Table Headers:** `surface-container` (`#F0EEE6`) with zero shadow.
- **Floating Overlays (Dropdowns, Tooltips):** Use a `1px solid` `outline` border and a subtle, restrained shadow (`0 2px 6px rgba(28, 28, 23, 0.06)`).

## Shapes

Corners are crisp and architectural, evoking physical measurement hardware and printed lab reports. Large pill radii are avoided on containers and buttons; `full` (`9999px`) is reserved strictly for `8px` live-status indicator dots.

```yaml
rounded:
  none: 0px
  sm: 2px
  DEFAULT: 4px
  md: 6px
  lg: 8px
  full: 9999px
```

## Motion & Micro-interaction

Motion is crisp, mechanical, and restrained—never bouncy or decorative.
- **What moves:** Interactive button/tab state transitions, drawer/modal entry, and smooth SVG chart path updates when new ESP32 packets arrive.
- **What stays still:** Static telemetry cards, backgrounds, and status badges never pulse, float, or loop infinitely.
- **Restraint:** All transitions honor `prefers-reduced-motion: reduce` and animate only `opacity` and `transform` (or `border-color`/`background-color` on hover).

```yaml
motion:
  state-change:
    duration: 100ms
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

Copy reads like a clear, well-maintained engineering logbook:
- **Tone:** Objective, concise, and practical. Avoid marketing fluff ("Smart!", "Seamless!", "Powered by AI").
- **Capitalisation:** Sentence case for all headings, navigation items, table headers, and button labels (`Export CSV log`, `Calibrate TDS probe`); uppercase only for `11px` micro-eyebrows (`NODE 01 · INTAKE`) and SI units (`NTU`, `PPM`).
- **Terminology:** Use consistent hardware names: `Node A` and `Node B` for the two ESP32 sensing stations, `Central Receiver` for the aggregating ESP32, and `TDS`, `Turbidity`, and `Water Temp` for the three measured parameters.
- **States & Units:** Always include units alongside numbers (`148 ppm`, `0.62 NTU`, `19.8 °C`). When a node misses two consecutive transmission intervals, display `Signal lost · Last packet 42s ago` with a `Check node power or LoRa/Wi-Fi link` prompt rather than showing stale numbers as live.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
