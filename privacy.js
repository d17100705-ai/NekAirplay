// Privacy mode: a blurred cover placed exactly over UxPlay's video window, and nowhere else.
//
// UxPlay draws the mirrored screen in its own window, so the blur cannot be done inside this
// app's page. Instead a frameless, click-through, never-focused window follows UxPlay's window
// (moves, resizes, fullscreen) and blurs what is behind it. It sits directly above UxPlay's window
// in the window stack, not above everything, so your own windows are never covered.
//
// A small hidden PowerShell process (same idea as volume.js) does the Windows-specific parts:
// finding UxPlay's window, stacking the cover right above it, and switching on the blur.
const { BrowserWindow, screen, app, nativeImage } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const POLL_MS = 50;          // how often the cover is re-aligned while privacy mode is on
const HIDE_AFTER_MS = 800;   // hide only if UxPlay's window has really been gone this long
const MAX_HELPER_STARTS = 3;
const BLUR_TINT = '0x66141A16'; // acrylic tint as AABBGGRR (alpha 0x66): raise alpha for darker

const CSHARP = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public class WinRect {
  delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);

  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct ACCENT { public int State, Flags, Color, AnimationId; }
  [StructLayout(LayoutKind.Sequential)] struct WCAD { public int Attribute; public IntPtr Data; public int SizeOfData; }

  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern int SetWindowCompositionAttribute(IntPtr h, ref WCAD data);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")] static extern IntPtr SendMessageTimeoutText(IntPtr h, uint msg, IntPtr w, string l, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")] static extern IntPtr SendMessageTimeoutPtr(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadImage(IntPtr inst, string name, uint type, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] static extern IntPtr SetParent(IntPtr child, IntPtr parent);
  [DllImport("user32.dll")] static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int index, int value);

  const uint NOSIZE_NOMOVE_NOACTIVATE = 0x0001 | 0x0002 | 0x0010;
  static HashSet<uint> pids = new HashSet<uint>();
  static Stopwatch age = Stopwatch.StartNew();

  // Report real pixels, not DPI-scaled ones; the app converts them to its own units.
  public static void Init() { SetProcessDPIAware(); }

  // names: comma-separated process names, for example "uxplay,scrcpy"
  static void RefreshPids(string names) {
    if (pids.Count > 0 && age.ElapsedMilliseconds < 1000) return;
    pids = new HashSet<uint>();
    foreach (string name in names.Split(',')) {
      foreach (Process p in Process.GetProcessesByName(name)) { pids.Add((uint)p.Id); p.Dispose(); }
    }
    age.Restart();
  }

  static bool IsTopmost(IntPtr h) { return (GetWindowLong(h, -20) & 0x8) != 0; }

  // Put the cover directly above the target in the window stack (not above everything).
  static void Stack(IntPtr overlay, IntPtr target) {
    bool targetTop = IsTopmost(target);
    if (targetTop != IsTopmost(overlay)) {
      SetWindowPos(overlay, targetTop ? new IntPtr(-1) : new IntPtr(-2), 0, 0, 0, 0, NOSIZE_NOMOVE_NOACTIVATE);
    }
    IntPtr above = GetWindow(target, 3); // GW_HWNDPREV
    if (above == overlay) return;
    if (above == IntPtr.Zero) {
      SetWindowPos(overlay, IntPtr.Zero, 0, 0, 0, 0, NOSIZE_NOMOVE_NOACTIVATE);
    } else if (!targetTop && IsTopmost(above)) {
      SetWindowPos(overlay, new IntPtr(-2), 0, 0, 0, 0, NOSIZE_NOMOVE_NOACTIVATE);
    } else {
      SetWindowPos(overlay, above, 0, 0, 0, 0, NOSIZE_NOMOVE_NOACTIVATE);
    }
  }

  static IntPtr iconSmall = IntPtr.Zero, iconBig = IntPtr.Zero;
  static string iconFor = "";
  static HashSet<long> iconDone = new HashSet<long>();

  // Give the mirror windows this app's name and logo (UxPlay shows "Direct3D11 renderer" and a
  // default icon, scrcpy its own icon). Safe to call repeatedly: only changes what is not already right.
  public static string Brand(string uxTitle, string androidTitle, string iconPath) {
    Dictionary<uint, string> mine = new Dictionary<uint, string>();
    foreach (Process p in Process.GetProcessesByName("uxplay")) { mine[(uint)p.Id] = uxTitle; p.Dispose(); }
    foreach (Process p in Process.GetProcessesByName("scrcpy")) { mine[(uint)p.Id] = androidTitle; p.Dispose(); }
    if (mine.Count == 0) return "nobrand";
    if (iconPath.Length > 0 && iconPath != iconFor && System.IO.File.Exists(iconPath)) {
      iconSmall = LoadImage(IntPtr.Zero, iconPath, 1, GetSystemMetrics(49), GetSystemMetrics(50), 0x10);
      iconBig = LoadImage(IntPtr.Zero, iconPath, 1, GetSystemMetrics(11), GetSystemMetrics(12), 0x10);
      iconFor = iconPath;
      iconDone.Clear();
    }
    int count = 0;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      string title;
      if (!mine.TryGetValue(pid, out title)) return true;
      StringBuilder sb = new StringBuilder(256);
      GetClassName(h, sb, 256);
      string cls = sb.ToString();
      if (cls == "ConsoleWindowClass" || cls == "PseudoConsoleWindow" || cls == "CASCADIA_HOSTING_WINDOW_CLASS") return true;
      IntPtr res;
      StringBuilder t = new StringBuilder(256);
      GetWindowText(h, t, 256);
      if (t.ToString() != title) SendMessageTimeoutText(h, 0x000C, IntPtr.Zero, title, 2, 500, out res);   // WM_SETTEXT
      if (iconSmall != IntPtr.Zero && !iconDone.Contains(h.ToInt64())) {
        SendMessageTimeoutPtr(h, 0x0080, IntPtr.Zero, iconSmall, 2, 500, out res);                 // WM_SETICON, small
        SendMessageTimeoutPtr(h, 0x0080, new IntPtr(1), iconBig, 2, 500, out res);                 // WM_SETICON, big
        iconDone.Add(h.ToInt64());
      }
      count++;
      return true;
    }, IntPtr.Zero);
    return count > 0 ? "branded" : "nobrand";
  }

  // Make the cover a child window of the mirror window, so it is part of that window's own
  // picture and therefore also appears when the window is shared (Discord window capture etc.).
  static bool Embed(IntPtr overlay, IntPtr target) {
    if (GetParent(overlay) != target) {
      int style = GetWindowLong(overlay, -16);                          // GWL_STYLE
      SetWindowLong(overlay, -16, (style & ~unchecked((int)0x80000000)) | 0x40000000); // popup -> child
      SetParent(overlay, target);
      if (GetParent(overlay) != target) { Detach(overlay); return false; }
    }
    RECT c;
    if (!GetClientRect(target, out c)) return false;
    // HWND_TOP, no activation, show, apply the new frame style
    SetWindowPos(overlay, IntPtr.Zero, 0, 0, c.R - c.L, c.B - c.T, 0x0010 | 0x0040 | 0x0020);
    return true;
  }

  // Back to a normal top-level window (done before the cover is hidden or the mirror window closes).
  public static string Detach(IntPtr overlay) {
    if (overlay == IntPtr.Zero || GetParent(overlay) == IntPtr.Zero) return "detached";
    SetParent(overlay, IntPtr.Zero);
    int style = GetWindowLong(overlay, -16);
    SetWindowLong(overlay, -16, (style & ~0x40000000) | unchecked((int)0x80000000)); // child -> popup
    return "detached";
  }

  // Largest visible, non-minimized window of those processes that is not a console window.
  // Also stacks the cover above it. Returns "rect left top right bottom", "embedded" or "none".
  public static string Find(string processNames, IntPtr overlay, bool embed) {
    RefreshPids(processNames);
    if (pids.Count == 0) return "none";

    long bestArea = 0;
    RECT best = new RECT();
    IntPtr bestWnd = IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (h == overlay || !IsWindowVisible(h) || IsIconic(h)) return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (!pids.Contains(pid)) return true;
      StringBuilder sb = new StringBuilder(256);
      GetClassName(h, sb, 256);
      string cls = sb.ToString();
      if (cls == "ConsoleWindowClass" || cls == "PseudoConsoleWindow" || cls == "CASCADIA_HOSTING_WINDOW_CLASS") return true;
      RECT r;
      if (!GetWindowRect(h, out r)) return true;
      long area = (long)(r.R - r.L) * (r.B - r.T);
      if (area > bestArea) { bestArea = area; best = r; bestWnd = h; }
      return true;
    }, IntPtr.Zero);

    if (bestWnd == IntPtr.Zero) return "none";
    if (embed && overlay != IntPtr.Zero && Embed(overlay, bestWnd)) return "embedded";
    if (overlay != IntPtr.Zero) { Detach(overlay); Stack(overlay, bestWnd); }
    return "rect " + best.L + " " + best.T + " " + best.R + " " + best.B;
  }

  // Switch on the acrylic blur-behind for the cover window (works whether or not it is active).
  public static string Blur(IntPtr hwnd, int tint) {
    ACCENT a = new ACCENT();
    a.State = 4;      // ACCENT_ENABLE_ACRYLICBLURBEHIND
    a.Flags = 0;
    a.Color = tint;
    int size = Marshal.SizeOf(typeof(ACCENT));
    IntPtr p = Marshal.AllocHGlobal(size);
    try {
      Marshal.StructureToPtr(a, p, false);
      WCAD d = new WCAD();
      d.Attribute = 19; // WCA_ACCENT_POLICY
      d.Data = p;
      d.SizeOfData = size;
      return SetWindowCompositionAttribute(hwnd, ref d) != 0 ? "blurok" : "blurerr";
    } finally {
      Marshal.FreeHGlobal(p);
    }
  }
}
`;

const POWERSHELL = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${CSHARP}
'@
[WinRect]::Init()
Write-Output 'ready'
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  $p = $line.Split(' ')
  try {
    if ($line.StartsWith('brand|')) {
      $b = $line.Split('|')
      Write-Output ([WinRect]::Brand($b[1], $b[2], $b[3]))
    } elseif ($p[0] -eq 'q') {
      Write-Output ([WinRect]::Find('uxplay,scrcpy', [IntPtr][Int64]$p[1], ($p[2] -eq '1')))
    } elseif ($p[0] -eq 'detach') {
      Write-Output ([WinRect]::Detach([IntPtr][Int64]$p[1]))
    } elseif ($p[0] -eq 'blur') {
      Write-Output ([WinRect]::Blur([IntPtr][Int64]$p[1], [int]$p[2]))
    }
  } catch { Write-Output ('err ' + $_.Exception.Message) }
}
`;

