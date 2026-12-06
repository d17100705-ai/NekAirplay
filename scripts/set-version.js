// Saves a version into package.json (and package-lock.json). Used by build-setup.bat.
// Exit codes: 0 saved, 1 error, 2 invalid version (the batch file asks again).
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const version = String(process.argv[2] || '').trim().replace(/^v/i, '');

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.log('Invalid version. Use three numbers separated by dots, for example 2.0.0');
  process.exit(2);
}

function update(name, required) {
  const file = path.join(root, name);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (!required) return null;
    console.error(`ERROR: cannot read ${file}: ${err.message}`);
    process.exit(1);
  }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);   // BOM
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  let json;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    if (!required) return null;
    console.error(`ERROR: ${file} is not valid JSON: ${err.message}`);
    process.exit(1);
  }
  json.version = version;
  if (json.packages && json.packages['']) json.packages[''].version = version;
  try { fs.chmodSync(file, 0o666); } catch { /* clears a read-only flag when possible */ }
  try {
    fs.writeFileSync(file, JSON.stringify(json, null, 2).replace(/\n/g, eol) + eol);
  } catch (err) {
    if (!required) return null;
    console.error(`ERROR: cannot write ${file}: ${err.message}`);
    console.error('Close any program that has it open (editor, OneDrive sync) and try again.');
    process.exit(1);
  }
  return file;
}

const saved = update('package.json', true);
update('package-lock.json', false);

// Read it back to be sure it really was saved.
const check = JSON.parse(fs.readFileSync(saved, 'utf8').replace(/^\uFEFF/, '')).version;
if (check !== version) {
  console.error(`ERROR: wrote ${version} but package.json still says ${check}.`);
  process.exit(1);
}
console.log(`Saved version ${version} to ${saved}`);
