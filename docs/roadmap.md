# AeroCam roadmap

Moved from `CLAUDE.md` on 2026-12-18, unchanged. Current state: the Status section in `CLAUDE.md`.

## 5. Roadmap — one phase at a time

Work **one phase per request**. Before coding a phase, show a short plan. After it, run the build
and tests, tell the user exactly what to check on the bike, and stop. Commit after each phase that
the user confirms works.

### Phase 1 — Scaffold and camera screen
- Vite + React + TS project, `npm run dev` opens Chrome.
- Camera picker (all video inputs; remember the choice), 1280×720, mirror toggle.
- Large live preview at the true aspect ratio, FPS counter (frames the camera actually delivers),
  resolution shown.
- Framing guide overlay drawn in video pixel coordinates: bike centerline, safe-frame corners,
  shoulder band. Toggle on/off.
- Setup tips panel: camera on the bike's centerline 1.5–2.5 m away, about shoulder height, whole
  rider + bike in frame, plain background, no bright window behind, don't move the camera mid-session.
- Clear messages for: permission denied (incl. macOS System Settings → Privacy & Security → Camera),
  camera busy (FaceTime/Zoom), no camera, camera disconnected — each with a Try again button.
- Screen wake lock while live. Keys: F full screen, G guides, M mirror.
- Dark UI in the AeroX spirit: dark rounded panels, big tabular numbers, green accent.

**Check:** the rider sees himself on the bike, FPS steady near 30.

### Phase 2 — Segmentation and pixel count
1. "Capture background": the rider steps out; average ~30 frames of the empty scene as a clean plate.
2. Background-difference mask: per-pixel color distance in a perceptual space, adaptive threshold,
   morphological open/close, keep the largest connected component.
3. MediaPipe person mask; final mask = union of both. Debug toggle to view each mask separately.
4. Region of interest: drag a rectangle to exclude floor, trainer legs, fan, etc.
5. Overlay the mask on the video (semi-transparent) and show the silhouette pixel count.
6. Unit tests with synthetic frames of known area.

**Check:** the mask wraps rider and bike with no holes and does not grab the background.

### Phase 3 — Calibration to m² and smoothing
- ArUco detection (OpenCV.js or js-aruco2), marker size setting (default 10.0 cm, the user measures
  the print). meters-per-pixel = side_cm / mean side in px, median over 2 s. Show found/lost and scale.
  Warn if scale drifts > 2% within a session (camera bumped).
- Manual fallback: freeze a frame, click both ends of a ruler held in the rider's plane, type length.
- `A = silhouette_px * (m_per_px)^2`. **Calibration is per session (user decision 2026-11-02):** every
  app start calibrates again (marker found automatically, or ruler). The scale is never saved or
  reused across sessions; only the marker size setting persists. Later, store the session's scale
  with the session record (phase 5).
- Rolling median smoothing (default 3 s); show raw and smoothed A on a live mini-chart.
- Display A in m² with 3 decimals. State in the UI that relative % within one session does not
  depend on calibration.

**Check:** the marker is detected; a cardboard of known area held at the rider's distance reads
within a few percent.

### Phase 4 — "Stay in the green" training screen (the core)
- **Set target:** the rider gets into his best aero position; record 15 s; store median A, a
  snapshot, the averaged silhouette mask + contour, and a name. List of saved positions; pick one as
  active target.
- **Live view:** fill the **entire live silhouette** with a solid semi-transparent color (~60%):
  GREEN when delta ≤ +2% vs target, YELLOW +2% to +5%, RED > +5% (configurable). Smooth color
  transitions. No fill when no target is set.
- Optional "why" layer: pixels outside the target silhouette in stronger red (head up, elbow out).
  Align target and live masks using the ArUco marker position. Optional thin target outline.
- **Top stats bar** (dark, rounded, semi-transparent, readable from 2 m): power, speed, HR, W/kg,
  distance (placeholders until phase 8); delta % vs target; a large "+X.X km/h" badge (placeholder
  until phase 7); time in green (mm:ss and %), current and best green streak.
- **Bottom:** scrolling 5-minute strip colored by zone.
- Cues: optional beep / short voice cue after N s (default 5) out of green. Auto-pause when out of
  frame or not pedaling.
- **Compare mode:** test up to 10 positions, list sorted by A with snapshots and delta %, and a
  side-by-side before/after view of any two positions.
- Later, not now: replace the background with a looping road video.

**Check:** in aero the whole silhouette is green; lifting the head a few cm turns it yellow.

### Phase 5 — Sessions and history
- Start/stop session; sample smoothed A every second.
- Metrics: % time in each zone, mean delta vs target, longest green streak, fatigue drift
  (slope of A, % per 10 min) and first-10-min vs last-10-min.
- Post-session summary with A over time and zone bands.
- History page; trend of "% time in green" across sessions.
- Export each session as CSV and JSON.

### Phase 6 — Pose-based cues
- MediaPipe Pose Landmarker: head height (nose/ears vs shoulders), shoulder width, elbow width,
  left/right asymmetry. Store them with each saved position.
- When A rises, say why: "Head up", "Elbows wide", "Shoulders open" — from the landmark that deviates
  most from the target. Optional skeleton overlay.

### Phase 7 — CdA, watts and speed model
- Settings: CdA_ref (default 0.25 m²), air density (default 1.20, or from temperature + altitude),
  rider + bike mass, Crr (default 0.004).
- Live: watts lost/saved vs target at a chosen speed (default 35 km/h), and speed gained at a chosen
  power — solve the total-power equation numerically.
- Race projection: time saved over 40 / 90 / 180 km at the rider's power.
- Label every CdA value as an estimate.

### Phase 8 — Sensors (Web Bluetooth, Chrome)
- Tacx Flux S via FTMS Indoor Bike Data (speed, cadence, power); if FTMS is missing, Cycling Power.
- Favero Assioma via Cycling Power Service; when connected it is the main power source.
- Heart rate via Heart Rate Service.
- Sensors panel: connect/disconnect, choose power source, live values. Log power, cadence, speed,
  HR into sessions with A, one row per second. Live virtual speed from real power + CdA estimate.
- Later, optional: FTMS simulation parameters so resistance follows position.
- Handle disconnects; everything works without sensors.

### Phase 9 — Validation
- Repeatability test: a static board of known area measured 10 times after moving and
  re-calibrating → mean, SD, coefficient of variation.
- Position repeatability: rider gets off and back into the same position 5 times → CV.
- Write `VALIDATION.md` with results and known error sources (perspective, lighting, clothing vs
  background color). Target: CV ≤ ~3% (AeroX claims 3%).