let overlay = null;
let overlayHwnd = '0';
let helper = null;
let helperStarts = 0;
let ready = false;
let blurOk = false;      // true once Windows confirmed the blur on the cover
let reply = null;        // latest answer from the helper: { type: 'rect' | 'none', rect }
let noneSince = 0;
let on = false;
let embedMode = true;    // true: cover is part of the mirror window, so screen shares show it
let coverStyle = 'frosted';   // 'frosted', 'dark' or 'image': look of the cover when it is inside the mirror window
let coverText = '';           // the person's own text on the cover (empty = "Privacy mode")
let coverImage = null;        // file address of the person's own picture, if they chose one
let initialized = false;
let rebuildTimer = null;      // pending rebuild of the cover window after a look change
let overlayOpaque = false;   // the cover window is opaque (used when it lives inside the mirror window)
let announced = false;       // log the attach / fallback result once per time privacy mode is turned on
let embedded = false;    // true while the cover really is a child of the mirror window
let timer = null;
let lastKey = '';
let listener = () => {};
let notify = () => {};

// A cover window can only draw its content while it is a normal, visible window. After it has been
// visible for a moment it counts as painted, and only then is it attached inside the mirror window
// (the attached window keeps showing what it drew last).
function markShown(win) {
  if (win.nekTimer) return;
  win.nekTimer = setTimeout(() => { win.nekPainted = true; }, 500);
}

