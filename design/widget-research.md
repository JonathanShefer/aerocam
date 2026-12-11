# AeroCam always-on-top widget: research (2026-12-11)

Goal: a tiny widget (In position %, time in position / ride time, optional current run) that stays in front of Netflix or Rouvy, including macOS native full-screen Spaces, while the camera pipeline keeps running.

Legend: CONFIRMED = stated by a primary source I read. REPORTED = issue tracker / forum / third-party. UNCONFIRMED = inference or not found. Nothing here was tested on a Mac.

Note on the earlier plan: `design/aerocam-widget-plan.pdf` could not be read (no PDF tools here). Its conclusion, as relayed in the brief (hidden tab stops frames, open PiP keeps full rate), is taken as given.

## 1. Facts that decide the design

### The macOS rule (this is the whole problem)
- A native full-screen app lives in its own Space. A normal window of another app is on the desktop Space and cannot be in front of it. REPORTED: [FullFloatPiP write-up](https://www.sigma.me/posts/full-float-pip-picture-in-picture-above-fullscreen-mac.html) ("always on top, but of a different Space"); Apple forum thread says regular apps cannot layer above other apps' full-screen Spaces, and that a non-activating NSPanel (and/or accessory activation policy) does ([Apple forums 826308](https://developer.apple.com/forums/thread/826308), search snippet only, the page returned 429 when fetched; reporter says it stayed on top of Safari, QuickTime and a full-screen YouTube video on macOS 26, anecdotal).
- `NSWindowCollectionBehaviorFullScreenAuxiliary` only helps over full-screen windows of the same app. REPORTED: [electron/electron#19674 mirror](https://www.gitmemory.com/issue/electron/electron/19674/520932387). Over another app you need an NSPanel with the right style/level ([Electron PR #21706](https://github.com/electron/electron/pull/21706): `visibleOnFullscreen` removed in 2020 because normal windows cannot do it since macOS 10.14).

### A. Chrome Document Picture-in-Picture
| Question | Answer |
|---|---|
| Over another app's full-screen Space | Most likely NO. REPORTED for Chrome video PiP: adding FullScreenAuxiliary to Chrome's PiP NSWindow made no difference; Chrome builds it as a `NativeWidgetMacFramelessNSWindow`, not an NSPanel ([ardia#386](https://github.com/mantrakp04/ardia/issues/386), cites crbug 41453817 and [GoogleChromeLabs/picture-in-picture-chrome-extension#57](https://github.com/GoogleChromeLabs/picture-in-picture-chrome-extension/issues/57); I could not open the crbug). No source tests Document PiP specifically: UNCONFIRMED, test needed. |
| Over Chrome's OWN full-screen Space (Netflix in Chrome full screen) | Probably YES (same app, PiP is a Chrome window). UNCONFIRMED, test needed. |
| Over normal windows of other apps (Rouvy/Netflix windowed or maximised, not native full screen) | YES, that is the feature. CONFIRMED: [Chrome docs](https://developer.chrome.com/docs/web-platform/document-picture-in-picture) "always-on-top window". |
| Size | `width`/`height` are an ideal; "Chrome may reduce the option values if they are too large or too small to fit a user-friendly window". No numeric min/max published. Spec says UAs should restrict max size ([WICG spec](https://wicg.github.io/document-picture-in-picture)). Whether 120x60 is allowed: UNCONFIRMED, test needed (Chrome historically applies a minimum of roughly 200-300 px; I could not find the number). |
| Resize | Page can call `pipWindow.resizeTo()/resizeBy()` (Chrome 121+) but they need a user gesture ([Chrome docs](https://developer.chrome.com/docs/web-platform/document-picture-in-picture)). The user can drag-resize freely. Page cannot set position; `preferInitialWindowPlacement` (Chrome 130) resets to default placement; Chrome otherwise remembers last size/place. |
| Open without a user gesture | `requestWindow()` rejects without a gesture. EXCEPTION, CONFIRMED: Chrome 120+ "automatic picture-in-picture for video conferencing": register `navigator.mediaSession.setActionHandler('enterpictureinpicture', ...)`, be actively capturing camera/mic with `getUserMedia` (AeroCam is), and the user's "automatic picture-in-picture" site setting is allowed (default on). It fires when the user switches from the tab to another TAB; window opens without focus and closes by itself when the page is visible again ([Chrome blog](https://developer.chrome.com/blog/automatic-picture-in-picture)). The blog only describes tab switches, not switching to another app: UNCONFIRMED, test needed. |
| Opener hidden / minimised | "Never outlives the opening window" (Chrome docs). An open PiP kept frames at full rate in your earlier test (relayed). General rule: hidden tabs get no rAF/rVFC and throttled timers ([MDN Page Visibility](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API)). Whether a camera-capturing tab is exempt from timer throttling: UNCONFIRMED (only WebRTC peer connections are known to be exempt). |
| 2025-2026 changes | Firefox 151 now ships Document PiP ([iMasters](https://imasters.com/front-end/document-picture-in-picture-api-arrives-in-firefox-151)); Safari still no. Chrome 142+ added browser-initiated auto-PiP for video (not relevant to Document PiP). I found no change about full-screen Spaces. |
| One window only | Spec explainer says one PiP window per opener (REPORTED by search summary). |

### B. Native wrappers
**Electron** (Chromium, so the whole current app runs unchanged):
- `win.setAlwaysOnTop(true, 'screen-saver', 1)` + `win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })` ([Electron BrowserWindow docs](https://www.electronjs.org/docs/latest/api/browser-window); CONFIRMED these options exist; `skipTransformProcessType` avoids the Dock hiding/flash).
- REPORTED bug: that combination does not show over another app's full-screen Space until the user clicks/moves the window ([electron#36364](https://github.com/electron/electron/issues/36364), Electron 20/21, macOS 13; closed "not planned" by stale bot). Two 2026 downstream commits mention switching to `type: 'panel'` (NSPanel) for full-screen Space visibility, results not shown: UNCONFIRMED that it works.
- REPORTED workaround recipe ([diktat PR #2](https://github.com/jannesrudnick/diktat/pull/2), explicitly NOT tested on macOS by the author): `fullscreenable: false` (default sets FullScreenPrimary which conflicts with FullScreenAuxiliary), re-apply `visibleOnFullScreen` and `setAlwaysOnTop(..., 'screen-saver', 1)` before every `showInactive()` because macOS drops them after hide/show.
- Camera: same `getUserMedia`; needs `NSCameraUsageDescription` in the packaged app's Info.plist (and the camera entitlement if signed/hardened). In `electron .` dev runs the camera permission is attributed to Electron.app / the terminal: UNCONFIRMED how it prompts.
- Throttling: `webPreferences.backgroundThrottling: false` (default true; also affects Page Visibility API) (Electron docs, CONFIRMED). Whether rVFC fires in a window that macOS reports as occluded: UNCONFIRMED, test.
- Resizing: `setMinimumSize`, `setAspectRatio` (optional), user drag-resize with `resizable: true`; CONFIRMED in docs. A 120x60 window is fine (no Chrome-style clamp).

**Tauri 2** (WKWebView):
- Plain `alwaysOnTop` does not stay above full-screen apps (REPORTED: tauri issues #9556, #9557, Tauri 1.6.2; status not read).
- [tauri-nspanel](https://github.com/ahkohd/tauri-nspanel) (v2.1 branch, 427 stars) converts a webview window to an NSPanel, `PanelLevel::Floating`, collection behaviour configurable (README page I read did not list the exact flags: UNCONFIRMED).
- Camera in WKWebView: needs `NSCameraUsageDescription` embedded (dev builds too: `src-tauri/Info.plist`), possible double permission prompt on macOS 14 (REPORTED, wry issue). MediaPipe wasm/WebGL and `requestVideoFrameCallback` in WKWebView: UNCONFIRMED; the app is only validated in Chrome (CLAUDE.md says Chrome-only for Bluetooth, WebKit loaded the models in headless tests).
- Needs a Rust toolchain; more risk than Electron for the same result.

**Apple recipe for the panel itself** (Apple forum, REPORTED, macOS 26, anecdotal): `NSPanel` with `.nonactivatingPanel`, app activation policy `.accessory`, level at/above floating, collectionBehavior `.canJoinAllSpaces` + `.fullScreenAuxiliary` (+ `.stationary`). A forum reply says `canJoinAllApplications` is the right flag for spanning other apps' Spaces (REPORTED, unverified). Another macOS 26 report says overlay windows that cover the whole screen can block system interaction; irrelevant to a small chip.

### C. Lighter alternatives
| Option | Full-screen Spaces | Notes |
|---|---|---|
| Menu-bar text (SwiftBar/xbar/own helper) | NO in practice: menu bar auto-hides in native full screen ([MacRumors](https://www.macrumors.com/how-to/make-menu-bar-visible-full-screen-mode)); only visible when the pointer touches the top edge. Setting "always show menu bar in full screen" exists (System Settings > Control Center) so it is possible if the user accepts it. Per-app `AppleMenuBarVisibleInFullscreen` default exists (ZenBar mentions it). No SwiftBar-specific source found. |
| Float (paid Mac browser, free tier 1 window, Pro $9.99) | Claims to stay above full-screen apps and all Spaces via the system-UI window layer ([float.codes](https://www.float.codes/)). Can show any web page. Camera/getUserMedia not mentioned: UNCONFIRMED. Idea: AeroCam stays in Chrome, Float shows a `localhost` "numbers only" page. Needs a relay (BroadcastChannel does not cross browsers; the Vite dev server could host a tiny WebSocket/SSE endpoint, which the CSP `connect-src 'self'` allows). Chrome tab still needs to be kept alive (see PiP below). |
| Own tiny Swift NSPanel app showing numbers from localhost | Works over full-screen Spaces by the Apple recipe above. REPORTED-level evidence only. Effort: new Swift project (the repo has a `write-swift` skill), signing for local use. |
| Sound-only cues | Works everywhere, nothing to see. Already in app (beeps, optional voice, off by default). Cheap add: a spoken "in position 85 percent" every N minutes. Needs the pipeline alive. |
| Phone/iPad second screen on LAN | Works over everything (separate device). Privacy OK if only numbers (~100 bytes/s) cross the network, never video. Needs a relay server (Vite middleware or tiny Node script), HTTP on the local network (iPad Safari can show a plain http page; no camera needed on the iPad). Wi-Fi only; the user must glance away from the TV. |
| Rouvy/Zwift-style overlay apps | Nothing found about Rouvy desktop exposing an overlay/plugin API, or whether its full screen is native Space-based: UNCONFIRMED. Ask: is Rouvy's full screen a green-button Space or borderless? (If borderless/windowed-fullscreen, a normal always-on-top window or Document PiP may already work.) |

### Keeping the camera pipeline alive (applies to every option except Electron-with-throttling-off)
`watchVideoFrames` in `src/camera/videoFrames.ts` uses `requestVideoFrameCallback`, which does not fire in hidden tabs; the fallback `requestAnimationFrame` poll stops too. `ScreenWakeLock` only re-acquires on visible. The session recorder uses `performance.now()` (wall clock) and 1 Hz rows, so a stalled pipeline leaves gaps rather than wrong time. Open Document PiP keeps the opener alive (earlier test, relayed). If a tab is occluded by a native full-screen app of another Space, Chrome's occlusion tracking may also mark it hidden: UNCONFIRMED, the same test covers it.

## 2. Comparison table

| Option | Over macOS full-screen Spaces (other app)? | Keeps camera running in background? | Effort for this codebase | User steps |
|---|---|---|---|---|
| 1. Chrome Document PiP | Probably no (REPORTED for video PiP; Document PiP untested). Yes over windowed apps and over Chrome's own full screen (UNCONFIRMED). | Yes while PiP open (earlier test). | Small, ~1 day: open PiP, move HUD numbers into it via React portal, copy styles, auto-PiP handler. | Click "Pop out" once per session (or tab-switch auto-open). Chrome only. |
| 2. Electron shell + panel window | Probably yes with `type:'panel'` + screen-saver level + visibleOnFullScreen (evidence mixed, UNCONFIRMED on current macOS). | Yes with `backgroundThrottling:false`, UNCONFIRMED for occluded windows. | Medium, 3-5 days: Electron main process (~100 lines), preload/IPC for the 3 numbers, packaging, camera plist, replace Vite dev flow; app code almost unchanged. | Install/run one app, grant camera once. |
| 3. Tauri + nspanel | Probably yes (same NSPanel route). | WKWebView throttling and rVFC UNCONFIRMED. | Medium-large: Rust, plugin, WebKit compatibility risk. | Same as 2. |
| 4. Chrome + native Swift panel (numbers over localhost WebSocket) | Yes by Apple recipe (REPORTED). | Needs Chrome tab alive, so still needs PiP open or a visible window. | Medium-large: Swift app + relay + PiP anyway. | Two things running. |
| 5. Chrome + Float showing a localhost widget page | Float claims yes (vendor claim). | Same as 4. | Small-medium: relay + widget route; Float is $0 (1 window). | Install Float, keep Chrome tab alive. |
| 6. Menu-bar text | No unless the user turns on "always show menu bar" in full screen. | Same limit. | Small but extra helper. | Change a system setting. |
| 7. Sound-only | Yes (nothing to show). | Same limit. | Tiny. | none |
| 8. iPad/phone second screen | Yes (other device). | Same limit (laptop must keep the tab alive). | Medium: relay server + a widget page. | Open a URL on the iPad. |

## 3. Recommendation

**Primary (test first, build only if the test passes): Chrome Document PiP**, because it is cheapest and also fixes the hidden-tab stall. **Decision gate:** run the tests in section 6 over the user's real Rouvy/Netflix setups. If the PiP chip is visible over them: ship it. If not (expected for apps in their own native full-screen Space): **fallback = Electron shell with a second small panel window** (options: Electron over Tauri because the Chromium runtime keeps every existing behaviour: MediaPipe GPU, rVFC, IndexedDB, CSP).

Why not skip straight to Electron: all evidence of Electron overlays working over other apps' full screen is REPORTED/anecdotal, and the most direct Electron issue (#36364) is an unresolved failure. Both the PiP and the Electron route need the same on-device test, and PiP costs a day. Why not the others: 4/5/8 still depend on Chrome keeping the pipeline alive.

## 4. Technical approach

### 4.1 Document PiP (primary)
1. Widget component `WidgetChip` (pure presentational): props `{ inPositionPct, inPositionS, totalS, runS?, bestRunS?, state }`.
2. Open: button in the dock, `documentPictureInPicture.requestWindow({ width: 240, height: 120, disallowReturnToOpener: true, preferInitialWindowPlacement: false })` inside the click handler. Feature-detect `'documentPictureInPicture' in window`.
3. Render with `createPortal(<WidgetChip/>, pip.document.body)`; copy `<style>`/`<link rel=stylesheet>` (including bundled Space Grotesk / DM Sans from `@fontsource-variable`, no web fetch, CSP-safe) into `pip.document.head`. Remember the CSP in `vite.config.ts` applies to the PiP document too (inherits opener).
4. Listen `pip.addEventListener('pagehide', ...)` to unmount; `documentPictureInPicture.addEventListener('enter', ...)`.
5. Auto-open: `navigator.mediaSession.setActionHandler('enterpictureinpicture', () => openPip())` (only runs when camera capture is active and user switched tabs). Test whether it also fires when switching to another app.
6. Keep alive: do NOT rely on `visibilitychange`; the frame loop already restarts via rVFC when visible. While PiP is open, test that `watchVideoFrames` still ticks. Fallback if not: drive the frame loop from `setInterval` + `video.requestVideoFrameCallback` on the video element moved into the PiP document (not needed per the relayed test).
7. Data flow: the existing training/hold tracker output already feeds the HUD in `src/ui/App.tsx`; add a 1 Hz selector for the three numbers so the chip rerenders at 1 Hz, not per frame.

### 4.2 Electron fallback
- Two windows, one process: main window (the current app, loads the Vite build or dev URL, `webPreferences: { backgroundThrottling: false, contextIsolation: true }`), and `widget` window:
  ```
  new BrowserWindow({ width: 240, height: 120, minWidth: 100, minHeight: 50,
    frame: false, transparent: true, hasShadow: false, resizable: true,
    alwaysOnTop: true, fullscreenable: false, skipTaskbar: true,
    type: 'panel',            // NSPanel on macOS (UNCONFIRMED it is documented/works; test both with and without)
    show: false, webPreferences: { backgroundThrottling: false, preload } })
  w.setAlwaysOnTop(true, 'screen-saver', 1)
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  w.showInactive()           // re-apply the two calls before every showInactive()
  ```
- App as accessory (`app.dock.hide()` / `LSUIElement`) may be needed so the main app's activation does not pull the user out of the other app's Space (REPORTED by Apple forum). If the Dock icon is wanted, show the main window explicitly.
- Numbers: main renderer -> preload `ipcRenderer.send('widget:update', {...})` at 1 Hz -> main process -> widget renderer. Widget renders the same `WidgetChip` at route `/widget`. No video leaves the machine (same as now).
- Camera: stays in the main window renderer (existing pipeline). If the occluded main window starves frames despite `backgroundThrottling:false`, move a hidden `video` + pipeline into the widget window (it is always visible) instead: more refactoring, only if the test demands it.
- Packaging: `NSCameraUsageDescription` in Info.plist (electron-builder `extendInfo`), ad-hoc/local signing is enough for the user's own Mac.
- Click-through when not hovered: `win.setIgnoreMouseEvents(true, { forward: true })` toggled on hover; optional.

## 5. Widget layout spec

Content (priority order), one component, three container-width tiers. Use `container-type: size` on the root (needs both width and height for the fit logic) and `cqi`/`cqmin` units ([MDN container queries](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_containment/Container_queries); `cq*` units are relative to the nearest container, fall back to small viewport units if none). Container queries are Baseline since 2023 (my knowledge; the MDN page text I read did not state it).

| Container width | Shows | Sizes |
|---|---|---|
| < 150 px (chip, e.g. 120x60) | `85%` only, zone-coloured text/dot | % font `clamp(22px, 38cqh, 64px)`; no labels |
| 150-259 px | `85%` + `23:10 / 30:00` | % `clamp(28px, 28cqmin, 120px)`; time line `clamp(12px, 8cqmin, 36px)` tabular-nums |
| 260-399 px | + a thin progress bar (position time / total) | bar height `2cqmin`; label "IN POSITION" small caps `clamp(10px, 4cqmin, 16px)` |
| >= 400 px | + "Run 4:12 | best 11:30" | run line `clamp(12px, 5cqmin, 28px)`; best run dimmer |

Rules:
- Single source of truth for font size: `cqmin` (smaller of width/height) so very wide or very tall resizes never overflow; text uses `line-height: 1`, `font-variant-numeric: tabular-nums`, `white-space: nowrap`, no wrapping.
- Zone colour on the % only (green on target, amber, red), dark glass background (Graphite cyan tokens from CLAUDE.md 7r: base `#2A2F3D`, accent `#00F2FF`); green stays reserved for on target. Contrast >= 4.5:1.
- States: no session = "Not riding" muted; paused/out of view = grey %; stale data (> 3 s without update) dims and shows a small dot. No animation except opacity (respect reduced motion).
- Legibility at 2 m (my estimate, not a source): a common rule of thumb is roughly 1 mm of character height per 1 m viewing distance for glance reading plus a margin, so a comfortable 2 m reading wants about 10 mm cap height. On a MacBook Air screen (~5 logical px per mm, my estimate) that is about 50 px cap height, i.e. a ~70 px font. So: the 120x60 chip is a glance-only size (about 1 m); the % reaches ~70 px at a 250 px-wide widget. Verify on the real screen.
- Time format `m:ss` below one hour, `h:mm:ss` above; "in position" = green + yellow time (not red), per brief.

## 6. Tests needed on the user's Mac (in this order)

1. Open Document PiP (a 30-line test page, or a debug button) with Chrome. Put each of these in front and see if the PiP is visible: (a) Netflix in Chrome native full screen (green button or F); (b) Netflix macOS app / Safari native full screen; (c) Rouvy desktop app in its full-screen mode; (d) Rouvy windowed. Record per case. Also note if the PiP appears only after clicking/hovering.
2. Smallest size Chrome allows: request 120x60, read `pip.innerWidth/innerHeight`; drag-resize to the minimum.
3. Auto-PiP: with camera running, switch to another tab; to another app; to a full-screen app Space. Which triggers it?
4. Frame rate of `watchVideoFrames` (processed fps readout) while the AeroCam tab is occluded behind a native full-screen app, with PiP open vs closed; also with Chrome minimised.
5. Is Rouvy's "full screen" a native Space (green button, swipe-able) or borderless? Same for Netflix app.
6. If 1 fails: a 20-line Electron test (`type:'panel'` vs plain, screen-saver level, visibleOnFullScreen, fullscreenable false) over the same apps; plus `backgroundThrottling:false` camera fps when occluded.
7. Optional: Float with a localhost page over the same apps; "show menu bar in full screen" setting for the menu-bar idea.

## 7. Open questions
- Does Document PiP (not video PiP) get FullScreenAuxiliary/panel treatment on current Chrome for macOS? No source found.
- Chrome's actual Document PiP minimum size.
- Does auto-PiP (Chrome 120) also fire on app switch, not just tab switch?
- Does an occluded (not hidden) Chrome window stop rVFC when the front app is another app's full-screen Space?
- Is `type: 'panel'` still supported and effective in current Electron on macOS 26 (Tahoe)? Docs page I read was truncated before the `type` option.
- Any 2025-2026 macOS change to Spaces/overlay behaviour (one forum report of system-interaction blocking by full-screen overlays on later macOS 26 builds, not relevant to a small panel).
- Rouvy: any official overlay/plugin API (none found).

## Sources
- https://developer.chrome.com/docs/web-platform/document-picture-in-picture
- https://developer.chrome.com/blog/automatic-picture-in-picture
- https://wicg.github.io/document-picture-in-picture
- https://developer.mozilla.org/en-US/docs/Web/API/DocumentPictureInPicture/requestWindow
- https://imasters.com/front-end/document-picture-in-picture-api-arrives-in-firefox-151
- https://github.com/mantrakp04/ardia/issues/386
- https://www.sigma.me/posts/full-float-pip-picture-in-picture-above-fullscreen-mac.html
- https://github.com/electron/electron/issues/36364
- https://github.com/electron/electron/pull/21706
- https://github.com/jannesrudnick/diktat/pull/2
- https://www.electronjs.org/docs/latest/api/browser-window
- https://github.com/ahkohd/tauri-nspanel
- https://developer.apple.com/forums/thread/826308 (and /808713, not fetched, 429)
- https://www.float.codes/
- https://www.macrumors.com/how-to/make-menu-bar-visible-full-screen-mode
- https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_containment/Container_queries
- https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API
