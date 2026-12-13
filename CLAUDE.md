# AeroCam — project guide for Claude Code

Read this whole file before doing anything. It is the source of truth for what we are building,
how, and in what order. Update the **Status** section at the end whenever a phase is finished.

---

## 1. What we are building

AeroCam is a personal, local-only web app for triathlon / time-trial **aero position training** on
an indoor trainer.

- A laptop webcam sits 1.5–2.5 m in front of the bike and films the rider **head-on** while riding.
- The app separates rider + bike from the background (segmentation), counts the silhouette pixels,
  and turns that into **projected frontal area A** (m²).
- The rider saves a **target aero position**. While riding, the app shows in real time whether the
  current position is as compact as the target — the whole silhouette is filled **green** when it is,
  **yellow** when slipping, **red** when far off.
- Over a session and across sessions it tracks **how well the position is held**: time in green,
  streaks, fatigue drift.

The main use is: *stay in the green*. Relative change vs. the saved target matters more than the
absolute m² value.

**Inspiration:** AeroX (https://aeroxbefaster.com/en/) — a commercial app doing this. In their UI the
rider's whole silhouette is filled with solid semi-transparent green in a good position, a dark
rounded stats bar sits on top (power, speed, HR, W/kg, distance), and a big "+4.1 km/h" badge shows
speed gained vs. an upright position. They also show "AVANT / APRÈS" (before / after) side by side.
We copy the idea, not their code or assets.

**The user:** a triathlete with programming experience. Mac (MacBook Air), Chrome.
Gear: Tacx Flux S smart trainer, Favero Assioma power pedals, Bluetooth HR strap.
Communicates in Hebrew; the app UI is in **English**.

---

## 2. Physics (keep it correct)

```
Aero power:  P_aero = 0.5 * rho * CdA * v^3
Total power: P = (0.5 * rho * CdA * v^2 + Crr * m * g) * v      (flat road, no wind)
```

- A camera measures **A only**, never Cd. Any CdA we show is an **estimate**:
  `CdA_est = CdA_ref * (A / A_ref)`, where CdA_ref is user-entered for the target position
  (default 0.25 m², ideally from a field test) and A_ref is the measured A of that position.
- Typical CdA: ~0.20 m² optimized TT, ~0.40 m² upright on a road bike.
- −10% CdA ≈ +3% speed at the same power (cube root).
- Defaults: rho = 1.20 kg/m³, Crr = 0.004, g = 9.81.
- Legs move every pedal stroke, so raw A oscillates. Always smooth (rolling median, default 3 s)
  before judging position.
- Perspective: at 1.5 m the head and hands are closer to the camera than the knees and look bigger.
  Relative change between positions is still reliable; absolute m² has a systematic error.
  A farther camera reduces it.

---

## 3. Fixed technical decisions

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

---

## 4. Architecture rules

- Keep the vision pipeline in **pure TypeScript modules, separate from React**:
  `capture → segment → measure → smooth → classify`. React only displays results.
- Every number-producing function (pixel area, scale, smoothing, zones, drift, watts) gets
  **unit tests with synthetic data of known answer** (e.g. a mask with exactly 10,000 px).
  Use Vitest.
- No `any`. Small files. Name things after what they measure.
- Never block the UI thread with long loops; per-frame work must stay well under 33 ms.
- Settings that the user tunes (thresholds, smoothing window, marker size) live in one settings
  object with defaults, saved locally.

Suggested folders:

```
src/
  camera/        getUserMedia, device list, FPS, wake lock
  vision/        background model, person mask, union, connected components, ROI
  calibration/   aruco detection, manual ruler, scale
  metrics/       area, smoothing, zones, streaks, drift
  physics/       CdA estimate, watts, speed solver
  sensors/       web bluetooth: FTMS, cycling power, HR
  storage/       IndexedDB, export
  ui/            React components and screens
  workers/       vision worker (if needed)
tests/
```

---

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

---

## 6. How to work with the user

- He prefers not to type commands. Run commands yourself (`npm install`, `npm run dev`, tests).
- Explain briefly what changed and **what exactly to check on the bike**. Keep it short.
- If a decision is genuinely open (UI layout, thresholds), propose a default and go; ask only when
  a wrong guess is expensive.
- Never send video, images or measurements to any server.

---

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

## 6b. Phase 2.1 notes — simple UI + auto-tune

Auto-tune (pure TS, `src/vision/autoTune.ts`, `AutoTuner`): idle → checking-empty → waiting-for-rider →
tuning → tuned.
1. **Empty scene check** — 15 empty frames after the 30-frame clean plate. Per lightness weight
   [0.25, 0.4, 0.6, 0.8]: `minColorDistance` = 99.9th percentile of empty-scene Lab distance × 1.15
   (clamped 3–40). Weight 0.4 + its floor is applied right away.
2. **Rider present** — AI person mask ≥ 2% of the frame for 15 frames, then each candidate is scored
   round-robin for 8 rounds: score = recall − 4 × falsePositive (outside `riderZone`). Best wins.
   No person mask → stops after stage 1.
Segmentation is skipped while the plate is captured and the empty scene is checked. Results are
applied only while `segmentation.autoTune` is on; moving a slider switches to manual, "Back to auto" /
"Re-tune" resets the sliders and tunes again.

**⚠ Not yet checked on the bike** (user had no bike access on 2026-11-02, committed anyway). Before
relying on the mask in phase 4, check: capture background → status goes waiting → tuning → ✓ tuned
once the rider gets on; the mask wraps rider + bike with no holes and does not grab the background;
moving a slider shows "Manual", Back to auto returns to auto.

## 7. Status

- [x] Phase 1 — Scaffold and camera screen
- [x] Phase 2 — Segmentation
- [x] Phase 2.1 — Simple UI + auto-tune (**bike check still pending**, see §6b)
- [x] Phase 3 — Calibration and smoothing (**live camera + bike check still pending**, see §7a)
- [x] Phase 4 — Stay-in-the-green screen (**bike check still pending**, see §7b)
- [~] Phase 5 — Sessions and history (logic + UI done 2026-11-02, bike check pending)
- [ ] Phase 6 — Pose cues
- [~] Phase 7 — CdA / watts model (done except importing an outdoor ride for CdA_ref)
- [x] Review pass 2026-11-03 (see §7j, branch review/skills-pass, not bike-checked)
- [~] Phase 8 — Sensors (byte parsers + tests done; pairing, UI, logging need the devices)
- [ ] Phase 9 — Validation

## 7a. Phase 3 notes (committed 2026-11-02 without a live check — user away)

Done (typecheck + 125 tests pass; checked in the browser without a camera):
- `src/calibration/`: `arucoDictionary.ts` (DICT_4X4_50 = first 50 codes of OpenCV 4×4),
  `markerDetector.ts` (js-aruco2 wrapper, ≤1 bit error), `markerViews.ts` (search: full frame 1×
  then 4 overlapping quarters at 2×, because js-aruco2 misses markers < ~42 px; tracking crop
  enlarged so the marker is ≥ 80 px; +1 px edge correction — corners sit on edge-pixel centers),
  `markerTracker.ts` (DOM, 10 Hz tracking / 2 Hz search), `scale.ts` (median over 2 s, locked /
  hidden / searching, drift vs. first lock, ruler scale), `markerPrint.ts` (true-size SVG + print page).
- `src/metrics/`: `smoothing.ts` (RollingMedian), `areaTracker.ts` (smoothed px + 60 s history),
  `areaM2()` in `area.ts`.
- UI: big "Frontal area m²" (3 decimals, smoothed) once calibrated, else pixels; live mini-chart (raw
  grey, smoothed green); step 3 "Calibrate (every session)" with marker status, drift warning, Use a
  ruler (5 s countdown → frozen frame → click both ends → type length), Recalibrate; drawer section
  Calibration (marker size, Print marker, smoothing seconds) and marker diagnostics.
- Settings: `markerSizeCm` (10), `smoothingSeconds` (3).
- Dev tool: browser console → `logs/browser-console.log` (read it instead of asking the user).

Verified in the browser with the printed-marker SVG drawn on a canvas: found down to 30 px,
side within ±0.5 px (< 1%).

Still to do: live check with the camera (Safari / Chrome) — ruler flow, chart, drawer; then the
user prints the marker and checks on the bike (marker found, cardboard of known area within a few %).
Suggest a 14 cm marker (still fits A4 with its white margin) — bigger is more precise.

## 7b. Phase 4 notes (committed 2026-11-02 without a bike check — user away)

- Pure TS: `metrics/zones.ts` (classify delta; m² basis when both calibrated, else px at the same
  resolution), `metrics/holdTracker.ts` (time per zone, green streaks, 5-min strip, `cueDue`),
  `metrics/targetRecorder.ts` (15 s: median px / m² / scale, majority mask, marker center),
  `metrics/training.ts` (`TrainingController`: smoothed area → zone; paused below −40% = out of frame
  and while recording; "why" mask + target outline aligned by the marker shift), `vision/targetMask.ts`.
- Storage: `storage/positions.ts` — IndexedDB db `aerocam`, store `positions` (mask + JPEG snapshot);
  `comparePositions` (m² if all calibrated, else px among same resolution). Active target id in settings.
- UI: Target section in the main panel (Record target 15 s, key T, 5 s countdown; Save/Discard; list,
  click = active target; Compare; Reset clocks), `TrainingHud` over the video (stats bar with sensor
  placeholders, delta, time in green, streak/best, "+–.– km/h" badge placeholder, 5-min strip),
  `CompareView` (before/after side by side + sorted table), cues (`useCues`: beep, optional on-device
  voice only), drawer section Training (zone limits, fill opacity, why, outline, cues).
- Not done: auto-pause on "not pedaling" (needs cadence, phase 8); road-video background (later).
- **E2E with a synthetic camera** (`scripts/e2e/`): `make_video.py` writes a y4m rider with known
  areas (+3.5% / +7.9%); `drive.mjs` runs a headless Chrome (own profile, fake camera) through
  background → tune → marker → record → save → green/yellow/red. Result 2026-11-02: marker scale exact
  (1.85 mm/px), measured +3.6% / +7.8%, two sessions gave identical m², no errors. Absolute px were
  ~3.5% above the synthetic truth (mask edges) — relative change is what matters.

**Hands-free start (2026-11-02, user request):** show both open hands (10 fingers) for 0.8 s → gesture beep →
5 s countdown with a tick per second → long beep, 15 s recording → double beep → saved automatically as
"Aero N" and made the active target → chime. `vision/handGestures.ts` (pure: finger count, Open_Palm,
`GestureTrigger` hold + release-before-retrigger, tested), `vision/handDetector.ts` (MediaPipe
GestureRecognizer, model `public/models/gesture_recognizer.task` 8.4 MB, downloaded with the user's OK,
runs locally ~12 ms per check every 150 ms). Armed only when the background is ready and nothing else is
running. Sounds in `ui/sounds.ts`; settings `gestureStart`, `countdownBeeps` (Training section). Audio
needs one click/key in the page first (browser rule). Not testable with the synthetic video — needs real hands.

Still to check on the bike: hands-free start (10 fingers → beeps → saved); record a target in aero → whole silhouette green; lift the head a few cm →
yellow; sit up → red with the head/shoulders in strong red; beep after 5 s out of green; strip and
time-in-green count; Compare shows two positions side by side.

## 7c. Demo rider and hosted demo (2026-11-02)

- `src/camera/demoCamera.ts`: a canvas-drawn rider on a trainer with an ArUco marker (72 px = 10 cm),
  exposed via `captureStream` as camera id `aerocam-demo` ("Demo rider (no camera)" in the camera
  list, and a button on the camera-error screen). On-stage controls: Off the bike / Aero / Head up /
  Sit up / Show 10 fingers. Steps off when the background countdown starts, back on 2.5 s after the
  plate is ready. Headless e2e: auto-tune ✓, marker 1.39 mm/px, Head up +4.5% (yellow), Sit up red.
- Hosted demo for the iPad: `npm run build:demo` (VITE_DEMO=1, base ./, out `dist-demo`, starts on
  the demo rider, no hand model; segmenter model shipped base64 in `models/*.js` because artifacts
  don't serve .tflite). Published as a private artifact from `dist-demo/aerocam.html` (page without
  doctype, links the built JS/CSS) + assets + MediaPipe wasm:
  https://claude.ai/artifact/5zouW1mR2vNseBKMNSAChb — republish the same file path to update.
  Artifacts can't use the camera on this account, and confirm() is not shown there (deletes confirm
  inside the row instead).

