// Screenshot and screen recording of the mirror windows (iPhone via UxPlay, Android via scrcpy).
// The mirror window is captured as a window, so nothing else on the screen ends up in the file.
// If privacy mode is on, the cover is part of that window and is captured too.
const { app, desktopCapturer, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');

// Window titles of the two mirror windows (the app renames them, see privacy.brand), plus the
// titles they have before they are renamed.
const TITLES = {
  ios: ['Nek Airplay', 'Direct3D11 renderer', 'OpenGL renderer'],
  android: ['Nek Airplay - Android', 'Nek Android'],
};

let ownSourceId = () => '';
let pendingId = null;

function init(getOwnSourceId) {
  ownSourceId = getOwnSourceId;
  // The recorder in the page asks for the screen; answer with the mirror window chosen earlier.
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } });
      const source = sources.find((s) => s.id === pendingId);
      callback(source ? { video: source } : {});
    } catch {
      callback({});
    }
  });
}

async function findSource(kind, thumbnailSize) {
  const titles = TITLES[kind] || TITLES.ios;
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: thumbnailSize || { width: 0, height: 0 } });
  const own = ownSourceId();
  return sources.find((s) => s.id !== own && titles.includes(s.name)) || null;
}

function folder(kind) {
  let base;
  try { base = app.getPath(kind === 'video' ? 'videos' : 'pictures'); } catch { base = app.getPath('documents'); }
  const dir = path.join(base, 'Nek Airplay');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
}

const MISSING = (kind) => `The ${kind === 'android' ? 'Android' : 'iPhone'} mirror window was not found. Start mirroring first and keep the window open (not minimized).`;

async function screenshot(kind) {
  try {
    const source = await findSource(kind, { width: 3840, height: 2160 });
    if (!source) return { ok: false, error: MISSING(kind) };
    if (source.thumbnail.isEmpty()) return { ok: false, error: 'The window could not be captured. Is it minimized?' };
    const file = path.join(folder('image'), `${kind === 'android' ? 'Android' : 'iPhone'} ${stamp()}.png`);
    fs.writeFileSync(file, source.thumbnail.toPNG());
    return { ok: true, file };
  } catch (err) {
    return { ok: false, error: `Screenshot failed: ${err.message}` };
  }
}

// Picks the window the page is about to record.
async function prepareRecording(kind) {
  try {
    const source = await findSource(kind);
    if (!source) return { ok: false, error: MISSING(kind) };
    pendingId = source.id;
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Recording failed: ${err.message}` };
  }
}

function saveRecording(kind, data) {
  try {
    const file = path.join(folder('video'), `${kind === 'android' ? 'Android' : 'iPhone'} ${stamp()}.webm`);
    fs.writeFileSync(file, Buffer.from(data));
    return { ok: true, file };
  } catch (err) {
    return { ok: false, error: `Could not save the recording: ${err.message}` };
  }
}

// Opens the folder with the screenshots ('image') or the recordings ('video').
function openFolder(kind) {
  shell.openPath(folder(kind === 'video' ? 'video' : 'image'));
  return true;
}

module.exports = { init, screenshot, prepareRecording, saveRecording, openFolder };
