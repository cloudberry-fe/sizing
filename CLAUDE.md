# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- Test: `node --test tests/` (Node ≥18, no dependencies)
- Run locally: `python3 -m http.server 8000` → http://localhost:8000
- Deploy: GitHub Pages serves main branch root directly — no build step.

## Architecture

Static sizing calculator for the Cloudberry-based product family (classic MPP + compute-storage
separation). Brand-neutral UI ("Cloudberry Family") — source citations may still name vendor docs.
Zero-build vanilla JS (ES modules):

- `js/config.js` — ALL sizing rule data: `PHYSICAL_PRESETS` (基础款/大容量款 SATA SSD, NVMe现代款/高性能款,
  full BOM per node), `VM_PROFILES` (Lite/Medium/Large), `CLOUD_SCHEMES` (per provider:
  managed-disk per cloud best practice + local-NVMe per production practice), the
  8vCPU+32G-per-TB compute rule. Tuning numbers = edit this file only.
- `js/calc.js` — pure functions, no DOM. One quota rule everywhere: 8 OS-visible logical
  cores + 32G per segment (× concurrency factor); `segLayoutFor` gives per-host layout,
  `nodeUsableTB(nominal, mirrored)` = nominal × 0.9 × 0.8 ÷ (copies + 1/3). Four paths:
  `calcPhysical`, `calcVM`, `calcCloud` (nodes = max(storage, compute), evenUp only when
  mirrored; `mirrorless` opt-in for VM + managed-disk cloud schemes), `calcEnterprise`
  (1TB/segment, cache = 50% × factor (100% with `highPerf`, +8G Plasma); UnionStore opt-in; also returns `servers[]` — pods
  bin-packed into compute/platform/OSS physical pools plus 3 fixed control-plane nodes per `CLOUD_PHYSICAL`). All return the same `Result` shape (`roles[]` with
  optional `bom[]`, `binding`, `capacityTB`); `summarize(roles)` totals resources.
- `js/i18n.js` — zh/en flat string table, `t(key, lang)`.
- `js/app.js` — DOM wiring only; no sizing math. Selection state lives in the `state`
  object, not in rebuilt DOM (language toggle must never reset user choices).
- Formula provenance: internal design docs in `/home/ryan/docs/sizing/design-docs/`
  (legacy sizing tool v2.1, HashData Deployment Spec 2025, fin-industry customer deck 2023,
  MPP 7.7 Cloud Technical Recommendations, HashData Enterprise v4.8 / SynxDB Cloud v0.9 spec §2.6 +
  Cloud docs "System Deployment Architecture" + Cloud "Hardware and Software Configuration" (2026-12,
  Feishu export at /home/ryan/docs/sizing/) for compute-storage separation — FDB metadata).

Tests regression-pin known values from the source documents (sas_std 160TB → 8 nodes after the SATA SSD refresh,
Azure 50TB → 86 nodes, etc.) — keep them passing when touching formulas.
