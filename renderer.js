const $ = (id) => document.getElementById(id);
const TEXT_FIELDS = ['name', 'resolution', 'fps', 'pin'];
const CHECKBOXES = ['fullscreen', 'lowLatency'];

function log(text) {
  const box = $('log');
  box.textContent = (box.textContent + text).slice(-20000);
  box.scrollTop = box.scrollHeight;
}

let isRunning = false;

function setRunning(running) {
  isRunning = Boolean(running);
  $('status').textContent = running
    ? 'Running. On the iPhone: Control Center > Screen Mirroring'
    : 'Stopped';
  $('status').classList.toggle('on', running);
  $('start').disabled = running;
  $('stop').disabled = !running;
}

function readForm() {
  const settings = {};
  TEXT_FIELDS.forEach((id) => { settings[id] = $(id).value; });
  CHECKBOXES.forEach((id) => { settings[id] = $(id).checked; });
  return settings;
}

window.airplay.onLog(log);
window.airplay.onStatus(setRunning);

window.airplay.getSettings().then((saved) => {
  TEXT_FIELDS.forEach((id) => { if (saved[id] !== undefined) $(id).value = saved[id]; });
  CHECKBOXES.forEach((id) => { $(id).checked = Boolean(saved[id]); });
  setRunning(saved.running);
});

$('start').addEventListener('click', async () => {
  $('log').textContent = '';
  const result = await window.airplay.start(readForm());
  if (!result.ok) log(`${result.error}\n`);
});
$('stop').addEventListener('click', () => window.airplay.stop());
$('locate').addEventListener('click', async () => {
  const found = await window.airplay.locate();
  if (found) log(`Using ${found}\n`);
});

// Changing a setting while the receiver is running restarts it with the new value.
[...TEXT_FIELDS, ...CHECKBOXES].forEach((id) => {
  $(id).addEventListener('change', async () => {
    if (!isRunning) return;
    log('\nApplying new settings...\n');
    const result = await window.airplay.restart(readForm());
    if (!result.ok) log(`${result.error}\n`);
  });
});

// ---- AirPlay volume slider (Windows mixer volume of uxplay.exe), remembered between launches ----
const volPref = {
  get: () => { try { const v = localStorage.getItem('airplayVol'); return v === null ? null : Number(v); } catch { return null; } },
  set: (v) => { try { localStorage.setItem('airplayVol', String(v)); } catch { /* ignore */ } },
};

function showVolume(v) {
  $('vol').value = v;
  $('volVal').textContent = `${v}%`;
}

let volTimer = null;
$('vol').addEventListener('input', () => {
  const v = Number($('vol').value);
  showVolume(v);
  volPref.set(v);
  clearTimeout(volTimer);
  volTimer = setTimeout(() => window.airplay.setVolume(v), 60);
});

const savedVolume = volPref.get();
if (savedVolume !== null && Number.isFinite(savedVolume)) {
  showVolume(savedVolume);
  window.airplay.setVolume(savedVolume);
}

// ---- Update button: checks on launch, turns green when a newer release exists ----
let newVersion = null;

async function checkForUpdate() {
  $('update').disabled = true;
  $('updateNote').textContent = 'Checking...';
  const info = await window.airplay.checkUpdate();
  newVersion = info.latest;
  $('update').disabled = false;
  $('update').classList.toggle('available', Boolean(newVersion));
  $('update').textContent = newVersion ? `Update to ${newVersion}` : 'Check for updates';
  if (info.error) $('updateNote').textContent = `Could not check: ${info.error}`;
  else $('updateNote').textContent = newVersion ? `You have ${info.current}` : `Version ${info.current} is up to date`;
}

$('update').addEventListener('click', async () => {
  if (!newVersion) { await checkForUpdate(); return; }
  $('update').disabled = true;
  $('updateNote').textContent = 'Downloading... the installer will open when it is ready.';
  const result = await window.airplay.installUpdate();
  if (!result.ok) {
    $('update').disabled = false;
    $('updateNote').textContent = `Update failed: ${result.error}`;
  }
});

checkForUpdate();