function hwndOf(win) {
  const b = win.getNativeWindowHandle();
  return String(b.length >= 8 ? b.readBigUInt64LE(0) : b.readUInt32LE(0));
}

// Current look as the cover page understands it.
function lookOptions() {
  const floating = blurOk && !embedded;            // real Windows blur, only you see it
  return { style: coverStyle, text: coverText.trim(), img: coverImage || '', blur: floating };
}

// Best effort live update (works while the cover is a normal window). The embedded cover is
// refreshed by rebuilding the window instead, see rebuildOverlay().
function showBlurLook() {
  if (overlay && !overlay.isDestroyed()) {
    overlay.webContents
      .executeJavaScript(`window.applyCover(${JSON.stringify(lookOptions())})`)
      .then(() => { if (overlay && !overlay.isDestroyed()) overlay.webContents.invalidate(); })
      .catch((err) => notify(`Privacy cover could not be updated: ${err.message}`));
  }
}

// A cover window that is attached inside another program's window may stop repainting, so a change
// of style, text or picture is shown by building a new cover window that already has the new look,
// putting it on top, and only then removing the old one (the screen is never uncovered).
function scheduleRebuild() {
  if (!initialized) return;
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(rebuildOverlay, 150);
}

function rebuildOverlay() {
  rebuildTimer = null;
  if (!initialized) return;
  const old = overlay;
  const keepOld = on && old && !old.isDestroyed() && old.isVisible();
  overlay = null;
  lastKey = '';
  try {
    ensureOverlay();
  } catch (err) {
    overlay = old;
    notify(`Privacy cover could not be updated: ${err.message}`);
    return;
  }
  if (old && !old.isDestroyed()) {
    if (keepOld) setTimeout(() => { if (!old.isDestroyed()) old.destroy(); }, 2500);
    else old.destroy();
  }
  if (on) notify('Privacy cover updated.');
}

