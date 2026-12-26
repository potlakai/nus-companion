// Pip's eyes on a Mac: the words in a picture, and which window is in front. It only reads.
//
// The Mac twin of the reading half of companion/src/win/probe.ps1, speaking the same wire format
// as nus-hands: JSON lines in on stdin, JSON lines out, {"ev":"ready"} first. It is a separate
// program from nus-hands on purpose: this one has no code that clicks, types or moves anything, and
// it never asks for Accessibility. The app starts it when Just Click is on and ends it on Off,
// Pause and Quit (companion/index.js startEyes, stopEyes).
//
//   {"id":1,"op":"ping"}
//   {"id":2,"op":"fg","ignorePid":123}          the front app and its top window, in macOS points
//   {"id":3,"op":"ocr","path":"/x.jpg"}         -> text
//   {"id":4,"op":"ocr","path":"/x.jpg","words":true}
//        -> width, height, words: one "x y w h word" row per word in the picture's own pixels, a
//           blank row between lines (the format of ocr.ps1 -Words, read by guide/marks.js)
//   {"id":5,"op":"ocr.warm"}                    loads the text reader before the first problem
//   {"id":6,"op":"watch.start"} / {"op":"watch.stop"}
//        -> {"ev":"click"} and {"ev":"scroll"}: that one happened, never where. Only while homework
//           mode is on. Keys are not watched at all.
//
// Reading is Apple's Vision framework, on this Mac: no picture and no word leaves the computer here.
// Window titles need the Screen Recording permission the screenshot itself needs; nothing else does.
import Foundation
import AppKit
import ImageIO
import Vision

// `nus-eyes --screen-access`: is Just Click's Screen Recording switch on, right now? Prints on or off
// and ends; it looks at nothing and never asks. A running app keeps the answer it started with, so
// the setup card asks a fresh process (companion/index.js macScreenLook).
if CommandLine.arguments.contains("--screen-access") {
  print(CGPreflightScreenCaptureAccess() ? "on" : "off")
  exit(0)
}

let EYES_VERSION = 1
let helperPid = Int(getpid())
let WATCH_SECONDS = 0.12

// Answers come from two threads (reading is slow and must not hold up "which window"), one line at a time.
let outLock = NSLock()
func emit(_ obj: [String: Any]) {
  var line = Data("{\"error\":\"unencodable reply\"}".utf8)
  if JSONSerialization.isValidJSONObject(obj), let data = try? JSONSerialization.data(withJSONObject: obj, options: []) { line = data }
  line.append(0x0A)
  outLock.lock()
  FileHandle.standardOutput.write(line)
  outLock.unlock()
}
func int(_ v: Any?) -> Int? { return (v as? NSNumber)?.intValue }
func str(_ v: Any?) -> String { return (v as? String) ?? "" }
func rectDict(_ r: CGRect) -> [String: Any] {
  func i(_ v: CGFloat) -> Int { return v.isFinite ? Int(v.rounded()) : 0 }
  return ["x": i(r.origin.x), "y": i(r.origin.y), "w": i(r.size.width), "h": i(r.size.height)]
}

