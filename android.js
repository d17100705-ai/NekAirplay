// Android mirroring through scrcpy (https://github.com/Genymobile/scrcpy). AirPlay is Apple-only,
// so Android phones are mirrored with scrcpy instead, over USB or over Wi-Fi (adb).
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let child = null;

const ADDRESS_RE = /^[A-Za-z0-9._-]+(:\d{1,5})?$/;   // 192.168.1.50 or 192.168.1.50:5555

function candidatePaths(saved) {
  const list = [];
  if (saved) list.push(saved);
  if (process.env.SCRCPY_PATH) list.push(process.env.SCRCPY_PATH);
  const bases = [process.env.PORTABLE_EXECUTABLE_DIR, __dirname, process.resourcesPath, path.dirname(process.execPath)].filter(Boolean);
  for (const b of bases) list.push(path.join(b, 'scrcpy', 'scrcpy.exe'), path.join(b, 'scrcpy.exe'));
  for (const dir of (process.env.PATH || process.env.Path || '').split(path.delimiter)) {
    if (dir) list.push(path.join(dir, 'scrcpy.exe'));
  }
  return [...new Set(list)];
}

function find(saved) {
  return candidatePaths(saved).find((p) => {
    try { return fs.statSync(p).isFile(); } catch { return false; }
  }) || null;
}

function runAdb(adb, args) {
  return new Promise((resolve) => {
    execFile(adb, args, { timeout: 20000, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ text: `${stdout || ''}${stderr || ''}`.trim(), error: err });
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SAFE_ADDR_RE = /^[\[\]A-Za-z0-9.:%_-]+$/;   // addresses that adb itself reported

// "adb devices" -> [{ serial, state }]
function parseDevices(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.trim().match(/^(\S+)\s+(device|unauthorized|offline)$/);
    if (m) out.push({ serial: m[1], state: m[2] });
  }
  return out;
}

// "adb mdns services" -> [{ name, kind: 'connect' | 'pairing', address }]
function parseMdns(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.trim().match(/^(\S+)\s+_adb-tls-(connect|pairing)\S*\s+(\S+:\d+)$/);
    if (m && SAFE_ADDR_RE.test(m[3])) out.push({ name: m[1], kind: m[2], address: m[3] });
  }
  return out;
}

async function mdnsServices(adb, kind) {
  const r = await runAdb(adb, ['mdns', 'services']);
  return parseMdns(r.text).filter((x) => x.kind === kind);
}

const isWifiSerial = (serial) => serial.includes(':') || serial.includes('_adb-tls-connect');

// Connects to every phone on the network that advertises Wireless debugging (only phones that were
// paired with this PC accept). `tried` remembers addresses so each is attempted once.
async function connectDiscovered(adb, tried, log) {
  for (const svc of await mdnsServices(adb, 'connect')) {
    if (tried.has(svc.address)) continue;
    tried.add(svc.address);
    const r = await runAdb(adb, ['connect', svc.address]);
    if (log && /connected to/i.test(r.text)) log(`Found a phone on Wi-Fi (${svc.name}).\n`);
  }
}

// Ready phones with their model name, one entry per real phone (the same phone can show up twice,
// for example over USB and over Wi-Fi; the cable entry wins).
async function readyPhones(adb) {
  const ready = parseDevices((await runAdb(adb, ['devices'])).text).filter((d) => d.state === 'device');
  const described = await Promise.all(ready.map(async (d) => {
    const [model, id] = await Promise.all([
      runAdb(adb, ['-s', d.serial, 'shell', 'getprop', 'ro.product.model']),
      runAdb(adb, ['-s', d.serial, 'shell', 'getprop', 'ro.serialno']),
    ]);
    const m = model.error ? '' : model.text.split(/\r?\n/)[0].trim();
    const hw = id.error ? '' : id.text.split(/\r?\n/)[0].trim();
    return { serial: d.serial, wifi: isWifiSerial(d.serial), model: m || 'Android phone', id: hw || d.serial };
  }));
  described.sort((x, y) => Number(x.wifi) - Number(y.wifi));
  const seen = new Set();
  return described.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)))
    .map((x) => ({ serial: x.serial, wifi: x.wifi, label: `${x.model} (${x.wifi ? 'Wi-Fi' : 'USB'})` }));
}

// For the phone list in the app.
async function listPhones(savedPath) {
  const exe = find(savedPath);
  if (!exe) return { ok: false, phones: [], text: NOT_FOUND };
  const adb = path.join(path.dirname(exe), 'adb.exe');
  if (!fs.existsSync(adb)) return { ok: false, phones: [], text: 'adb.exe was not found next to scrcpy.exe.' };
  await runAdb(adb, ['start-server']);
  await connectDiscovered(adb, new Set(), null);
  return { ok: true, phones: await readyPhones(adb) };
}

