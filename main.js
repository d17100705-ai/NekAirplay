const { app, BrowserWindow, ipcMain, dialog, globalShortcut, Menu } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { buildArgs } = require('./args');
const volume = require('./volume');
const update = require('./update');
const privacy = require('./privacy');
const android = require('./android');
const capture = require('./capture');

// Windows can tell Chromium a window is "covered" and make it stop painting; the privacy cover lives inside
// another program's window, so that detection must stay off or the cover would freeze on its first look.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const ICON = path.join(__dirname, 'build', 'icon.png');
const DEFAULT_UXPLAY = 'C:\\msys64\\ucrt64\\bin\\uxplay.exe';
let win = null;
let receiver = null;
const DEFAULT_PRIVACY_HOTKEY = 'Control+Alt+P';
// Needs Ctrl, Alt or Win (Shift alone would hijack normal typing system-wide).
const HOTKEY_RE = /^(?=(?:[A-Za-z]+\+)*(?:Control|Alt|Super)\+)((Control|Alt|Shift|Super)\+)+([A-Z0-9]|F\d{1,2}|Space)$/;
let privacyHotkey = null;   // the accelerator that is currently registered, or null
let hotkeyWarning = '';

const configFile = () => path.join(app.getPath('userData'), 'settings.json');

// Settings v2: low latency is on by default (also switched on once for older saved settings).
function migrate(s) {
  if (s.v !== 2) { s.lowLatency = true; s.v = 2; }
  return s;
}

function loadSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(configFile(), 'utf8'));
    return migrate(s);
  } catch {
    return migrate({});
  }
}

function saveSettings(settings) {
  fs.writeFileSync(configFile(), JSON.stringify(settings, null, 2));
}


// Look for uxplay.exe in the saved path, env var, next to the app, on PATH, and
// in MSYS2 installs on any drive. Returns the first one that exists, or null.
function candidatePaths() {
  const list = [];
  const saved = loadSettings().uxplayPath;
  if (saved) list.push(saved);
  if (process.env.UXPLAY_PATH) list.push(process.env.UXPLAY_PATH);

  // Bundled copies: <app>/uxplay/uxplay.exe, <app>/bin/uxplay.exe, <resources>/uxplay/uxplay.exe
  const bases = [process.env.PORTABLE_EXECUTABLE_DIR, __dirname, process.resourcesPath, path.dirname(process.execPath)].filter(Boolean);
  for (const b of bases) {
    list.push(path.join(b, 'uxplay', 'uxplay.exe'), path.join(b, 'bin', 'uxplay.exe'), path.join(b, 'uxplay.exe'));
  }

  list.push(DEFAULT_UXPLAY);
  for (const drive of 'CDEFG') {
    list.push(`${drive}:\\msys64\\ucrt64\\bin\\uxplay.exe`, `${drive}:\\msys64\\mingw64\\bin\\uxplay.exe`);
  }
  for (const dir of (process.env.PATH || process.env.Path || '').split(path.delimiter)) {
    if (dir) list.push(path.join(dir, 'uxplay.exe'));
  }
  return [...new Set(list)];
}

function findUxplay() {
  return candidatePaths().find((p) => {
    try { return fs.statSync(p).isFile(); } catch { return false; }
  }) || null;
}

const onPrivacyHotkey = () => privacy.toggle();

// Registers the global privacy hotkey. On failure the previous one stays active.
function bindPrivacyHotkey(accel) {
  if (!HOTKEY_RE.test(accel)) return false;
  const old = privacyHotkey;
  if (old) globalShortcut.unregister(old);
  let ok = false;
  try { ok = globalShortcut.register(accel, onPrivacyHotkey); } catch { ok = false; }
  if (ok) { privacyHotkey = accel; return true; }
  if (old) {
    try { globalShortcut.register(old, onPrivacyHotkey); } catch { privacyHotkey = null; }
  }
  return false;
}

const prettyKey = (a) => String(a || '').replace(/Control/g, 'Ctrl');
let capturing = false;

