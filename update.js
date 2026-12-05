// Checks GitHub Releases for a newer installer, downloads it and starts it.
const { app, net, shell } = require('electron');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { isNewer, pickUpdate } = require('./version');

const REPO = 'd17100705-ai/NekAirplay';
let found = null;

async function check() {
  try {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'nek-airplay' },
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const update = pickUpdate(await res.json(), REPO);
    found = update && isNewer(update.version, app.getVersion()) ? update : null;
    return { current: app.getVersion(), latest: found ? found.version : null };
  } catch (err) {
    return { current: app.getVersion(), latest: null, error: err.message };
  }
}

async function install() {
  if (!found) return { ok: false, error: 'No update found.' };
  try {
    const res = await net.fetch(found.url);
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    const data = Buffer.from(await res.arrayBuffer());
    if (found.size && data.length !== found.size) throw new Error('Download was incomplete.');
    if (found.sha256 && crypto.createHash('sha256').update(data).digest('hex') !== found.sha256) {
      throw new Error('Downloaded file does not match the release.');
    }
    const file = path.join(app.getPath('temp'), found.name);
    fs.writeFileSync(file, data);

    // Silent install, then the new version starts by itself. If Windows needs admin rights
    // (an all-users install) the silent start fails, so fall back to the normal installer window.
    const started = await new Promise((resolve) => {
      const child = spawn(file, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' });
      child.once('error', () => resolve(false));
      child.once('spawn', () => { child.unref(); resolve(true); });
    });
    if (!started) {
      const problem = await shell.openPath(file);
      if (problem) throw new Error(problem);
    }
    setTimeout(() => app.quit(), 500); // quitting also stops UxPlay so its files can be replaced
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = { check, install };
