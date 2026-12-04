// Stops the build with a clear message if the bundled uxplay folder is missing.
const fs = require('fs');
const path = require('path');
const exe = path.join(__dirname, '..', 'uxplay', 'uxplay.exe');
if (!fs.existsSync(exe)) {
  console.error(
    '\nERROR: uxplay\\uxplay.exe not found in the project folder.\n' +
    'Open the MSYS2 UCRT64 terminal and run:\n' +
    '  cd /c/Users/lenovo/Desktop/nekairplay\n' +
    '  bash scripts/prepare-uxplay.sh\n' +
    'then run npm run dist again.\n'
  );
  process.exit(1);
}