// Registers and saves a new hotkey. Always returns { ok, hotkey } or { ok: false, error, current }.
function applyHotkey(accel) {
  capturing = false;
  if (privacyHotkey && !globalShortcut.isRegistered(privacyHotkey)) {
    try { globalShortcut.register(privacyHotkey, onPrivacyHotkey); } catch { /* ignore */ }
  }
  if (!HOTKEY_RE.test(accel)) {
    return { ok: false, error: `${prettyKey(accel)} is not a valid hotkey.`, current: privacyHotkey };
  }
  if (!bindPrivacyHotkey(accel)) {
    return { ok: false, error: `${prettyKey(accel)} is already used by another app or by Windows. Try another combination.`, current: privacyHotkey };
  }
  try {
    saveSettings({ ...loadSettings(), privacyHotkey: accel });
  } catch (err) {
    return { ok: true, hotkey: accel, warning: `Hotkey works but could not be saved: ${err.message}` };
  }
  return { ok: true, hotkey: accel };
}

function cancelCapture() {
  if (!capturing) return;
  capturing = false;
  if (privacyHotkey && !globalShortcut.isRegistered(privacyHotkey)) {
    try { globalShortcut.register(privacyHotkey, onPrivacyHotkey); } catch { /* ignore */ }
  }
  send('privacy:hotkey-result', { cancel: true, current: privacyHotkey });
}

// While capturing, read the keys here in the main process: unlike the page, this also sees
// Alt combinations reliably.
function onWindowInput(event, input) {
  if (!capturing || input.type !== 'keyDown') return;
  event.preventDefault();
  if (input.key === 'Escape') { cancelCapture(); return; }
  const mods = [];
  if (input.control) mods.push('Control');
  if (input.alt) mods.push('Alt');
  if (input.shift) mods.push('Shift');
  if (input.meta) mods.push('Super');
  const code = String(input.code || '');
  const typed = String(input.key || '');
  let key = null;
  // Prefer the character the key types, so other keyboard layouts (AZERTY, QWERTZ...) register
  // the key that was actually pressed; fall back to the physical key position.
  if (/^[a-zA-Z0-9]$/.test(typed)) key = typed.toUpperCase();
  else if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit\d$/.test(code)) key = code.slice(5);
  else if (/^F\d{1,2}$/.test(code)) key = code;
  else if (code === 'Space') key = 'Space';
  if (!key) return;   // keep waiting for a real key
  if (!input.control && !input.alt && !input.meta) {
    send('privacy:hotkey-result', { ok: false, error: 'Hold Ctrl, Alt or Win as well, so the hotkey does not break normal typing.', current: privacyHotkey, retry: true });
    return;
  }
  send('privacy:hotkey-result', applyHotkey([...mods, key].join('+')));
}

function send(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
}

function start(settings) {
  if (receiver) return { ok: false, error: 'Receiver is already running.' };

  const exe = findUxplay();
  if (!exe) {
    return {
      ok: false,
      error:
        'uxplay.exe was not found. This app only controls UxPlay; it does not include it.\n' +
        'Fix: build/install UxPlay once (README, step 1), or click "Locate uxplay.exe" if you already have it.\n' +
        'Looked in:\n  ' + candidatePaths().slice(0, 8).join('\n  ') + '\n  ...and every folder on PATH.',
    };
  }

  let args;
  try {
    args = buildArgs(settings);
  } catch (err) {
    return { ok: false, error: err.message };
  }
  saveSettings({ ...loadSettings(), ...settings });

  // The MSYS2 DLLs and GStreamer tools sit beside uxplay.exe.
  const env = { ...process.env };
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'Path';
  env[pathKey] = `${path.dirname(exe)}${path.delimiter}${env[pathKey] || ''}`;

  // Bundled copy (installer): point GStreamer at the plugins shipped beside uxplay.exe
  // so it works on PCs with no MSYS2 or GStreamer installed.
  const gstDir = path.join(path.dirname(exe), 'lib', 'gstreamer-1.0');
  if (fs.existsSync(gstDir)) {
    env.GST_PLUGIN_PATH = gstDir;
    env.GST_PLUGIN_SYSTEM_PATH = gstDir;
    env.GST_REGISTRY = path.join(app.getPath('userData'), 'gst-registry.bin');
    const scanner = path.join(path.dirname(exe), 'libexec', 'gstreamer-1.0', 'gst-plugin-scanner.exe');
    if (fs.existsSync(scanner)) env.GST_PLUGIN_SCANNER = scanner;
  }

  send('log', `Using: ${exe}\nOptions: ${args.join(' ')}\n\n`);
  // windowsHide must stay off: on Windows it also hides UxPlay's video window.
  const child = spawn(exe, args, { env, windowsHide: false });
  receiver = child;

  // Hide UxPlay's optional "Software Timestamp" Wi-Fi tip from the log box.
  let skipTip = false;
  let partial = '';
  const onData = (d) => {
    const lines = (partial + d.toString()).split(/\r?\n/);
    partial = lines.pop();
    const keep = [];
    for (const line of lines) {
      if (/kernel timestamps/i.test(line)) { skipTip = true; continue; }
      if (skipTip) {
        if (/Set-NetAdapterAdvancedProperty|DisplayValue/i.test(line)) skipTip = false;
        continue;
      }
      keep.push(line);
    }
    if (keep.length) send('log', keep.join('\n') + '\n');
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);

  const finished = (message) => {
    if (receiver !== child) return;
    receiver = null;
    send('log', `\n${message}\n`);
    send('status', false);
  };
  child.on('error', (err) => finished(`Could not start: ${err.message}`));
  child.on('exit', (code) => finished(`Receiver stopped (code ${code ?? 'killed'}).`));

  send('status', true);
  return { ok: true };
}

