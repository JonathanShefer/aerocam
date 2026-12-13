<h1 align="center">AeroCam</h1>

<p align="center">
  <b>Hold your aero position.</b><br>
  A browser app that watches you ride on an indoor trainer and shows, live, whether you are still in your aero tuck.
</p>

<p align="center">
  <a href="https://jonathanshefer.github.io/aerocam-site/"><b>Live site</b></a> |
  <a href="https://jonathanshefer.github.io/aerocam-site/app/?start=demo"><b>Try the demo rider (no camera needed)</b></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black" alt="React 18">
  <img src="https://img.shields.io/badge/Vite-build-646CFF?logo=vite&logoColor=white" alt="Vite">
  <img src="https://img.shields.io/badge/MediaPipe-vision-0097A7" alt="MediaPipe">
  <img src="https://img.shields.io/badge/Vitest-~390_tests-6E9F18?logo=vitest&logoColor=white" alt="Vitest">
  <img src="https://img.shields.io/badge/privacy-video_never_leaves_the_device-2EA44F" alt="Local only">
</p>

![AeroCam landing page](docs/landing.jpg)

https://github.com/user-attachments/assets/b907910f-9d4b-40c5-9069-113edb45ac0c

<sub>A real ride on my trainer: the silhouette turns from red to green as I get back into my aero position. Face and the inside of the silhouette are blurred for privacy; the outline the app measures is left sharp.</sub>

## Why

A bike fit gives a triathlete a fast aero position. Holding it for 90 or 180 km is the hard part: the head creeps
up, the shoulders open, and the rider does not notice. AeroCam puts a camera in front of the trainer and turns
"am I still in my position?" into one number and one color.

## How it works

1. **Capture the empty room.** The app stores a clean picture of the scene without the rider.
2. **Get on the bike.** The rider and bike are separated from the background by combining background
   subtraction with a MediaPipe person mask. Detection thresholds tune themselves from the image.
3. **Calibrate (optional).** A printed ArUco marker on the bars gives meters per pixel, so the silhouette can be
   reported as frontal area in m2.
4. **Record a target.** Hold your best aero position for 15 seconds, hands-free (started with a hand sign).
5. **Ride.** The live silhouette is compared with the target every frame:

| Color | Meaning |
| --- | --- |
| Green | On target |
| Yellow | Slipping |
| Red | Off target, with a cue that says why ("Head up 3.3 cm") |

<table>
  <tr>
    <td width="33%"><img src="docs/off-target.jpg" alt="Off target: red, with the cue Shoulders or elbows 13 cm wider"></td>
    <td width="33%"><img src="docs/slipping.jpg" alt="Slipping: orange, with the cue Head up 1.1 cm"></td>
    <td width="33%"><img src="docs/on-target.jpg" alt="On target: green"></td>
  </tr>
  <tr>
    <td align="center">Off target</td>
    <td align="center">Slipping</td>
    <td align="center">On target</td>
  </tr>
</table>

After the ride, a summary shows how long the position was held, green streaks, breaks, fatigue drift and a
comparison with the previous ride.

## Highlights

- **Runs fully in the browser.** No backend. A strict Content Security Policy blocks any upload, so video and
  measurements never leave the computer.
- **Vision pipeline in pure TypeScript**, separate from React: `capture -> segment -> measure -> smooth -> classify`.
  Per-frame pixel work runs in a Web Worker to keep the UI at 60 fps.
- **Robust measurement.** Rolling-median smoothing over the pedal stroke, zone hysteresis, upper-body judging
  (legs move, the torso should not), and alignment between sessions using the marker.
- **Position recognition.** Aero, base bar and climbing are told apart, so sitting up for a climb does not count
  against the tuck.
- **Guided setup** that walks the rider through each step, readable from the saddle.
- **Tested.** Every number-producing function has unit tests with synthetic data of known answer
  (about 390 tests in 48 files), plus an end-to-end run with a synthetic camera.
- **Local data.** Sessions and positions live in IndexedDB, with CSV / JSON export and full backup and restore.

## Tech stack

| Area | Choice |
| --- | --- |
| App | Vite, React 18, TypeScript (strict) |
| Segmentation | Background subtraction + MediaPipe Image Segmenter |
| Hand signs | MediaPipe Gesture Recognizer |
| Calibration | ArUco marker (js-aruco2), optional bike-part rulers |
| Performance | Web Worker, rider bounding-box processing |
| Storage | IndexedDB |
| Sensors (in progress) | Web Bluetooth: FTMS, Cycling Power, Heart Rate |
| Tests | Vitest |

## Project structure

```
src/
  camera/        camera access, device list, demo rider
  vision/        background model, person mask, segmentation, alignment
  calibration/   ArUco detection, rulers, scale, camera distance
  metrics/       area, smoothing, zones, streaks, sessions
  physics/       CdA estimate, power and speed model
  sensors/       Bluetooth data parsers
  storage/       IndexedDB, export, backup
  ui/            React components and screens
  workers/       vision worker
tests/           unit tests
```

## Run locally

Requires Node 20.

```bash
npm install
npm run dev     # start the app
npm test        # run the unit tests
```

## Status

Working prototype under active development. The core loop (segmentation, target, live zones, sessions) is done.
Pose-based cues, Bluetooth sensor pairing and a formal validation of measurement repeatability are next.
The area shown is a camera-based estimate; the app measures change relative to your own target, not drag.

## How it was built

AeroCam is a personal project built with AI-assisted development (Claude Code). I defined the product, the
physics and the requirements, worked in small phases, and checked each one against tests and on the bike.
The working log of decisions is in [CLAUDE.md](CLAUDE.md).

## Contact

Jonathan Shefer - Electrical Engineering student, Tel Aviv University

[jonathan.shefer@gmail.com](mailto:jonathan.shefer@gmail.com) |
[LinkedIn](https://www.linkedin.com/in/jonathan-shefer-5720033b9)

Questions, feedback or a walkthrough of the code are welcome by email.
