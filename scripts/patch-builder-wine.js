'use strict';
/**
 * Linux build machine par Wine se NSIS uninstaller nikaalna aksar crash
 * karta hai (wine 9: free(): invalid pointer; wine 11 toolset: ntdll load
 * fail). electron-builder ke paas JS UninstallerReader pehle se hai jo
 * macOS par istemal hota hai — ye patch Linux par bhi wahi raasta lagata
 * hai. Installer khud bilkul standard NSIS rehta hai.
 */
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'node_modules', 'app-builder-lib',
  'out', 'targets', 'nsis', 'NsisTarget.js');
let src = fs.readFileSync(file, 'utf8');
const wineBranch = `        else {
            const wineVm = new WineVm_1.WineVmManager((_a = packager.config.toolsets) === null || _a === void 0 ? void 0 : _a.wine);
            await wineVm.exec(installerPath, [], { env: { __COMPAT_LAYER: "RunAsInvoker" } });
        }`;
const jsBranch = `        else {
            await nsisUtil_1.UninstallerReader.exec(installerPath, uninstallerPath);
        }`;
if (src.includes(jsBranch)) {
  console.log('builder wine patch: pehle se laga hai');
} else if (src.includes(wineBranch)) {
  src = src.replace(wineBranch, jsBranch);
  fs.writeFileSync(file, src);
  console.log('builder wine patch: lag gaya (JS UninstallerReader)');
} else {
  console.error('builder wine patch: NsisTarget.js ki shakal badal gayi hai, patch nahi laga');
  process.exit(1);
}