function requestBlur() {
  if (!overlayOpaque && helper && ready && overlay && !overlay.isDestroyed() && helper.stdin.writable) {
    helper.stdin.write(`blur ${overlayHwnd} ${Number(BLUR_TINT)}\n`);
  }
}

function ensureHelper() {
  if (helper || process.platform !== 'win32' || helperStarts >= MAX_HELPER_STARTS) return;
  helperStarts += 1;
  const script = path.join(app.getPath('userData'), 'window-helper.ps1');
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, POWERSHELL, 'utf8');

  ready = false;
  blurOk = false;
  reply = null;
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
    { windowsHide: true }
  );
  helper = child;

  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d.toString();
    const lines = buf.split(/\r?\n/);
    buf = lines.pop();
    for (const raw of lines) {
      const line = raw.trim();
      const m = /^rect (-?\d+) (-?\d+) (-?\d+) (-?\d+)$/.exec(line);
      if (m) {
        const [l, t, r, b] = m.slice(1).map(Number);
        reply = { type: 'rect', rect: { x: l, y: t, width: r - l, height: b - t } };
        noneSince = 0;
        if (embedMode && on && !announced && overlay && overlay.nekPainted) {
          announced = true;
          notify('Privacy mode: could not attach the cover to the mirror window, so it sits on top instead. You see it, but screen shares may not.');
        }
        if (embedded) { embedded = false; showBlurLook(); }
      } else if (line === 'embedded') {
        reply = { type: 'embedded' };
        noneSince = 0;
        if (!announced) { announced = true; notify('Privacy mode: the cover is attached to the mirror window, so screen shares show it too.'); }
        if (!embedded) { embedded = true; showBlurLook(); }
      } else if (line === 'detached') {
        embedded = false;
      } else if (line === 'none') {
        reply = { type: 'none' };
        if (!noneSince) noneSince = Date.now();
      } else if (line === 'ready') {
        ready = true;
        requestBlur();
      } else if (line === 'blurok') {
        blurOk = true;
        showBlurLook();
      }
    }
  });
  child.stderr.on('data', () => { /* ignore */ });
  const gone = () => { if (helper === child) { helper = null; ready = false; blurOk = false; } };
  child.on('error', gone);
  child.on('exit', gone);
}

