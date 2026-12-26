/* 0.1.18 forensic: 0.1.16 install par saari apps band honay ki report.
   Pakki khami: sflowCloseProcesses sirf folder prefix dekhta tha —
   shared folder (D:\Software) ho to us folder ki har app band hoti,
   aur guard folder poora rename/delete kar sakta tha. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const nsh = fs.readFileSync(path.join(root, 'build/installer.nsh'), 'utf8');
const pkg = require('../package.json');

test('0.1.18: version ek', () => {
  assert.equal(pkg.version, '0.1.18');
  assert.equal(require('../src/core/version').CURRENT_VERSION, '0.1.18');
});

test('0.1.18: process band sirf apni exe naam + folder, dusri apps nahi', () => {
  assert.match(nsh, /\$\$_\.Name -eq 'S Flow Studio\.exe' -and \$\$_\.ExecutablePath\.StartsWith/);
  const close = nsh.slice(nsh.indexOf('!macro sflowCloseProcesses'), nsh.indexOf('!macroend', nsh.indexOf('!macro sflowCloseProcesses')));
  assert.doesNotMatch(close, /taskkill|shutdown|Restart-Computer|Stop-Computer/i);
});

test('0.1.18: shared folder guard fail, rename/delete nahi', () => {
  assert.match(nsh, /Where-Object \{ \$\$_\.Name -notin @\('S Flow Studio\.exe','Uninstall S Flow Studio\.exe'\) \}/);
  assert.match(nsh, /shared folder/);
});

test('0.1.18: restart/shutdown code kahin nahi', () => {
  assert.doesNotMatch(nsh, /shutdown\.exe|Restart-Computer|Stop-Computer|ExitWindows|InitiateSystemShutdown/i);
  assert.match(nsh, /-0\.1\.18/);
});
