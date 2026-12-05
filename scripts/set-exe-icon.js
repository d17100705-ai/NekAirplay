// electron-builder hook: stamp build/icon.ico into the app's .exe.
// "signAndEditExecutable": false skips this step (it needs symlink rights on Windows),
// which leaves the default Electron atom icon on the exe and on the desktop shortcut.
const path = require('path');

exports.default = async function setExeIcon(context) {
  if (context.electronPlatformName !== 'win32') return;
  const exe = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const icon = path.join(context.packager.projectDir, 'build', 'icon.ico');
  try {
    const mod = await import('rcedit');
    const rcedit = mod.rcedit || mod.default;
    await rcedit(exe, { icon });
    console.log(`  • icon set on ${path.basename(exe)}`);
  } catch (err) {
    console.warn(`  • WARNING: could not set the exe icon (${err.message}). The shortcut will show the default icon.`);
  }
};