function ensureOverlay() {
  if (overlay && !overlay.isDestroyed()) return overlay;
  // A transparent window is needed for the see-through Windows blur (floating mode). Inside the
  // mirror window the cover is a plain opaque window: more reliable as a child window, and its
  // colors always show.
  overlayOpaque = embedMode;
  blurOk = false;
  overlay = new BrowserWindow({
    show: false,
    frame: false,
    transparent: !overlayOpaque,
    backgroundColor: overlayOpaque ? '#171126' : '#00000000',
    focusable: false,        // never takes focus, never flashes in the taskbar
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    roundedCorners: false,
    webPreferences: { backgroundThrottling: false },
  });
  overlayHwnd = hwndOf(overlay);
  const look = lookOptions();
  const query = { style: look.style, text: look.text };
  if (look.style === 'image' && look.img) query.img = look.img;
  overlay.loadFile(path.join(__dirname, 'privacy.html'), { query });
  const win = overlay;
  win.webContents.on('did-finish-load', () => {
    showBlurLook();
    // Draw the cover once out of sight, so it is already painted when privacy mode needs it.
    if (embedMode && !win.isDestroyed() && !win.isVisible()) {
      win.setBounds({ x: -32000, y: -32000, width: 1280, height: 720 });
      win.showInactive();
      markShown(win);
    }
  });
  lastKey = '';
  requestBlur();
  return overlay;
}

// Put the cover over UxPlay's window. Never covers anything else.
function place() {
  if (!on || !overlay || overlay.isDestroyed() || !reply) return;

  if (reply.type === 'embedded') return;   // the helper keeps the child cover sized and shown

  if (reply.type === 'none') {
    // UxPlay has no window (yet): nothing to hide. Wait a moment before hiding so a
    // brief gap while it redraws does not make the cover flicker.
    if (overlay.isVisible() && noneSince && Date.now() - noneSince > HIDE_AFTER_MS) overlay.hide();
    return;
  }

  const r = reply.rect;
  if (r.width < 40 || r.height < 40) return;
  let b = screen.screenToDipRect(null, r);
  b = { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) };

  const key = `${b.x},${b.y},${b.width},${b.height}`;
  if (key !== lastKey) {
    overlay.setBounds(b);
    overlay.setBounds(b);   // second call fixes the size when moving between displays with different scaling
    lastKey = key;
  }
  if (!overlay.isVisible()) overlay.showInactive();
  markShown(overlay);
}

function tick() {
  if (on && (!overlay || overlay.isDestroyed())) {   // destroyed together with a closed mirror window
    overlay = null; embedded = false; reply = null;
    ensureOverlay();
  }
  if (helper && ready && helper.stdin.writable) helper.stdin.write(`q ${overlayHwnd} ${embedMode && overlay && overlay.nekPainted ? 1 : 0}\n`);
  place();
}

// Hide the cover and make it a normal top-level window again.
function release() {
  if (overlay && !overlay.isDestroyed()) overlay.hide();
  if (embedded && helper && helper.stdin.writable) helper.stdin.write(`detach ${overlayHwnd}\n`);
  embedded = false;
  lastKey = '';
}

const COVER_FILE = () => path.join(app.getPath('userData'), 'privacy-cover.jpg');

