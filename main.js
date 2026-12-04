const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { buildArgs } = require('./args');
const volume = require('./volume');
const update = require('./update');

const ICON = path.join(__dirname, 'build', 'icon.png');
const DEFAULT_UXPLAY = 'C:\\msys64\\ucrt64\\bin\\uxplay.exe';
let win = null;
let receiver = null;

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
  if (receiver) receiver.kill();
}

ipcMain.handle('settings:get', () => ({ ...loadSettings(), running: Boolean(receiver) }));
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
    width: 560,
    height: 720,
    autoHideMenuBar: true,
    icon: ICON,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.loadFile('index.html');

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
  app.whenReady().then(createWindow);
  app.on('before-quit', () => { stop(); volume.dispose(); });
  setInterval(() => { if (receiver) volume.reapply((t) => send('log', t)); }, 2000);
  app.on('window-all-closed', () => app.quit());
}
