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
  showPrivacy(saved.privacyOn);
  setAndroidRunning(saved.androidRunning);
  showHotkey(saved.privacyHotkey);
  $('privEmbed').checked = saved.privacyInStream !== false;
  $('privText').value = saved.privacyText || '';
  hasCover = Boolean(saved.privacyImage);
  $('privStyle').value = ['dark', 'image'].includes(saved.privacyStyle) ? saved.privacyStyle : 'frosted';
  if ($('privStyle').value === 'image' && !hasCover) $('privStyle').value = 'frosted';
  lastStyle = $('privStyle').value;
  syncCoverUi();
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

// ---- Android (scrcpy) ----
function setAndroidRunning(running) {
  $('androidStatus').textContent = running ? 'Android mirroring is running' : '';
  $('androidStart').disabled = Boolean(running);
  $('androidStop').disabled = !running;
}

window.airplay.onAndroidStatus(setAndroidRunning);

async function refreshPhones(select) {
  const keep = select === undefined ? $('phoneSel').value : select;
  const r = await window.airplay.androidList();
  const sel = $('phoneSel');
  sel.innerHTML = '';
  sel.add(new Option('Automatic', ''));
  (r.phones || []).forEach((p) => sel.add(new Option(p.label, p.serial)));
  sel.value = [...sel.options].some((o) => o.value === keep) ? keep : '';
  return r;
}

$('phoneRefresh').addEventListener('click', async () => {
  $('phoneRefresh').disabled = true;
  const r = await refreshPhones();
  $('phoneRefresh').disabled = false;
  log(r.phones && r.phones.length ? `Found: ${r.phones.map((p) => p.label).join(', ')}\n` : `${r.text || 'No phones found yet.'}\n`);
});

async function startAndroid() {
  const result = await window.airplay.androidStart({ ...readForm(), androidAddress: $('androidAddr').value, androidSerial: $('phoneSel').value });
  if (!result.ok) {
    log(`${result.error}\n`);
    pairMessage(String(result.error).split('\n')[0], true);
    if (result.choose) await refreshPhones();   // several phones: show them in the list
    if (result.needsPair) {   // nothing found: ask for the pairing code
      pairMessage('Not paired yet? Open "Pair device with pairing code" on the phone and type the 6 digits here.');
      $('pairCode').focus();
    }
  }
  return result;
}

$('androidStart').addEventListener('click', startAndroid);

// ---- Wi-Fi pairing: type the 6-digit code shown on the phone ----
function pairMessage(text, isError) {
  $('pairStatus').textContent = text || '';
  $('pairStatus').classList.toggle('error', Boolean(isError));
}

let pairing = false;
async function pairWithCode() {
  if (pairing) return;
  const code = $('pairCode').value.trim();
  if (!/^\d{6}$/.test(code)) { pairMessage('Type the 6 digits shown on the phone.', true); return; }
  pairing = true;
  $('androidPair').disabled = true;
  pairMessage('Pairing...');
  const result = await window.airplay.androidPair({ address: $('pairAddr').value, code });
  pairing = false;
  $('androidPair').disabled = false;
  log(`${result.text}\n`);
  if (result.ok) {
    $('pairCode').value = '';
    pairMessage('Paired. Starting...');
    await refreshPhones(result.serial || '');   // pick the phone we just paired
    await startAndroid();
    pairMessage('');
  } else {
    pairMessage(result.text, true);
    if (/pairing screen/i.test(result.text)) $('advBox').open = true;   // let them type the address if discovery fails
  }
}

$('androidPair').addEventListener('click', pairWithCode);
$('pairCode').addEventListener('input', () => {
  $('pairCode').value = $('pairCode').value.replace(/\D/g, '');
  if ($('pairCode').value.length === 6) pairWithCode();   // pair as soon as the 6th digit is typed
});
$('pairCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') pairWithCode(); });

// QR pairing is optional: it runs only while its section is open.
$('qrBox').addEventListener('toggle', async () => {
  if (!$('qrBox').open) { window.airplay.androidQrCancel(); return; }
  $('qrStatus').textContent = 'Preparing the QR code...';
  const r = await window.airplay.androidQrBegin();
  if (!r.ok) { $('qrStatus').textContent = r.text; return; }
  window.NekQR.draw($('qrCanvas'), r.payload, 8);
  $('qrStatus').textContent = 'Waiting for the phone to scan...';
});

window.airplay.onAndroidPairResult(async (result) => {
  log(`${result.text}\n`);
  if (!result.ok) { $('qrStatus').textContent = result.text; return; }
  $('qrStatus').textContent = 'Paired. Starting the mirror...';
  await refreshPhones(result.serial || '');   // select the phone we just paired
  const started = await startAndroid();
  if (started.ok) { $('qrBox').open = false; pairMessage(''); }
  else $('qrStatus').textContent = String(started.error).split('\n')[0];
});