// Finds the phone to mirror. `wanted` is the phone picked in the app (empty = automatic). Automatic only
// goes ahead when exactly one phone is found; with several it asks the person to pick, instead of
// mirroring somebody else's phone. Returns { serial } or { error }.
async function findPhone(adb, log, wanted) {
  await runAdb(adb, ['start-server']);
  const tried = new Set();
  let announced = false;
  let sawUnauthorized = false;
  for (let attempt = 0; attempt < 7; attempt++) {
    const phones = await readyPhones(adb);
    if (wanted) {
      const hit = phones.find((x) => x.serial === wanted);
      if (hit) return { serial: hit.serial };
      if (/^[\[\]A-Za-z0-9.:%_-]+:\d+$/.test(wanted) && !tried.has(wanted)) {   // a Wi-Fi phone: try to reconnect
        tried.add(wanted);
        await runAdb(adb, ['connect', wanted]);
        continue;
      }
    } else if (phones.length === 1) {
      return { serial: phones[0].serial };
    } else if (phones.length > 1) {
      return { choose: true, error: `Found ${phones.length} phones: ${phones.map((x) => x.label).join(', ')}.\nPick yours in the Phone list, then click Connect again.` };
    }
    sawUnauthorized = parseDevices((await runAdb(adb, ['devices'])).text).some((d) => d.state === 'unauthorized');
    if (!announced) { log('Looking for your phone...\n'); announced = true; }
    await connectDiscovered(adb, tried, log);
    await sleep(1200);
  }
  if (wanted) {
    return { choose: true, error: 'The phone you picked is not connected any more. Click Refresh and pick it again, or choose Automatic.' };
  }
  if (sawUnauthorized) {
    return { error: 'The phone is asking for permission. Unlock it and tap Allow on the "Allow USB debugging?" prompt, then try again.' };
  }
  return {
    needsPair: true,
    error:
      'No phone found.\n' +
      '- Cable: plug it in and make sure USB debugging is on.\n' +
      '- Wi-Fi: both devices must be on the same network, Wireless debugging must be on, and the phone must be paired once (type the 6-digit code in the Wi-Fi pairing code box).',
  };
}

const NOT_FOUND =
  'scrcpy.exe was not found.\n' +
  'Download scrcpy for Windows from https://github.com/Genymobile/scrcpy/releases, unzip it into a folder\n' +
  'named "scrcpy" next to this app, or click "Locate scrcpy.exe".';

async function start(s, savedPath, log, onStatus) {
  if (child) return { ok: false, error: 'Android mirroring is already running.' };

  const exe = find(savedPath);
  if (!exe) return { ok: false, error: NOT_FOUND };
  const dir = path.dirname(exe);
  const adb = path.join(dir, 'adb.exe');

  // Typing an address is optional (advanced). Normally the phone is found automatically.
  const manual = String(s.androidAddress || '').trim();
  if (manual && !ADDRESS_RE.test(manual)) {
    return { ok: false, error: 'Phone address must look like 192.168.1.50:5555 (or leave it blank to find the phone automatically).' };
  }
  if (!fs.existsSync(adb)) return { ok: false, error: 'adb.exe was not found next to scrcpy.exe.' };

  let serial;
  if (manual) {
    log(`Connecting to ${manual}...\n`);
    const r = await runAdb(adb, ['connect', manual]);
    log(`${r.text}\n`);
    if (!/connected to/i.test(r.text) || /failed|unable|cannot|refused/i.test(r.text)) {
      return { ok: false, error: 'Could not connect to the phone. Check the address, that both are on the same Wi-Fi, and that Wireless debugging is on. Or clear the address to find the phone automatically.' };
    }
    serial = manual;
  } else {
    const found = await findPhone(adb, log, String(s.androidSerial || '').trim());
    if (found.error) return { ok: false, error: found.error, needsPair: found.needsPair, choose: found.choose };
    serial = found.serial;
  }

  const size = [1280, 1920, 2560].includes(Number(String(s.resolution).split('x')[0])) ? Number(String(s.resolution).split('x')[0]) : 1920;
  const fps = [30, 60].includes(Number(s.fps)) ? Number(s.fps) : 30;
  const args = ['--window-title=Nek Airplay - Android', `--max-size=${size}`, `--max-fps=${fps}`];
  args.push(`--serial=${serial}`);
  if (s.fullscreen) args.push('--fullscreen');

  const env = { ...process.env };
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'Path';
  env[pathKey] = `${dir}${path.delimiter}${env[pathKey] || ''}`;

  log(`Using: ${exe}\nOptions: ${args.join(' ')}\n\n`);
  // windowsHide must stay off: on Windows it also hides the video window.
  const proc = spawn(exe, args, { env, windowsHide: false, cwd: dir });
  child = proc;
  const onData = (d) => log(d.toString());
  proc.stdout.on('data', onData);
  proc.stderr.on('data', onData);
  const finished = (message) => {
    if (child !== proc) return;
    child = null;
    log(`\n${message}\n`);
    onStatus(false);
  };
  proc.on('error', (err) => finished(`Could not start scrcpy: ${err.message}`));
  proc.on('exit', (code) => finished(`Android mirroring stopped (code ${code ?? 'killed'}).`));
  onStatus(true);
  return { ok: true };
}