## 7d. Logic-only work done without the bike (2026-11-02)

User approved doing every task that needs no camera / sensor / ride, then marking it in the
roadmap doc (https://claude.ai/artifact/F21FCiuEk72snhz7B5sczk).
- Phase 7: `physics/power.ts` (powerAt, speedAt by bisection, cdaEstimate, airDensity, timeSavedS;
  tested), settings `physics` (CdA_ref 0.25, ρ 1.2, 85 kg, Crr 0.004, 35 km/h, 250 W) in the drawer
  "Watts model (estimates)"; HUD badge = speed at ref power + watts at ref speed vs target; Compare shows
  race time over 40/90/180 km. Not done: .fit import / virtual elevation for CdA_ref.
- Phase 5: `metrics/session.ts` (1 Hz SessionRecorder, analyzeSession: zones, longest streak, first slip,
  recovery, drift per 10 min (≥5 min), first/last 10 min, spread, score = green + ½ yellow; CSV),
  `storage/sessions.ts` (IndexedDB v2 store `sessions`), `ui/components/SessionViews.tsx` (Start / Stop and
  analyse, summary with delta chart + zone band + export, history with trend + in-row delete).
  Demo-rider run: summary 69% green, recovery 8 s, score 85. Not done: event marking.
- Phase 8: `sensors/parsers.ts` (FTMS Indoor Bike Data, Cycling Power + crank cadence with 16-bit wrap,
  Heart Rate; tested with byte arrays). Pairing, power-source choice, logging, auto-pause on cadence,
  Speed Mode need the devices.
- Phases 6 and 9 untouched (need a pose model download + real video / real measurements).

## 7e. Upper-body judging (2026-11-02)

The air only sees the outline, and the legs move every stroke, so zones are judged on the silhouette
**above the bars** (`training.zoneBasis` 'upper', default; 'whole' in Settings → Training). The split
line is the top edge of the ArUco marker (tape it at bar / stem height), else the target's stored split.
`vision/silhouetteShape.ts` measures upper area, head top and widest row; the controller smooths them
(rolling median) and the HUD shows "Head +x.x cm" and "Width" vs the target. Targets store `upper`
(old positions fall back to the whole silhouette). Demo: head up = +10.9% upper vs +4.5% whole, head
+2.9 cm (true ≈ 3.1). Zone limits (2% / 5%) were set for the whole silhouette: on the upper body the
same head lift reads about 2× larger — retune on the bike. Edge super-resolution / sub-pixel area were
judged not worth it yet (the 3 s median already averages ~90 frames of edge noise); revisit after phase 9.

## 7f. Main screen = deviation from the compact position (user decision 2026-11-02)

The user cares about how far and which way they move from the most compact position, not km/h or
watts. The HUD shows only: Position % (upper body, zone colour), "Frontal area → CdA" % (whole
silhouette; CdA changes by the same % with Cd assumed constant), Head (cm up/down vs the bars line),
Sideways (centre of the upper body, rider's own left/right, marker shift subtracted so a camera bump is
not rider movement), Width (widest point above the bars), time in green, streaks. Sensor placeholders,
the km/h badge and Compare's race times are gone; the watts model stays in code and Settings only.
Sessions log up/side/width per second; the summary gives mean + drift per 10 min for each direction.
Demo rider has a "Lean left" pose: reads "2.0 cm left" while the area stays green.

## 7g. Calibration options = bike profile (2026-11-02)

Every scale source is optional; only what the user filled in and clicked is used. Sources: printed
marker (auto, can be switched off), base bar width, front tyre size (→ wheel height, `wheelDiameterMm`),
extension gap, free ruler. Settings → "Bike profile (optional rulers)" holds the lengths with
where-to-measure help (`REFERENCE_HELP` in `calibration/combine.ts`); each filled one enables a
"Click …" button in step 3 with where-to-click help. `combineScales` = weighted mean, weight =
(ruler length in px)² (a 290 px bar counts ~45× a 43 px gap); each source shows its deviation and the
panel warns above 2%. Optional: keep clicked parts between sessions (camera on a floor mark; marker
still checks), camera-to-bars + head-behind-bars → `depthFactor` applied to Head / Sideways / Width cm.
Demo: base bar 26.7 cm clicked → marker −0.2%, bar +0.1%.


## 7h. In position, breaks, upper-body limits (2026-11-02)

- **In position** = (green + yellow) / counted time, the headline number the user asked for: big card at the
  top right of the HUD with the zone split bar; first row of the session summary; column in history.
- **Break** (key P, PageDown from a presentation clicker, or the Break button under the targets): out of
  position on purpose (drink, stand, base bar). Clocks pause, no cues; ends by itself after 2 s back in green
  (`BREAK_END_GREEN_MS`). Session rows carry `onBreak`; the summary shows count + total. Detecting the base bar
  automatically waits for phase 6 (pose: wrists wide = base bar).
- Zone limits default **4 / 10 %** (upper body, ≈ 2× the whole-silhouette 2 / 5). Saved settings that still
  held the untouched old 2 / 5 are upgraded once (`LIMITS_VERSION`). The demo rider exaggerates: head +2.9 cm
  = +10.9 % upper there; a real rider's head lift is a much smaller share — retune on the bike.

## 7i. Position kinds: aero / base bar / climbing (2026-11-02)

The user wants riding split by where the hands are, so climbing or the base bar never count against the tuck.
- Each saved position has a `kind` ('aero' | 'basebar' | 'climb'; older records = aero), picked when saving.
  Only aero positions can be the target; base bar / climbing ones are references for recognition.
- `metrics/positionKind.ts` (pure, tested): `overlapScore` = IoU of the upper body (rows above the bars line)
  vs each reference aligned by the marker; per kind the best score over 1.5 s (`RollingMax`, a pedal stroke, so
  rocking out of the saddle still matches); `pickKind`: another kind wins only at ≥ 85 % match
  (`training.kindMatchPct`, tunable) and ≥ 3 % above the aero target; `KindTracker` switches after 1 s → a
  change shows in ≈ 2.5 s. Demo: same pose 96–100 %, sitting up on the pads vs base bar 78 % (stays aero/red).
- Controller: kind 'climb' → not counted; 'basebar' → counted apart, or red if `training.baseBarRed`.
  Hold tracker keeps `kindMs`; strip / fill / session band use blue (base bar) and violet (climbing).
  In position and zones only cover aero time. Sessions log `kind`; summary: perfect aero (green share of aero
  time) and the aero / base bar / climbing split.
- Settings → Training: Recognise base bar and climbing, Base bar counts as red, Recognise at match ≥ %, plus a
  live "Match now" readout for tuning on the bike. Demo rider poses Base bar and Climb (standing, rocking).
- Pose (phase 6) can later sharpen this (wrists wide = base bar) without changing the UI.
- Layout fix: at ≤ 900 px the video area had no height and vanished; now 16:9 in the column layout.

## 7j. Review pass with the new skills (2026-11-03, branch `review/skills-pass`, user away — not bike-checked)

User asked for a full pass (security, code, design, logic, storage) with the newly installed skills, free hand.
- **Matching logic:** zones have hysteresis (`ZoneClassifier`, back to a better zone only 15 % of the yellow limit
  below the line; reset on pause/break). The clocks pause on the *raw* frame (the 3 s median lagged ~1.5 s when
  the rider left). Targets from another session are mapped by a **similarity transform** (`vision/alignment.ts`:
  marker centre + scale ratio of the two sessions) for why/outline/kind IoU/head/side/width — before, a camera
  standing closer read as "head up". Targets store **steadiness** (half the 10–90 % range of the smoothed area
  while recording); above half the yellow limit the save form warns and offers "Record again". "More compact
  than your target for 30 s" hint (`newBest`, ignored for drops > 15 % = mask losing a part).
- **Coaching cue** (`metrics/coachCue.ts`): out of green, the HUD names the movement that matters most
  relative to its limit — head up (1 cm), wider / sideways (1.5 cm); ≥ 6 cm head = "Sitting up".
- **Segmentation:** slow selective background update (`adaptPlate`, 30 s time constant, every 4th frame,
  only pixels well inside the background class and outside the dilated silhouette, needs the AI mask; setting
  "Follow slow light changes") so daylight drift is not read as fatigue drift. Auto-tune tries each weight with
  its floor ×1 and ×1.35 and penalises a **halo** beside head and shoulders (top 35 % of the person box).
- **Known limit found in the demo:** a target from another session read +8 % because auto-tune picked other
  detection settings that day. Targets now store their detection settings; the HUD warns when today's differ
  ("record it again for a fair match"). Real fix candidates for later: lock detection to the target's settings.
- **Security:** strict CSP (`vite.config.ts`, dev + build, not the hosted demo): connect-src 'self' — the browser
  blocks any upload. It caught **MediaPipe calling `odml.pa.googleapis.com/v1/log`** (Google telemetry) — now
  blocked; models still load. Marker print page has no inline script. Saved calibration references validated.
- **Storage:** `navigator.storage.persist()` at start (shown in Settings → Your data); IndexedDB handles
  abort/blocked/versionchange; failures show a toast instead of console only; running sessions autosave every
  30 s through one write queue (`inProgress`, "not stopped" in history); **backup / restore** of everything
  (`storage/backup.ts`, masks bit-packed + base64, every record re-validated, restore merges); session rows
  validated; CSV has position + on_break columns.
- **Design:** SVG icon set (`ui/components/Icon.tsx`) replaces unicode glyphs; setup comes first until done, then
  folds into one "Ready to ride" line under the session; green streak moved into the In position card; error
  boundary; themed selection/scrollbars/accent, tabular numbers, reduced-motion / reduced-transparency /
  more-contrast queries; history plots in position + green.
- Checked: 245 tests, typecheck, build + demo build, headless e2e (+3.4 / +7.7 % vs truth 3.5 / 7.9 %), production
  build under CSP (models load), demo rider in the browser (0.0 % green, head up → "Head up 2.9 cm" red cue).
- Skipped: impeccable's launcher (downloads a binary) — its reference docs were read instead.

**Still to check on the bike:** everything above with a real camera — cue thresholds, hysteresis feel, steadiness
warning level, background adaptation over a long ride, Settings → Your data → Back up everything.

## 7k. First real-camera session feedback (2026-11-03)

- **Out-of-green beep off by default** (it beeped while setting up); settings saved before `LIMITS_VERSION` 3
  get it switched off once. When switched on it only cues while a session runs.
- **Legs not painted:** below the base bar line (marker top edge, else the target's stored line) the overlay is
  left clear in upper-body mode; a dashed white "BASE BAR" line with a dark backing marks it (`calibrationOverlay.ts`).
- **Hand signs, each held 3 s** (`handCommand` + `GestureTrigger` in `vision/handGestures.ts`, a 450 ms dropout is
  forgiven): both open hands → 3-2-1 → 15 s recording → saved as the active aero target; thumb up → start a session
  (clocks reset); thumb down → stop it. The HUD shows "Start session — hold 2 s".
- Shoulder guide band moved up to 30–44 % of the frame height. A4 marker page `public/marker-a4.html` (14 cm, true
  size, 10 cm check line). Speed tests skip when the machine is busy (`machineBusy` in `tests/helpers.ts`).
- Marker can come off after calibration (fan wind): the scale stays ("hidden"); keep it on while recording a target.

## 7l. Camera-first guided UI (2026-11-03, user: "stunning, Apple-like, smooth")

- **Layout:** the camera fills the window. Floating glass on top: a dock (Positions / Full screen / Settings, top
  right, slides left with an open sheet), the HUD, one **coach card** (bottom) and a **focus** overlay (centre).
  The old side panel and the Settings drawer are now right-edge **sheets** (`Sheet.tsx`) that slide in and leave the
  same way; the Positions sheet opens by itself for a target name or a ruler length and closes while clicking ruler ends.
- **Guide** (`ui/guideFlow.ts`, pure, tested): Clear → Base bar → Get on → Calibrate (or "go on in pixels") → Target →
  Ride; null during a session (camera left clear). The card shows one instruction + one button; text changes arrive
  with a blur-fade. It steps aside for a countdown/ring and for an open sheet (one voice at a time). HUD cues and notes
  are hidden while it talks (`quiet`).
- **Base bar check** (between steps 1 and 2): a draggable line (`BarLineHandle.tsx`: 1:1 with grab offset, pointer
  capture, arrow keys) proposed at the marker's top edge; the card moves to the top for this step. Untouched while the
  marker is seen → follow the marker live; dragged → that line for the session. Recapturing the background asks again.
- **Comparisons always use the target's own bars line** (moved with the marker), so a line dragged later only affects
  new recordings (`training.ts`, tested).
- **Focus overlay:** countdown numerals land with a settle; held hand signs and recording show a filling ring (the
  15 s recording ring sits low and small so the rider sees the outline).
- **Motion system:** `--ease-out` / `--ease-drawer` tokens, transform/opacity (+ small blur to materialize glass),
  `@starting-style` entries, `[data-closing]` exits before unmount (`usePresence`), reduced motion = short fades
  without movement, reduced transparency = solid glass.
- **Bike profile:** "Felt Shefer" filled once (base bar 44, extension tips 9 outer-to-outer, arm pads 31.5 —
  new `pads` reference, click before getting on). Bike name field in Settings.
- Checked with the demo rider in the browser: flow, drag, sheets enter/exit (mid-exit transform verified), 255 tests,
  build. Not checked on the bike.
- **Depth of each bike ruler (2026-11-03, measured from above):** pads' front edge sits right over the base bar
  and they are 8 cm deep → centre 4 cm behind; shifters 25 cm ahead of the pad edge → 25 cm ahead of the bar.
  Every ruler is moved to the base bar plane before combining (`toBarPlane`: × D / (D − ahead), D = camera to
  bars, measured in Settings or 2 m by default) — before, the 9 cm tips read ~12.5 % off and pulled the scale.
  Settings fields "Tips ahead of / Pads behind the base bar"; filled once for the Felt Shefer profile.
- Coach card and focus sized for reading from the saddle (title up to 76 px, countdown up to 380 px); the base bar
  check keeps a compact card at the top so the bike stays visible.
- **Camera distance, no tape (user: "you work it out every time"):** `calibration/distance.ts` (pure, tested,
  pinhole model). Tips vs base bar raw scales → D = ahead·r/(r−1); that plus the marker in the same picture teaches
  the lens (`calibration.focalPerWidth`, saved, one value — re-learn after switching cameras); from then on the marker
  alone gives D each session (D = f·S/side). Before the lens is learned: a typical 70° webcam (rough, says so);
  without the marker: 2 m. A tape value in Settings still overrides. D feeds the per-ruler depth correction and the
  HUD's body depth factor; the Positions sheet shows "Camera X m from the bars · source".

## 7m. Intro page (2026-11-03)

- `design/intro/index.html`: the landing page, served only by the dev server at `/design/intro/` (never in a build
  or the hosted demo). Hero photo + smoke → a frame opens → the Higgsfield camera turn (`img/ref/orbit.mp4`, first
  2.6 s, plays once by itself) → front view → green rider fill (mask from the app's segmenter) → stops there. Then
  How it works (with the second green card), and an outdoor finish. Film grain over everything.
- `img/ref/` holds reference media from the web / Instagram and the user's own sheet: **git-ignored, local only,
  never publish.** `img/photo*.jpg` + masks are Unsplash (free licence).
- Entering the app: `src/ui/startChoice.ts` (pure, tested). In dev, a new browser session at `/` redirects to the
  intro; its buttons go to `/?start=camera` (real camera, drops the demo rider) or `/?start=demo`; the choice is
  saved like any camera choice and `sessionStorage['aerocam.entered']` skips the intro until the window closes.
- Higgsfield (free plan): only `minimax_h3_max` generates (7.5 credits for 5 s 480p with start + end frames);
  2.5 credits left. A corrected orbit (same distance, full turn to the front) is ready to send after a top-up.
- **Public site (2026-11-03, user's choice to put it online; they decide who gets the link):**
  https://jonathanshefer.github.io/aerocam/ — served by GitHub Pages from the `gh-pages` branch of this repo
  (moved here from `JonathanShefer/aerocam-site` on 2026-12-13; that repo now only redirects old links).
  `npm run build:site` → `site-dist/` (intro at the root, app under `app/`, base `/aerocam/`). The public
  intro swaps the web tunnel photo for Unsplash `photo4.jpg`; only Unsplash photos, the user's own three-view
  sheet and the Higgsfield clip made from it go up. To update: build, copy `site-dist` into a checkout of the `gh-pages` branch,
  commit, push.
- **Source:** public repo (since 2026-12-13) https://github.com/JonathanShefer/aerocam (`origin`, all branches pushed
  2026-11-03). Push after each commit the user confirms. Reference media and MediaPipe files are git-ignored.

## 7n. Simpler settings, safe rides (2026-11-03, not committed / not bike-checked)

- **No CdA for now (user decision):** the goal is holding a pre-set aero position, judged in % of the target.
  Record the target again each session; m² / CdA / bike rulers are advanced options only.
- Settings: basic = Camera, Calibration (marker only), Hand signs and sounds; everything else (zones and recognition,
  display, detection + smoothing, bike profile, watts, diagnostics) folds under **Advanced**; Help, then Your data last.
  The theme picker is gone: the app always uses Indigo Dusk (`APP_THEME`).
- Coach card: thin glass (38 % tint, blur 24 px), a bit smaller; **Back / Next** buttons (`stepBack`, `stepForward`,
  `revisitStep`, `shownStep` in `guideFlow.ts`): an earlier step shows again with a button that redoes it
  (capture again, check the bar line, tune again, calibrate again, record a new target).
- **During a ride nothing from the camera acts:** the hand detector is not run, hand commands are ignored, keys B and T
  do nothing. There is no thumb-down stop any more. Stop = red Stop in the dock (or Positions → Stop); the last
  `STOP_TRIM_S` = 10 s before Stop are left out of the session.
- Positions sheet: bike-ruler buttons only for lengths filled in under Advanced; camera distance text only then.
- Session summary headline (`timeBreakdown` in `metrics/session.ts`, tested): session length and time **in aero**
  (extensions, green or yellow) with its % of the session, a stacked bar, then where the rest went — base bar,
  climbing, out of the tuck (red), breaks, off the bike / out of view (paused), other. Details and chart below.
- First real ride (44 s CSV) showed: thumb-up start read +50 % red, getting off started before the 10 s cut, and a
  head dropped low lost the legs from the mask (whole −60 %) → paused / grey. Fixes: `trimToRiding` cuts to the first /
  last second riding (≤ `LEAD_MAX_S` 15 s / `TAIL_MAX_S` 30 s from each end); presence also holds while the **upper
  body** is there (`upperPresent` in `training.ts`), so only the bars left above the line = off the bike.
- **Limit lines** (Settings → Green, yellow and red, `training.showLimitLines`, off by default): the target outline
  grown by √(1 + limit) around the bars-line centre (`growthAnchor`, `grownBy`), drawn dashed yellow / red, 1 px.
  They are placed once per target and stay fixed while riding (no per-frame work, 2026-11-04); only moving a limit redraws them.
  Moving the % sliders moves them live.

## 7o. Skills pass 2 (2026-11-04, not committed / not bike-checked)

- **Bug fixed:** `listSessions` used `.map(parseSession)`, so the array index became `maxRows` and any session with more
  rows than its index was hidden from history and left out of backups (since 4213457; the records stayed in IndexedDB).
  Now `parseStoredSessions`, tested in `tests/storedSessions.test.ts`.
- Intro page: kept the concept, removed eyebrows / mono / 01–04 / hairlines / glow, says what AeroCam is on the first
  screen, % vs target instead of m² / CdA (§7n), demo button in the hero, phone crop shows the rider, solid bar over the
  content, reduced-motion page no longer hides text, fewer per-frame style writes, smoke stops off-screen, still grain.
  Zones sit under the camera example. A "lift your head" slider was tried and removed (user).
- taste-skill's inspector needs Node 22; `node --experimental-websocket` runs it on Node 20. Its reports go to
  `.taste-skill/` (git-ignored). Remaining FAILs are defended: the hero's gradient is a photo scrim; "empty screens" are
  full-bleed photos it does not count. Indigo and frosted glass stay on purpose (user decisions, §6a).
- App: `signedPercent` (no "-0.0%"), Compare shows one unit, position names capped at 60 (`POSITION_NAME_MAX`), history
  analysis memoised, tables scroll inside the panel on a phone.

## 7p. iPad and any window size (2026-11-04)

- Checked headless (no window on the user's screen): Chrome at 13 sizes from 320 px Split View to 2560 px, plus WebKit
  26 through Playwright (kept in a temp folder, not a dependency). No page overflow; models load in WebKit. No Xcode here,
  so no iOS Simulator; **real iPad not checked**: camera, touch feel, Add to Home Screen.
- Touch layer at the end of `styles.css`: hover gated by capability, 16 px inputs on coarse pointers, no kbd hints, safe
  areas, `100dvh`, demo buttons as a scrolling row in small windows, the dock hides under a full-width sheet. Full screen
  button only where the browser supports it. Guide text no longer names keys.
- Widget plan: `design/aerocam-widget-plan.pdf` (results, gaps, tests still to run). The site says "your browser".
- All versions match as of 2026-11-05: `main`, the public site, the private demo artifact and the brain's AeroTuck pages (§7q, §7r). The demo page is written by hand from `dist-demo/index.html` (`aerocam.html` links the hashed JS / CSS); only those two files change between publishes.

## 7q. Vision worker, speed and sharpness (2026-11-05, not checked with a real camera)

- Step 1 of the speed + sharpness plan. `vision/frameProcessor.ts` (pure, no DOM) holds the pixel work: Lab, plate,
  auto-tune, segmentation, background update. `workers/vision.worker.ts` runs it; `vision/pipeline.ts` grabs the frame and
  runs MediaPipe (needs the page's GPU), keeps up to 2 frames in flight, and hands results to `pipeline.onFrame`.
  If the worker cannot run, the same work runs on the page (the rider captures the background again).
- Demo rider in headless Chrome without a GPU, production build under the CSP. Before → after: page busy 713 → 363 ms per
  second, screen 54 → 60 fps, frames over 25 ms 35 → 0 in 6 s, processed 26.6 → 29.0 fps (= camera). Head up still reads
  +10.9 % / +4.5 % / +2.9 cm at 1.39 mm/px. Worker blocked: falls back, about the old load.
- `tests/edgeAccuracy.test.ts` locks the edge limits against a known shape. The coarse AI mask is the main remaining edge error,
  which is what step 3 addresses.
- **Step 2, rider box:** frames are processed up to 1280 wide, but only inside the rider's box (`vision/riderBox.ts`: silhouette ∪
  AI bounds + 6 % margin, on a 16 px grid, with hysteresis). The page grabs only the box; the AI model reads the video itself and
  its confidence map goes to the worker. Whole frames: while setting up and tuning, when nothing is seen, every 60 frames
  (`WHOLE_FRAME_EVERY`; the plate adapts then). Radii are in 640-wide pixels and scale up; exposure in a box is judged on its margin
  ring (the rider can fill most of it). Targets saved at the old size still compare by area, lose why / outline, and show the
  "record it again" note. Morphology rows by runs, one flood for the largest blob, cube root table: same results, less time.
- Demo rider (960 × 540): processed 30.0 fps = camera, screen 60, no slow frames, page 408 ms/s, worker path 18 ms. Head up reads
  +3.1 cm (true ≈ 3.1; was 2.9). Edge on a known shape: 0.56 → 0.18 camera px colour only, 1.02 → 0.78 with the AI mask.
- **Steps 3 and 4 were reversed after the first real-camera run (2026-11-05, user's rule: accuracy comes first).** Trimming the AI mask to colour's
  edge cut hair and beard and dropped coverage to 66 % with kit close to the background; running the AI every 3rd frame went too.
  Live, the MediaPipe mask follows hair, beard, hands and fingers very well, and it is what fails least.
- **The rule now:** the AI mask is the person, whole, every frame, interpolated before the threshold. Colour only adds what touches them, and
  only in `riderZone` below the top 20 % of the person-to-bottom span. Beside-rider colour above 0.8 × the person (`MAX_COLOUR_BESIDE_RIDER`) means the
  room changed: colour is left out for that frame (`colourIgnored`). Exposure and white balance are medians over the picture without the person.
- The MacBook camera moves exposure and white balance when someone walks in: the whole room read as foreground before these changes.
- Real-camera run: a visible Chrome started with `open -na "Google Chrome" --args --remote-debugging-port=… --use-fake-ui-for-media-stream` gets frames
  (headless started from this app gets a stream with no frames). The user steps out on a spoken cue (`say`). Debug view: green both, blue colour only, pink AI only.
- Close to a laptop the rider fills the frame: processed 23.6 fps, 49 ms at 1280 × 720. Not measured on the bike. A colour ghost beside the shoulder stayed
  in that run; probably the rider in the empty-room picture, not proven.
- Bug found with the real camera: a target's `upper.splitRow` is in its own mask rows, so targets saved at 640 × 360 put the base bar line at half height on the 1280-wide mask. `measureUpper` now converts by mask height.
- Base bar line rule (user: there is not always a marker): marker on both target and live frame → the saved line moved with the marker; otherwise the line set now wins, and the saved one is only the last fallback. A marker that disappears leaves the line where it was. Checked end to end on synthetic cameras with and without a marker.
- `tests/edgeAccuracy.test.ts` holds the limits: a change may beat them, never lose to them. Real AI errors and real camera noise
  are still unknown; if kit gets notched at the edge on the bike, lower `PERSON_INSET_PX`.

## 7r. Graphite cyan look, movable guide card (2026-11-05, user's pick, not checked with a real camera)

- The user found the camera screen old and stuck. After Vault / Pulse (ui-ux-pro-max demos) and six palettes from Figma and Behance, the
  pick is **Graphite cyan** (Behance, Dumma Branding): base `#2A2F3D`, accent `#00F2FF` with dark text on it, white text, 20 px blur,
  16 px windows, 10 px buttons, Space Grotesk for numbers and titles, DM Sans for the rest (`@fontsource-variable/*`, bundled, nothing
  loads from the web). This replaces Indigo Dusk and §6a's look. Green stays reserved for "on target". One look, no picker.
- Guide card: drag it anywhere, or use the arrow keys on its handle; double-click puts it back. `coachPosition` (share of the stage) is
  saved; `ui/cardPlacement.ts` keeps it whole on the stage after a resize or a taller step.
- ui-ux-pro-max is installed in `~/.claude/skills` without its tests. SkillSpector said 100 / do not install, but every HIGH was a false
  alarm (the word "password" in a design table, `.env` advice, test code); its own design-system picks did not fit.

## 7s. Analysis pass with agents (2026-12-11, demo rider only, not checked on the bike)

- Seven logic fixes (51f7f45): marker centre kept through missed detections; end-of-ride red kept; green streaks end on
  breaks, base bar / climbing and gaps > 3 s (`STREAK_GAP_MS`); upper-body presence judged on the raw frame; target locked
  during a ride (`ui/targetGuards.ts`); shaky hands-free recordings are not saved (retry sound); restore keeps newer records.
- Riding HUD (`ui/hudRiding.ts`): during a session only Position % and In position % (large), the zone in words
  (On target / Slipping / Off target), one cue, the one shape stat the cue is about; no key names.
- Summary: one-line verdict vs the previous ride with the same target (`metrics/sessionVerdict.ts`), In position + Perfect aero,
  the rest under Details; an empty ride is not saved.
- Guide: calibrate step only offers what exists, skipped with marker off and no rulers, moves on after ~10 s without a marker;
  "Get on" explains after ~20 s and offers "Go on without tuning".

## 7t. Design pass, mini window, area guard (2026-12-11, not checked on the bike)

- Design pass after a Zwift / Rouvy study (`design/widget-research.md`): minimal riding view (key H), deviation bar, ride
  timeline strip, summary "Best · Last". HoldTracker also counts the run without red (current + best).
- **Mini window over full screen:** browser Picture-in-Picture (document and video) does not show over a macOS full-screen
  video. What works: the native panel `tools/mini/AeroCamMini.swift` (NSPanel, `.screenSaver` level, `canJoinAllSpaces` +
  `fullScreenAuxiliary`). `npm run mini` builds `tools/mini/AeroCam Mini.app` (git-ignored) and registers `aerocam-mini://`;
  the dock's Mini window button opens it. The page POSTs its numbers (`widgetView`) to
  `/__aerocam/widget` on its own dev / preview server (localhost only, numbers only); the app polls it. A riding page wins
  over an idle one. The button shows only where the relay answers (not on the public site / demo); once used, the mini
  window opens by itself at each ride start. Checked by the user over full-screen YouTube. Open: whether Chrome slows the camera when hidden.
- **"Always paused" bug:** a saved area to measure of 25 % × 18 % at the bottom of the frame left almost no rider →
  −97 % → paused. Areas under 15 % of the frame (`MIN_ROI_AREA`) are not saved and are ignored when loaded.