$('androidStop').addEventListener('click', () => window.airplay.androidStop());
$('androidLocate').addEventListener('click', async () => {
  const found = await window.airplay.androidLocate();
  if (found) log(`Using ${found}\n`);
});
// ---- Screenshot and recording of the mirror window ----
function capMessage(text, isError) {
  $('capMsg').textContent = text || '';
  $('capMsg').classList.toggle('error', Boolean(isError));
}

$('capShot').addEventListener('click', async () => {
  const r = await window.airplay.captureScreenshot($('capSource').value);
  capMessage(r.ok ? `Saved: ${r.file}` : r.error, !r.ok);
});
$('capFolderShots').addEventListener('click', () => window.airplay.captureFolder('image'));
$('capFolderVideos').addEventListener('click', () => window.airplay.captureFolder('video'));

let recorder = null;
let recStream = null;
let recChunks = [];
let recKind = 'ios';
let recStart = 0;
let recTick = null;

function recUi(active) {
  $('capRec').textContent = active ? 'Stop recording' : 'Start recording';
  $('capRec').classList.toggle('on', active);
  $('capSource').disabled = active;
  $('capShot').disabled = false;
  if (!active) { clearInterval(recTick); $('capTime').textContent = ''; }
}

function finishRecording() {
  if (!recorder) return;
  const kind = recKind;
  const chunks = recChunks;
  recorder = null;
  if (recStream) recStream.getTracks().forEach((t) => t.stop());
  recStream = null;
  recUi(false);
  if (!chunks.length) { capMessage('Nothing was recorded.', true); return; }
  new Blob(chunks, { type: 'video/webm' }).arrayBuffer()
    .then((buf) => window.airplay.captureSave(kind, buf))
    .then((r) => capMessage(r.ok ? `Saved: ${r.file}` : r.error, !r.ok));
}

async function startRecording() {
  recKind = $('capSource').value;
  const prep = await window.airplay.captureStart(recKind);
  if (!prep.ok) { capMessage(prep.error, true); return; }
  try {
    recStream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 60 }, audio: false });
  } catch (err) {
    capMessage(`Could not start recording: ${err.message}`, true);
    return;
  }
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  recChunks = [];
  recorder = new MediaRecorder(recStream, { mimeType: type, videoBitsPerSecond: 8000000 });
  recorder.ondataavailable = (e) => { if (e.data.size) recChunks.push(e.data); };
  recorder.onstop = finishRecording;
  recStream.getVideoTracks()[0].onended = () => { if (recorder && recorder.state !== 'inactive') recorder.stop(); };   // mirror window closed
  recorder.start(1000);
  recStart = Date.now();
  recUi(true);
  capMessage('');
  recTick = setInterval(() => {
    const s = Math.floor((Date.now() - recStart) / 1000);
    $('capTime').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }, 500);
}

$('capRec').addEventListener('click', () => {
  if (recorder) { if (recorder.state !== 'inactive') recorder.stop(); } else startRecording();
});

// ---- Privacy mode: blur the mirrored screen (button or global hotkey) ----
function showPrivacy(on) {
  $('privacy').textContent = on ? 'Privacy mode: ON (click to turn off)' : 'Privacy mode: off';
  $('privacy').classList.toggle('on', Boolean(on));
}

function showHotkey(accel) {
  $('hotkey').value = accel ? accel.replace(/Control/g, 'Ctrl') : '(none, pick one)';
}

window.airplay.onPrivacy(showPrivacy);
$('privacy').addEventListener('click', () => window.airplay.togglePrivacy());
// Custom text on the cover (saved a moment after typing stops)
let textTimer = null;
$('privText').addEventListener('input', () => {
  clearTimeout(textTimer);
  textTimer = setTimeout(() => window.airplay.setPrivacyText($('privText').value), 250);
});

// Cover style, including the person's own picture
let hasCover = false;
let lastStyle = 'frosted';

function syncCoverUi() {
  $('coverImgRow').style.display = $('privStyle').value === 'image' ? 'flex' : 'none';
  $('coverPick').textContent = hasCover ? 'Change picture...' : 'Choose picture...';
  $('coverClear').disabled = !hasCover;
}

function coverMessage(text, isError) {
  $('coverMsg').textContent = text || '';
  $('coverMsg').style.color = isError ? 'var(--err)' : 'var(--ok)';
}

async function pickCover() {
  const r = await window.airplay.pickPrivacyImage();
  if (r.ok) { hasCover = true; coverMessage('Picture saved'); }
  else if (r.error) coverMessage(r.error, true);
  syncCoverUi();
  return Boolean(r.ok);
}

