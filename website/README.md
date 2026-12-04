# Nek Airplay website

Static site in `public/` plus two small Vercel functions in `api/`:

- `api/download.js` sends visitors to the newest installer on your GitHub release.
- `api/count.js` returns the version, installer size and total download count shown on the page.

Both read from the GitHub repo `d17100705-ai/NekAirplay` (change it with the `GITHUB_REPO` environment variable in Vercel, or edit `api/_github.js`).

## Deploy on Vercel
1. Put this folder in a GitHub repo and import it in Vercel.
2. Framework Preset: Other. Leave build settings empty.
3. Click Deploy.

Attach your installer (an `.exe` with "setup" in the name) to a GitHub release so the Download button works.
