// Turns UI settings into uxplay.exe command-line options.
const RESOLUTIONS = ['1280x720', '1920x1080', '2560x1440'];
const FRAMERATES = [30, 60];

function buildArgs(s = {}) {
  const name = String(s.name || '').trim().slice(0, 40) || 'Uniqq PC';
  if (name.startsWith('-')) throw new Error('Receiver name cannot start with "-".');

  const resolution = RESOLUTIONS.includes(s.resolution) ? s.resolution : '1920x1080';
  const fps = FRAMERATES.includes(Number(s.fps)) ? Number(s.fps) : 30;

  const args = [
    '-n', name,
    '-nh',                   // don't append @hostname to the name
    '-p', '35000',           // fixed ports 35000-35002 (TCP and UDP)
    '-s', resolution,
    '-fps', String(fps),
    '-vs', 'd3d11videosink', // Alt+Enter toggles fullscreen
  ];

  const pin = String(s.pin || '').trim();
  if (pin) {
    if (!/^\d{4}$/.test(pin)) throw new Error('PIN must be exactly 4 digits.');
    args.push('-pin', pin);
  }
  if (s.fullscreen) args.push('-fs');
  if (s.lowLatency !== false) args.push('-vsync', 'no'); // video/audio play as soon as they arrive

  return args;
}

module.exports = { buildArgs };
