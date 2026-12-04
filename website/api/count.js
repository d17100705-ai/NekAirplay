const { getReleaseInfo } = require('./_github');

module.exports = async (req, res) => {
  try {
    const info = await getReleaseInfo();
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
    res.status(200).json({ version: info.version, size: info.size, downloads: info.total });
  } catch {
    res.setHeader('Cache-Control', 'public, s-maxage=60');
    res.status(200).json({ version: null, size: null, downloads: null });
  }
};
