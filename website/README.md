# Nek Airplay website

Static page + two small Vercel functions. No database needed.

- `public/index.html` the download page
- `api/download.js` redirects to the installer on the latest GitHub Release (GitHub counts the download)
- `api/count.js` returns GitHub's download total, cached for 5 minutes

Optional environment variables (Vercel > Settings > Environment Variables):

| Name | Purpose |
|---|---|
| `GITHUB_REPO` | Defaults to `d17100705-ai/NekAirplay` |
| `FALLBACK_FILE` | Installer file name used if GitHub's API is unreachable |
| `GITHUB_TOKEN` | Optional. Raises GitHub's API rate limit. A token with no extra permissions is enough for a public repo |
