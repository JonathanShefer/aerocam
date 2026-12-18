# AeroCam — project guide for Claude Code

Read this file before doing anything. It is the source of truth for what we are building,
how, and in what order. Update the **Status** section at the end whenever a phase is finished.

Other files (read only when the task needs them):
- `DECISIONS.md`: fixed decisions. Binding; change only with the user.
- `DESIGN.md`: UI principles. Read before any UI work.
- `docs/roadmap.md`: the 9 phases in detail. Read the current phase before coding it.
- `docs/history.md`: dated notes per phase (§6b, §7a to §7t), including what was not checked on the bike.
- Vault summary: `~/Developer/Sec_Brain_Shef/wiki/projects/aerotuck/aerotuck.md`.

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

Fixed decisions: `DECISIONS.md` (binding). The stack in one line: Vite + React 18 + TypeScript strict, local only, no backend, nothing leaves the computer.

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

## 5. Roadmap

Work **one phase per request**. Before coding a phase, show a short plan. After it, run the build
and tests, tell the user exactly what to check on the bike, and stop. Commit after each phase that
the user confirms works. Full phases: `docs/roadmap.md`.

---

## 6. How to work with the user

- He prefers not to type commands. Run commands yourself (`npm install`, `npm run dev`, tests).
- Explain briefly what changed and **what exactly to check on the bike**. Keep it short.
- If a decision is genuinely open (UI layout, thresholds), propose a default and go; ask only when
  a wrong guess is expensive.
- Never send video, images or measurements to any server.

---

## Status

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

Phase notes (what was done, what still needs a bike check): `docs/history.md`, by section number (§6b, §7a to §7t).

## סקילים
- UI: `frontend-design:frontend-design` (plugin), and before any design request `design-route`.
- Browser tests: `webapp-testing` (project skill in `.claude/skills/`).
- Bug: `superpowers:systematic-debugging`. Number-producing logic: `superpowers:test-driven-development`.
- No SEO or marketing skills in this project.
- Anything else: `~/Developer/Sec_Brain_Shef/wiki/tools/skill-map.md`.
