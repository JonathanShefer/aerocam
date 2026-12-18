# AeroCam design

Read before any UI work. Moved from `CLAUDE.md` §6a on 2026-12-18, unchanged.
**Current look: Graphite cyan** (see `docs/history.md` §7r), which replaced the look described below. Green is reserved for "on target".
<!-- TODO: add tokens (colors, type, radius) in the DESIGN.md format, see ~/Developer/claude-system/templates/DESIGN.md -->

## 6a. UI principles (user feedback, 2026-11-02)

The app must be **simple for regular riders**, not a dev tool.

- **Main screen = only what matters while riding.** Big video, plus ONE tidy side panel split
  into clear sections — never many small scattered panels.
  - Top section: the **silhouette pixel count**, big (later: A in m², delta vs target). This is the
    number CdA and "holding the tuck" are judged by, so it always stays visible.
  - Setup section: short, plain-language numbered steps with one button each:
    1. Clear the scene (bike off the trainer, step out of view) → **Capture background** (10 s countdown, key B).
    2. Get on the bike → the app **tunes itself** (status: waiting / tuning / ✓ tuned, Re-tune button).
    3. Optional: mark the area to ignore floor/trainer → **Draw area** (key R) / Clear.
- **⚙ Settings button (like Zwift)** opens a drawer with sections; technical stuff lives only there:
  - Camera: camera picker + rescan, mirror, guides.
  - Display: show mask, mask view (silhouette / background / AI person / debug + legend).
  - Detection (manual tuning, "room to play"): auto-tune on/off + Re-tune; the sliders. Moving a
    slider switches to manual; one button returns to auto.
  - Diagnostics: resolution, camera FPS, processed FPS, processing ms, exposure shift, camera name,
    screen awake.
  - Help: setup tips and keyboard keys.
- Top bar: brand, Full screen, ⚙ Settings. Keys still work (F, G, M, B, R, V, Esc).
- **Look (2026-11-02):** Apple-style frosted glass (backdrop blur + saturate) over a soft gradient,
  SF system font, sentence-case labels, tight tracking on big numbers. 5 themes as CSS tokens on
  `<html data-theme>` (superseded by Graphite cyan, see §7r; Indigo Dusk was the pick, Midnight Tech, Warm Tech Blue = the user's palette, Graphite, Arctic
  Frost, Indigo Dusk), picked in ⚙ Settings → Theme. Accent is blue in every theme: **green is
  reserved for "on target"** (zones and tone-good use their own tokens). Preview canvas (no camera):
  https://claude.ai/artifact/Xenbb7QWi721kdLroqEq6w — the user picked Indigo Dusk.
- **Segmentation should optimize itself from the image** — the user should not need the sliders.
- Later phases (4–5) must analyze **how long and how well the tuck is held** vs the tested target
  (time in green, streaks, drift) — the user cares about this a lot.
