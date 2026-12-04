const { REPO, FALLBACK_FILE, getReleaseInfo } = require('./_github');

// Sends the visitor to the installer on your GitHub Release. GitHub does the counting.
module.exports = async (req, res) => {
  let url = `https://github.com/${REPO}/releases/latest/download/${encodeURIComponent(FALLBACK_FILE)}`;
  try {
    url = (await getReleaseInfo()).url;
  } catch {
    // GitHub API unavailable: use the fallback link above.
  }
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
  res.statusCode = 302;
  res.setHeader('Location', url);
  res.end();
};