function setStyle(style) {
  coverStyle = style === 'dark' || style === 'image' ? style : 'frosted';
  showBlurLook();
  scheduleRebuild();
}

function setText(text) {
  coverText = String(text || '').slice(0, 60);
  showBlurLook();
  scheduleRebuild();
}

function loadImage() {
  try {
    fs.accessSync(COVER_FILE());
    coverImage = `${pathToFileURL(COVER_FILE()).href}?v=${Date.now()}`;   // new stamp: never a cached old picture
  } catch { coverImage = null; }
  showBlurLook();
  scheduleRebuild();
  return Boolean(coverImage);
}

// Copies the chosen picture into the app's data folder (scaled down, as JPEG) so it keeps working
// even if the original file is moved or deleted.
function importImage(file) {
  try {
    let img = nativeImage.createFromPath(file);
    if (img.isEmpty()) return { ok: false, error: 'That file could not be read as a picture. Use a PNG or JPG.' };
    if (img.getSize().width > 1920) img = img.resize({ width: 1920, quality: 'good' });
    fs.mkdirSync(path.dirname(COVER_FILE()), { recursive: true });
    fs.writeFileSync(COVER_FILE(), img.toJPEG(88));
    loadImage();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Could not use that picture: ${err.message}` };
  }
}

function clearImage() {
  try { fs.unlinkSync(COVER_FILE()); } catch { /* already gone */ }
  coverImage = null;
  showBlurLook();
  scheduleRebuild();
}

function setEmbed(value) {
  value = Boolean(value);
  if (value === embedMode) return;
  embedMode = value;
  if (overlay && !overlay.isDestroyed()) {
    // Transparency is fixed when a window is created, so switch modes with a fresh cover window.
    release();
    overlay.destroy();
    overlay = null;
    reply = null;
    announced = false;
    if (on) ensureOverlay();
  }
}

function set(next) {
  next = Boolean(next);
  if (next === on) return on;
  if (next) {
    ensureHelper();
    if (!helper) {
      notify('Privacy mode needs Windows and PowerShell to find the mirroring window, and the helper could not start.');
      return on;
    }
    ensureOverlay();
    announced = false;
    noneSince = 0;
    timer = setInterval(tick, POLL_MS);
    on = true;
    tick();
  } else {
    on = false;
    clearInterval(timer);
    timer = null;
    release();
  }
  listener(on);
  return on;
}

// Call once the app is ready: builds the cover and starts the helper in advance so the
// hotkey reacts instantly.
function init(onChange, onProblem) {
  listener = onChange || (() => {});
  notify = onProblem || (() => {});
  prepareBrandIcon();
  initialized = true;
  ensureOverlay();
  ensureHelper();
}

// Names the mirror windows (iPhone via UxPlay, Android via scrcpy) after this app and gives them the logo. Call about once a second
// while the receiver runs; the helper only changes what is not already set.
let brandIcon = '';
function prepareBrandIcon() {
  try {
    const dest = path.join(app.getPath('userData'), 'nek-airplay.ico');   // real file: Windows cannot read inside app.asar
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'build', 'icon.ico'), dest);
    brandIcon = dest;
  } catch { brandIcon = ''; }
}

function brand(uxTitle, androidTitle) {
  if (helper && ready && helper.stdin.writable) helper.stdin.write(`brand|${uxTitle}|${androidTitle}|${brandIcon}\n`);
}

function dispose() {
  clearTimeout(rebuildTimer);
  clearInterval(timer);
  timer = null;
  if (helper) { try { helper.kill(); } catch { /* ignore */ } helper = null; }
  if (overlay && !overlay.isDestroyed()) overlay.destroy();
  overlay = null;
}

module.exports = {
  init,
  set,
  toggle: () => set(!on),
  setEmbed,
  setStyle,
  setText,
  brand,
  loadImage,
  importImage,
  clearImage,
  hasImage: () => Boolean(coverImage),
  release,
  isOn: () => on,
  dispose,
};
