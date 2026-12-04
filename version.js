// Version comparison and release parsing for the updater (no Electron needed).
function parts(v) {
  return String(v).replace(/^v/i, '').split('-')[0].split('.').map((n) => Number(n) || 0);
}

function isNewer(candidate, current) {
  const a = parts(candidate);
  const b = parts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

// Returns the installer in a GitHub release, or null if there is none.
function pickUpdate(release, repo) {
  const asset = (release.assets || []).find((a) => /^[\w.-]*setup[\w.-]*\.exe$/i.test(a.name));
  if (!asset) return null;
  const url = String(asset.browser_download_url);
  if (!url.startsWith(`https://github.com/${repo}/releases/download/`)) return null;
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || '');
  return {
    version: String(release.tag_name || '').replace(/^v/i, ''),
    name: asset.name,
    url,
    size: asset.size || 0,
    sha256: digest ? digest[1].toLowerCase() : null,
  };
}

module.exports = { isNewer, pickUpdate };