// -------- the front window --------
struct Win { let num: Int; let pid: Int; let title: String; let owner: String; let rect: CGRect }
// Normal windows on screen, front to back (layer 0: no menu bar, Dock, or Pip's own overlay).
func windows() -> [Win] {
  let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else { return [] }
  var out: [Win] = []
  for w in list {
    if ((w[kCGWindowLayer as String] as? NSNumber)?.intValue ?? -1) != 0 { continue }
    let alpha = (w[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1
    var rect = CGRect.zero
    if let b = w[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b as CFDictionary) { rect = r }
    if alpha <= 0.01 || rect.size.width < 40 || rect.size.height < 40 { continue }
    out.append(Win(
      num: (w[kCGWindowNumber as String] as? NSNumber)?.intValue ?? 0,
      pid: (w[kCGWindowOwnerPID as String] as? NSNumber)?.intValue ?? 0,
      title: (w[kCGWindowName as String] as? String) ?? "",
      owner: (w[kCGWindowOwnerName as String] as? String) ?? "",
      rect: rect))
  }
  return out
}
func opFg(_ req: [String: Any]) -> [String: Any] {
  let ignore = int(req["ignorePid"]) ?? -1
  let wins = windows()
  var pid = Int(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0)
  // Just Click itself in front (Pip took a click): the app the person was in is the next window down.
  if pid == 0 || pid == ignore || pid == helperPid { pid = wins.first(where: { $0.pid != ignore && $0.pid != helperPid })?.pid ?? 0 }
  if pid == 0 { return ["ok": false, "hwnd": 0] }
  let app = NSRunningApplication(processIdentifier: pid_t(pid))
  let w = wins.first(where: { $0.pid == pid })
  let name = app?.localizedName ?? w?.owner ?? ""
  let title = w?.title ?? ""
  var out: [String: Any] = [
    "ok": true, "pid": pid, "process": name, "bundleId": app?.bundleIdentifier ?? "", "hwnd": w?.num ?? 0,
    "title": title.isEmpty ? name : title, "titleKnown": !title.isEmpty,
  ]
  if let w = w { out["rect"] = rectDict(w.rect) }
  return out
}

// -------- the words in a picture --------
struct EyesError: Error { let message: String }
func newRequest() -> VNRecognizeTextRequest {
  let req = VNRecognizeTextRequest()
  req.recognitionLevel = .accurate
  // Correction turns homework into prose: "x = 9" and "3x" are not words in any dictionary.
  req.usesLanguageCorrection = false
  req.recognitionLanguages = Languages.wanted
  return req
}
// The person's own languages that Vision can read, and English. Worked out at the first read.
enum Languages { static let wanted: [String] = {
  let probe = VNRecognizeTextRequest()
  probe.recognitionLevel = .accurate
  let can = (try? probe.supportedRecognitionLanguages()) ?? []
  var out: [String] = []
  for want in Locale.preferredLanguages {
    let base = want.split(separator: "-").first.map(String.init) ?? want
    if let hit = can.first(where: { $0 == want }) ?? can.first(where: { $0.hasPrefix(base + "-") }), !out.contains(hit) { out.append(hit) }
  }
  if !out.contains(where: { $0.hasPrefix("en") }) { out.append("en-US") }
  return out
}() }
func readLines(_ path: String) throws -> (lines: [VNRecognizedText], boxes: [CGRect], width: Int, height: Int) {
  let url = URL(fileURLWithPath: path) as CFURL
  guard let src = CGImageSourceCreateWithURL(url, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { throw EyesError(message: "could not open the picture") }
  let req = newRequest()
  try VNImageRequestHandler(cgImage: img, options: [:]).perform([req])
  var lines: [VNRecognizedText] = []
  var boxes: [CGRect] = []
  for seen in req.results ?? [] {
    guard let best = seen.topCandidates(1).first else { continue }
    lines.append(best)
    boxes.append(seen.boundingBox)
  }
  return (lines, boxes, img.width, img.height)
}
// Each word of a line with its place, as fractions of the picture from the bottom left (Vision's way).
func wordsOf(_ line: VNRecognizedText, _ box: CGRect) -> [(String, CGRect)] {
  let s = line.string
  var out: [(String, CGRect)] = []
  var from = s.startIndex
  while from < s.endIndex {
    if s[from].isWhitespace { from = s.index(after: from); continue }
    var to = from
    while to < s.endIndex && !s[to].isWhitespace { to = s.index(after: to) }
    var r = CGRect.zero
    if let seen = try? line.boundingBox(for: from..<to) { r = seen.boundingBox }
    // No box for the word, or the whole line's box for one word of several: its share of the line.
    let whole = from == s.startIndex && to == s.endIndex
    if r.width <= 0 || r.height <= 0 || (!whole && r.width >= box.width * 0.98) {
      let n = CGFloat(max(1, s.count))
      let a = CGFloat(s.distance(from: s.startIndex, to: from)), b = CGFloat(s.distance(from: s.startIndex, to: to))
      r = CGRect(x: box.minX + box.width * a / n, y: box.minY, width: box.width * (b - a) / n, height: box.height)
    }
    out.append((String(s[from..<to]), r))
    from = to
  }
  return out
}
func fixed(_ v: CGFloat) -> String { return String(format: "%.1f", locale: Locale(identifier: "en_US_POSIX"), Double(v)) }
func opOcr(_ req: [String: Any]) -> [String: Any] {
  do {
    let read = try readLines(str(req["path"]))
    if (req["words"] as? Bool) != true { return ["ok": true, "text": read.lines.map { $0.string }.joined(separator: "\n")] }
    let w = CGFloat(read.width), h = CGFloat(read.height)
    var rows = ""
    // How sure Vision is of each line, 0 to 1, in the same order as the lines.
    var sure: [Double] = []
    for (i, line) in read.lines.enumerated() {
      for (word, r) in wordsOf(line, read.boxes[i]) {
        rows += fixed(r.minX * w) + " " + fixed((1 - r.maxY) * h) + " " + fixed(r.width * w) + " " + fixed(r.height * h) + " " + word + "\n"
      }
      sure.append(Double(line.confidence))
      rows += "\n"
    }
    return ["ok": true, "sure": sure, "width": read.width, "height": read.height, "words": rows]
  } catch let e as EyesError {
    return ["error": e.message]
  } catch {
    return ["error": "could not read the picture: " + error.localizedDescription]
  }
}
// The first read loads Vision's model. A small blank picture does that ahead of time.
func opWarm() -> [String: Any] {
  let space = CGColorSpaceCreateDeviceRGB()
  guard let ctx = CGContext(data: nil, width: 64, height: 64, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue), let img = ctx.makeImage() else { return ["ok": false] }
  do { try VNImageRequestHandler(cgImage: img, options: [:]).perform([newRequest()]) } catch { return ["ok": false] }
  return ["ok": true]
}

// -------- "something was clicked or scrolled" --------
// macOS keeps a running count of clicks and scrolls. Comparing two counts says that one happened,
// with no event tap and nothing about where or on what.
var watchTimer: Timer? = nil
var lastClicks: UInt32 = 0
var lastScrolls: UInt32 = 0
func count(_ t: CGEventType) -> UInt32 { return CGEventSource.counterForEventType(.combinedSessionState, eventType: t) }
func watchStop() { watchTimer?.invalidate(); watchTimer = nil }
func watchStart() {
  watchStop()
  lastClicks = count(.leftMouseUp)
  lastScrolls = count(.scrollWheel)
  let t = Timer(timeInterval: WATCH_SECONDS, repeats: true) { _ in
    let c = count(.leftMouseUp), s = count(.scrollWheel)
    if c != lastClicks { lastClicks = c; emit(["ev": "click"]) }
    if s != lastScrolls { lastScrolls = s; emit(["ev": "scroll"]) }
  }
  RunLoop.main.add(t, forMode: .common)
  watchTimer = t
}

// -------- requests --------
let ocrQueue = DispatchQueue(label: "eyes.ocr", qos: .userInitiated)
func answer(_ req: [String: Any], _ res: [String: Any]) {
  var out = res
  if let id = req["id"] { out["id"] = id }
  emit(out)
}
func handle(_ req: [String: Any]) {
  switch str(req["op"]) {
  case "ping": answer(req, ["ok": true, "pid": helperPid, "v": EYES_VERSION, "os": ProcessInfo.processInfo.operatingSystemVersionString])
  case "fg": answer(req, opFg(req))
  case "ocr": ocrQueue.async { autoreleasepool { answer(req, opOcr(req)) } }
  case "ocr.warm": ocrQueue.async { autoreleasepool { answer(req, opWarm()) } }
  case "watch.start": watchStart(); answer(req, ["ok": true])
  case "watch.stop": watchStop(); answer(req, ["ok": true])
  default: answer(req, ["error": "unknown op " + str(req["op"])])
  }
}

// stdin is read on its own thread; requests start on the main thread, in order, while the main run
// loop delivers macOS's notifications. The helper ends when the app closes its stdin.
let reader = Thread {
  while let line = readLine(strippingNewline: true) {
    if line.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
    guard let obj = try? JSONSerialization.jsonObject(with: Data(line.utf8), options: []), let req = obj as? [String: Any] else { emit(["error": "not a JSON object"]); continue }
    DispatchQueue.main.sync { handle(req) }
  }
  // Closed: finish a read already under way, so its answer is not cut in half, then end.
  ocrQueue.sync {}
  exit(0)
}
reader.start()
emit(["ev": "ready", "pid": helperPid, "v": EYES_VERSION])
// A timer keeps the run loop from returning at once for want of a source.
let keepAlive = Timer(timeInterval: 3600, repeats: true) { _ in }
RunLoop.main.add(keepAlive, forMode: .default)
RunLoop.main.run()