function stop() {
  privacy.release();   // detach the privacy cover before the mirror window it may sit inside goes away
  if (receiver) receiver.kill();
}

ipcMain.handle('settings:get', () => ({
  ...loadSettings(),
  running: Boolean(receiver),
  androidRunning: android.isRunning(),
  privacyOn: privacy.isOn(),
  privacyHotkey,
  privacyInStream: loadSettings().privacyInStream !== false,
  privacyStyle: ['dark', 'image'].includes(loadSettings().privacyStyle) ? loadSettings().privacyStyle : 'frosted',
  privacyImage: privacy.hasImage(),
  privacyText: loadSettings().privacyText || '',
}));
ipcMain.handle('capture:screenshot', (_e, kind) => capture.screenshot(kind));
ipcMain.handle('capture:prepare', (_e, kind) => capture.prepareRecording(kind));
ipcMain.handle('capture:save', (_e, kind, data) => capture.saveRecording(kind, data));
ipcMain.handle('capture:folder', (_e, kind) => capture.openFolder(kind));
ipcMain.handle('privacy:set', (_e, on) => privacy.set(on));
ipcMain.handle('privacy:toggle', () => privacy.toggle());
ipcMain.handle('privacy:style', (_e, value) => {
  const style = ['dark', 'image'].includes(value) ? value : 'frosted';
  privacy.setStyle(style);
  try { saveSettings({ ...loadSettings(), privacyStyle: style }); } catch { /* ignore */ }
  return style;
});
ipcMain.handle('privacy:text', (_e, value) => {
  const text = String(value || '').slice(0, 60);
  privacy.setText(text);
  try { saveSettings({ ...loadSettings(), privacyText: text }); } catch { /* ignore */ }
  return text;
});
ipcMain.handle('privacy:pick-image', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choose a picture for privacy mode',
    properties: ['openFile'],
    filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg'] }],
  });
  if (r.canceled || !r.filePaths[0]) return { ok: false };
  return privacy.importImage(r.filePaths[0]);
});
ipcMain.handle('privacy:clear-image', () => { privacy.clearImage(); return true; });
ipcMain.handle('privacy:embed', (_e, value) => {
  privacy.setEmbed(value);
  try { saveSettings({ ...loadSettings(), privacyInStream: Boolean(value) }); } catch { /* ignore */ }
  return Boolean(value);
});
ipcMain.handle('privacy:hotkey', (_e, accel) => applyHotkey(String(accel)));
// "Change" button: the next key combination pressed in the app window becomes the hotkey.
ipcMain.handle('privacy:capture-start', () => {
  capturing = true;
  if (privacyHotkey) globalShortcut.unregister(privacyHotkey);   // so pressing it is not swallowed system-wide
});
ipcMain.handle('privacy:capture-cancel', () => cancelCapture());
ipcMain.handle('android:start', async (_e, settings) => {
  const result = await android.start(settings, loadSettings().scrcpyPath, (t) => send('log', t), (r) => send('android-status', r));
  if (result.ok) saveSettings({ ...loadSettings(), androidAddress: String(settings.androidAddress || '').trim() });
  return result;
});
ipcMain.handle('android:stop', () => android.stop());
ipcMain.handle('android:pair', (_e, { address, code }) => android.pair(loadSettings().scrcpyPath, address, code));
ipcMain.handle('android:qr-begin', () => android.qrBegin(loadSettings().scrcpyPath, (r) => send('android-pair-result', r)));
ipcMain.handle('android:qr-cancel', () => android.qrCancel());
ipcMain.handle('android:list', () => android.listPhones(loadSettings().scrcpyPath));
ipcMain.handle('android:locate', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Locate scrcpy.exe',
    properties: ['openFile'],
    filters: [{ name: 'Programs', extensions: ['exe'] }],
  });
  if (result.canceled) return null;
  const scrcpyPath = result.filePaths[0];
  saveSettings({ ...loadSettings(), scrcpyPath });
  return scrcpyPath;
});
ipcMain.handle('receiver:start', (_e, settings) => start(settings));
ipcMain.handle('receiver:stop', () => stop());
ipcMain.handle('volume:set', (_e, percent) => volume.setLevel(percent, (t) => send('log', t)));
// Apply changed settings to a running receiver: stop it, wait for exit, start again.
ipcMain.handle('receiver:restart', async (_e, settings) => {
  if (receiver) {
    const old = receiver;
    await new Promise((resolve) => { old.once('exit', resolve); old.kill(); });
  }
  return start(settings);
});
ipcMain.handle('update:check', () => update.check());
ipcMain.handle('update:install', () => update.install());
ipcMain.handle('uxplay:locate', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Locate uxplay.exe',
    properties: ['openFile'],
    filters: [{ name: 'Programs', extensions: ['exe'] }],
  });
  if (result.canceled) return null;
  const uxplayPath = result.filePaths[0];
  saveSettings({ ...loadSettings(), uxplayPath });
  return uxplayPath;
});