function stop() {
  if (child) child.kill();
}

// After pairing, connect to the phone that was just paired (same IP as its pairing screen) so that
// phone, and not another one, is the one that gets mirrored. Returns its adb serial, or '' if not seen yet.
async function connectPairedPhone(adb, pairingAddress) {
  const host = String(pairingAddress).replace(/:\d+$/, '');
  for (let attempt = 0; attempt < 15; attempt++) {
    const svc = (await mdnsServices(adb, 'connect')).find((x) => x.address.replace(/:\d+$/, '') === host);
    if (svc) {
      const c = await runAdb(adb, ['connect', svc.address]);
      if (/connected to/i.test(c.text)) return svc.address;
    }
    await sleep(800);
  }
  return '';
}

// Wireless pairing (Android 11+): "Wireless debugging > Pair device with pairing code" on the phone.
// The pairing address is found automatically while that screen is open, so only the code is needed.
async function pair(savedPath, address, code) {
  const exe = find(savedPath);
  if (!exe) return { ok: false, text: NOT_FOUND };
  const adb = path.join(path.dirname(exe), 'adb.exe');
  if (!fs.existsSync(adb)) return { ok: false, text: 'adb.exe was not found next to scrcpy.exe.' };
  address = String(address || '').trim();
  code = String(code || '').trim();
  if (!/^\d{6}$/.test(code)) return { ok: false, text: 'Pairing code must be the 6 digits shown on the phone.' };

  if (address) {
    if (!ADDRESS_RE.test(address) || !address.includes(':')) {
      return { ok: false, text: 'Pairing address must look like 192.168.1.50:37000 (or leave it blank to find it automatically).' };
    }
  } else {
    await runAdb(adb, ['start-server']);
    for (let attempt = 0; attempt < 8 && !address; attempt++) {
      const svc = (await mdnsServices(adb, 'pairing'))[0];
      if (svc) address = svc.address; else await sleep(1000);
    }
    if (!address) {
      return {
        ok: false,
        text:
          'Could not see the phone\'s pairing screen. On the phone open Settings > Developer options > Wireless debugging > ' +
          '"Pair device with pairing code" and keep that screen open, then try again. ' +
          'Both devices must be on the same Wi-Fi. If it still fails, open "Advanced" and type the pairing address shown on the phone.',
      };
    }
  }
  const r = await runAdb(adb, ['pair', address, code]);
  const ok = /successfully paired/i.test(r.text);
  const serial = ok ? await connectPairedPhone(adb, address) : '';
  return { ok, text: r.text || 'No answer from adb.', serial };
}

// QR pairing: the phone scans a code shown by the app (Wireless debugging > Pair device with QR code).
// The phone then advertises a pairing service carrying the name from the code, and we pair with the
// secret from the code. Nothing to type. One session at a time.
let qrSession = null;

function qrBegin(savedPath, onDone) {
  qrCancel();
  const exe = find(savedPath);
  if (!exe) return { ok: false, text: NOT_FOUND };
  const adb = path.join(path.dirname(exe), 'adb.exe');
  if (!fs.existsSync(adb)) return { ok: false, text: 'adb.exe was not found next to scrcpy.exe.' };
  const name = `nek-${crypto.randomBytes(3).toString('hex')}`;
  const password = crypto.randomBytes(8).toString('hex');
  const session = { cancelled: false };
  qrSession = session;
  (async () => {
    await runAdb(adb, ['start-server']);
    const deadline = Date.now() + 3 * 60 * 1000;
    while (!session.cancelled && Date.now() < deadline) {
      const svc = (await mdnsServices(adb, 'pairing')).find((x) => x.name === name);
      if (svc) {
        const r = await runAdb(adb, ['pair', svc.address, password]);
        const ok = /successfully paired/i.test(r.text);
        const serial = ok && !session.cancelled ? await connectPairedPhone(adb, svc.address) : '';
        if (!session.cancelled) onDone({ ok, text: r.text || 'No answer from adb.', serial });
        break;
      }
      await sleep(1000);
    }
    if (!session.cancelled && Date.now() >= deadline) onDone({ ok: false, text: 'QR code timed out. Open the QR section again for a new code.' });
    if (qrSession === session) qrSession = null;
  })();
  return { ok: true, payload: `WIFI:T:ADB;S:${name};P:${password};;` };
}

function qrCancel() {
  if (qrSession) { qrSession.cancelled = true; qrSession = null; }
}

module.exports = { start, stop, pair, qrBegin, qrCancel, listPhones, find, parseDevices, parseMdns, findPhone, readyPhones, isRunning: () => Boolean(child) };
