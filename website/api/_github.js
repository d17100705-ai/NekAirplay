// Shared helper. Files starting with "_" in /api are not exposed as endpoints.
const REPO = process.env.GITHUB_REPO || 'd17100705-ai/NekAirplay';
const FALLBACK_FILE = process.env.FALLBACK_FILE || 'NekAirplay-Setup-0.1.0.exe';

async function getReleaseInfo() {
  const headers = { 'User-Agent': 'nek-airplay-site', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers });
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  const releases = (await res.json()).filter((r) => !r.draft);

  // Lifetime total: every installer (.exe) download across all releases.
  let total = 0;
  for (const r of releases) {
    for (const a of r.assets || []) {
      if (/\.exe$/i.test(a.name)) total += a.download_count || 0;
    }
  }

  const latest = releases.find((r) => !r.prerelease) || releases[0];
  if (!latest) throw new Error('No release found');
  const exes = (latest.assets || []).filter((a) => /\.exe$/i.test(a.name));
  const asset = exes.find((a) => /setup/i.test(a.name)) || exes[0];
  if (!asset) throw new Error('No installer attached to the latest release');

  const prefix = `https://github.com/${REPO}/releases/download/`;
  if (!String(asset.browser_download_url).startsWith(prefix)) throw new Error('Unexpected download URL');

  return {
    version: String(latest.tag_name || '').replace(/^v/i, ''),
    name: asset.name,
    url: asset.browser_download_url,
    size: asset.size || 0,
    latestDownloads: asset.download_count || 0,
    total,
  };
}

module.exports = { REPO, FALLBACK_FILE, getReleaseInfo };