function createWindow() {
  win = new BrowserWindow({
    width: 600,
    height: 820,
    minWidth: 480,
    minHeight: 600,
    backgroundColor: '#0e0c15',
    title: 'Nek Airplay',
    autoHideMenuBar: true,
    icon: ICON,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.loadFile('index.html');
  win.removeMenu();   // no menu bar: pressing Alt must not steal keys while choosing a hotkey
  win.webContents.on('before-input-event', onWindowInput);
  win.on('blur', cancelCapture);
  // The hidden privacy cover is also a window, so quit explicitly when the main window closes.
  win.on('closed', () => app.quit());
  win.webContents.once('did-finish-load', () => { if (hotkeyWarning) send('log', `${hotkeyWarning}\n`); });

  // Auto-start with the saved settings (defaults on first run).
  // Disable with:  npm start -- --no-autostart
  if (!process.argv.includes('--no-autostart')) {
    win.webContents.once('did-finish-load', () => {
      const result = start(loadSettings());
      if (!result.ok) send('log', `${result.error}\n`);
    });
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => win && win.focus());
  app.whenReady().then(() => {
    createWindow();
    capture.init(() => (win && !win.isDestroyed() ? win.getMediaSourceId() : ''));
    privacy.setEmbed(loadSettings().privacyInStream !== false);
    privacy.setText(loadSettings().privacyText);
    privacy.loadImage();
    privacy.setStyle(loadSettings().privacyStyle);
    privacy.init((on) => send('privacy', on), (text) => send('log', `${text}\n`));
    const wanted = loadSettings().privacyHotkey || DEFAULT_PRIVACY_HOTKEY;
    if (!bindPrivacyHotkey(wanted)) {
      hotkeyWarning = `Privacy hotkey ${wanted} could not be registered (another app may use it). Pick another one in the app.`;
    }
  });
  app.on('before-quit', () => { stop(); android.stop(); android.qrCancel(); volume.dispose(); privacy.dispose(); });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  setInterval(() => { if (receiver) volume.reapply((t) => send('log', t)); }, 2000);
  setInterval(() => { if (receiver || android.isRunning()) privacy.brand('Nek Airplay', 'Nek Airplay - Android'); }, 1000);   // title + logo on the mirror windows
  app.on('window-all-closed', () => app.quit());
}
