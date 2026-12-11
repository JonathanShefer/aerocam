// AeroCam mini window: a small native panel that stays on top of every app, full screen included.
// It reads the three ride numbers from the AeroCam page's own local server
// (http://localhost:<port>/__aerocam/widget). Numbers only; nothing leaves the computer.
// Build: npm run mini (tools/mini/build.sh makes "AeroCam Mini.app" and registers aerocam-mini://).
import AppKit

let port = CommandLine.arguments.dropFirst().first ?? "5173"
let url = URL(string: "http://localhost:\(port)/__aerocam/widget")!

struct View: Decodable { let state: String?; let percent: String?; let time: String?; let run: String?; let best: String? }
struct Reply: Decodable { let ageMs: Double?; let view: View }

final class Panel: NSPanel {
  override var canBecomeKey: Bool { true }
}

final class Mini: NSObject, NSApplicationDelegate, NSWindowDelegate {
  let panel = Panel(contentRect: NSRect(x: 0, y: 0, width: 260, height: 130),
                    styleMask: [.borderless, .nonactivatingPanel, .resizable], backing: .buffered, defer: false)
  let percent = NSTextField(labelWithString: "--")
  let time = NSTextField(labelWithString: "Open AeroCam")
  let run = NSTextField(labelWithString: "")
  var state = "idle"

  func applicationDidFinishLaunching(_ note: Notification) {
    panel.level = .screenSaver
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    panel.isFloatingPanel = true
    panel.hidesOnDeactivate = false
    panel.isMovableByWindowBackground = true
    panel.backgroundColor = .clear
    panel.isOpaque = false
    panel.hasShadow = true
    panel.minSize = NSSize(width: 110, height: 55)
    panel.delegate = self

    let box = NSView()
    box.wantsLayer = true
    box.layer?.backgroundColor = NSColor(red: 0x2A / 255, green: 0x2F / 255, blue: 0x3D / 255, alpha: 0.94).cgColor
    box.layer?.cornerRadius = 16
    box.layer?.borderWidth = 1
    box.layer?.borderColor = NSColor(white: 1, alpha: 0.12).cgColor
    panel.contentView = box
    for label in [percent, time, run] {
      label.alignment = .center
      label.lineBreakMode = .byClipping
      box.addSubview(label)
    }
    let menu = NSMenu()
    menu.addItem(NSMenuItem(title: "Quit AeroCam mini", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
    box.menu = menu

    if let screen = NSScreen.main?.visibleFrame {
      panel.setFrameOrigin(NSPoint(x: screen.maxX - 280, y: screen.maxY - 150))
    }
    layout()
    panel.orderFrontRegardless()
    Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.poll() }
    poll()
  }

  func windowDidResize(_ note: Notification) { layout() }

  /// Sizes follow the window: the % takes most of the height; small windows drop the lower lines.
  func layout() {
    let size = panel.contentView!.bounds.size
    let w = size.width, h = size.height
    let showRun = h >= 110 && !run.stringValue.isEmpty
    let showTime = h >= 70 && w >= 150
    let pctSize = min(h * (showRun ? 0.46 : showTime ? 0.56 : 0.72), w * (showTime ? 0.3 : 0.36))
    percent.font = NSFont.monospacedDigitSystemFont(ofSize: pctSize, weight: .bold)
    time.font = NSFont.monospacedDigitSystemFont(ofSize: pctSize * 0.32, weight: .semibold)
    run.font = NSFont.systemFont(ofSize: pctSize * 0.21, weight: .medium)
    time.isHidden = !showTime
    run.isHidden = !showRun
    let lines: [NSTextField] = [percent] + (showTime ? [time] : []) + (showRun ? [run] : [])
    let heights = lines.map { ceil($0.font!.ascender - $0.font!.descender) }
    let gap = pctSize * 0.06
    var y = (h + heights.reduce(0, +) + gap * CGFloat(lines.count - 1)) / 2
    for (label, lh) in zip(lines, heights) {
      y -= lh
      label.frame = NSRect(x: 4, y: y, width: w - 8, height: lh)
      y -= gap
    }
  }

  func colour(_ s: String) -> NSColor {
    switch s {
    case "green": return NSColor(red: 0.29, green: 0.87, blue: 0.5, alpha: 1)
    case "yellow": return NSColor(red: 0.98, green: 0.8, blue: 0.08, alpha: 1)
    case "red": return NSColor(red: 0.97, green: 0.44, blue: 0.44, alpha: 1)
    default: return NSColor(red: 0.68, green: 0.71, blue: 0.77, alpha: 1)
    }
  }

  func show(_ v: View?, stale: Bool) {
    percent.stringValue = v?.percent ?? "--"
    let idle = v?.state == nil || v?.state == "idle"
    time.stringValue = stale ? "Open AeroCam in Chrome" : idle ? "Start a ride" : (v?.time ?? "")
    if let r = v?.run, !r.isEmpty, !stale { run.stringValue = "Run \(r) · best \(v?.best ?? "")" } else { run.stringValue = "" }
    percent.textColor = colour(stale ? "idle" : (v?.state ?? "idle"))
    time.textColor = .white
    run.textColor = NSColor(white: 0.75, alpha: 1)
    layout()
  }

  func poll() {
    URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
      let reply = data.flatMap { try? JSONDecoder().decode(Reply.self, from: $0) }
      let stale = reply?.ageMs == nil || (reply?.ageMs ?? 0) > 4000
      DispatchQueue.main.async { self?.show(reply?.view, stale: stale) }
    }.resume()
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let mini = Mini()
app.delegate = mini
app.run()
