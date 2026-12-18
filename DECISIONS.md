# Decisions: AeroCam

Fixed decisions. Binding: change only with the user. Newest at the bottom.
Format: date, status (Proposed / Accepted / Superseded), decision, why.
Vault summary of these: `~/Developer/Sec_Brain_Shef/wiki/projects/aerotuck/aerotuck-decisions.md`.

## 1. Fixed technical decisions (2026-11-01, Accepted)
Moved from `CLAUDE.md` §3 on 2026-12-18, unchanged.

| Area | Decision |
| --- | --- |
| App type | Browser app on localhost. No backend. **No video or images ever leave the computer.** |
| Stack | Vite + React 18 + TypeScript (strict). Node 20 is installed via conda. |
| Camera | `getUserMedia`, ideal 1280×720 @ 30 fps. Laptop camera by default; any camera selectable. |
| Segmentation | Background subtraction vs. a captured "clean plate" of the empty scene **plus** MediaPipe person mask (`@mediapipe/tasks-vision` ImageSegmenter). Final mask = union. Person-only models miss the bike; background subtraction catches it. |
| Pose | MediaPipe Pose Landmarker (phase 6) for head height, elbow width, asymmetry. |
| Calibration | Printed **ArUco marker** (DICT_4X4_50, id 0, default side 10 cm) taped to the front of the bike, facing the camera → automatic meters-per-pixel in the rider's plane every session. Fallback: click both ends of a ruler held in the rider's plane + type its length. |
| Storage | IndexedDB (sessions, positions, calibration). localStorage only for small UI prefs. Export CSV + JSON. |
| Sensors | Web Bluetooth (Chrome only): FTMS (0x1826) for the trainer, Cycling Power (0x1818) for Assioma, Heart Rate (0x180D). Phase 8, optional — the app must work fully without sensors. |
| Performance | ≥ 15 fps processing on a MacBook Air. Process at reduced resolution (e.g. 640×360) if needed. Move heavy work to a Web Worker if the UI drops below 15 fps. |
| UI language | English. |

## 2. The user's product decisions (Accepted unless marked)
From the vault page `aerotuck-decisions.md`. Details in `docs/history.md`.
- 2026-11-02: Re-calibrate every session; the scale is not saved.
- 2026-11-02: Simple for regular riders: one tidy panel, settings in a Zwift-style drawer (DESIGN.md).
- 2026-11-02: Indigo Dusk theme. **Superseded** on 2026-11-05 by Graphite cyan (§7r).
- 2026-11-02: Hands-free start: 10 fingers start recording the target.
- 2026-11-02: Main screen = deviation from the compact position and its direction, not km/h or watts (§7f).
- 2026-11-02: Split a ride by hand position (aero / base bar / climbing), so climbing does not count against the position (§7i).
- 2026-11-02: OK to do any work that needs no camera or bike, and mark it in the roadmap.
- 2026-11-03: Put the site online; the user decides who gets the link.
- 2026-11-03: Camera-first UI, "stunning, Apple-like, smooth" (§7l).
- 2026-11-03: Camera distance is computed each time, no tape measure.
- 2026-11-03: **No CdA for now.** Percent of target, new target each session.
- 2026-11-03: While riding the camera triggers no commands. Stop only with Stop.
- 2026-11-04: The "lift your head" slider on the intro page was tried and removed.
- 2026-11-05: Graphite cyan look, movable guide card (§7r).
- 2026-11-05: Most important in the project: accurate separation of rider, bike and background. Not traded for load or sharpness.
- 2026-11-05: There will not always be a marker. The base bar line must work with and without one.
- 2026-11-06: Direction: holding the existing position. Less CdA and image analysis; maybe side analysis later.