$('privStyle').addEventListener('change', async () => {
  if ($('privStyle').value === 'image' && !hasCover && !(await pickCover())) {
    $('privStyle').value = lastStyle;   // no picture chosen: keep the previous style
    syncCoverUi();
    return;
  }
  lastStyle = $('privStyle').value;
  window.airplay.setPrivacyStyle(lastStyle);
  syncCoverUi();
});
$('coverPick').addEventListener('click', pickCover);
$('coverClear').addEventListener('click', async () => {
  await window.airplay.clearPrivacyImage();
  hasCover = false;
  coverMessage('');
  if ($('privStyle').value === 'image') {
    $('privStyle').value = 'frosted';
    lastStyle = 'frosted';
    window.airplay.setPrivacyStyle('frosted');
  }
  syncCoverUi();
});
$('privEmbed').addEventListener('change', () => window.airplay.setPrivacyInStream($('privEmbed').checked));

const DEFAULT_HOTKEY = 'Control+Alt+P';
let listening = false;

function hotkeyMessage(text, isError) {
  $('hotkeyMsg').textContent = text || '';
  $('hotkeyMsg').classList.toggle('error', Boolean(isError));
}

function stopListeningUi() {
  listening = false;
  $('hotkey').classList.remove('listening');
  $('hotkeyChange').textContent = 'Change';
}

// The main process reads the key press and answers with the result.
function handleHotkeyResult(r) {
  if (r.retry) { hotkeyMessage(r.error, true); return; }   // still listening: wrong keys, try again
  stopListeningUi();
  if (r.cancel) { showHotkey(r.current); hotkeyMessage(''); return; }
  if (r.ok) {
    showHotkey(r.hotkey);
    hotkeyMessage(r.warning || `Hotkey is now ${r.hotkey.replace(/Control/g, 'Ctrl')}`, Boolean(r.warning));
  } else {
    showHotkey(r.current);
    hotkeyMessage(r.error, true);
  }
}
window.airplay.onHotkeyResult(handleHotkeyResult);

// Backup: if the main process does not report the key press, read it in the page instead.
// (When the main process does handle a key it blocks it from reaching the page, so this never runs twice.)
window.addEventListener('keydown', async (e) => {
  if (!listening) return;
  e.preventDefault();
  if (e.key === 'Escape') { await window.airplay.cancelHotkeyCapture(); return; }
  let key = null;
  if (/^[a-zA-Z0-9]$/.test(e.key)) key = e.key.toUpperCase();
  else if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (/^F\d{1,2}$/.test(e.code)) key = e.code;
  else if (e.code === 'Space') key = 'Space';
  if (!key) return;   // only a modifier so far: keep waiting
  if (!e.ctrlKey && !e.altKey && !e.metaKey) {
    hotkeyMessage('Hold Ctrl, Alt or Win as well, so the hotkey does not break normal typing.', true);
    return;
  }
  const mods = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  handleHotkeyResult(await window.airplay.setPrivacyHotkey([...mods, key].join('+')));
}, true);

$('hotkeyChange').addEventListener('click', async () => {
  if (listening) { await window.airplay.cancelHotkeyCapture(); return; }
  listening = true;
  $('hotkey').value = 'Press the new keys...';
  $('hotkey').classList.add('listening');
  $('hotkeyChange').textContent = 'Cancel';
  hotkeyMessage('Hold Ctrl, Alt, Shift or Win and press a letter, number or F-key. Esc cancels.');
  await window.airplay.startHotkeyCapture();
});

$('hotkeyReset').addEventListener('click', async () => {
  if (listening) await window.airplay.cancelHotkeyCapture();
  stopListeningUi();
  const r = await window.airplay.setPrivacyHotkey(DEFAULT_HOTKEY);
  if (r.ok) { showHotkey(r.hotkey); hotkeyMessage('Hotkey reset to Ctrl+Alt+P'); }
  else { showHotkey(r.current); hotkeyMessage(r.error, true); }
});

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
  else $('updateNote').textContent = newVersion ? `You have ${info.current}. Click to update; the app restarts by itself.` : `Version ${info.current} is up to date`;
}

$('update').addEventListener('click', async () => {
  if (!newVersion) { await checkForUpdate(); return; }
  $('update').disabled = true;
  $('updateNote').textContent = 'Downloading... the app will close, update and reopen by itself.';
  const result = await window.airplay.installUpdate();
  if (!result.ok) {
    $('update').disabled = false;
    $('updateNote').textContent = `Update failed: ${result.error}`;
  }
});

checkForUpdate();
// Long-running app: look again every 6 hours (not while an update is downloading).
setInterval(() => { if (!$('update').disabled) checkForUpdate(); }, 6 * 60 * 60 * 1000);
