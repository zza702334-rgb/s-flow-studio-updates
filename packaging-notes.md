# S Flow Studio — Packaging Notes (Phase 1)

Ye notes coordinator ke liye hain. `package.json` coordinator ki zimmedari hai —
ye file sirf exact config tajweez karti hai, khud kuch publish/deploy nahi karti.

- App: **S Flow Studio**, version **0.1.0**, Electron, Windows NSIS installer
- Installer ka naam: `S-Flow-Studio-Setup-0.1.0.exe`
- Update manifest: `https://s-flow-studio-updates.zza702334.workers.dev/stable/latest.json`
- Payment card / Cloudflare R2 **nahi** istemal hoga. Installer file free release
  hosting par jayegi, Cloudflare manifest us ki taraf point karega.
- Design exact approved preview hai, redesign nahi. Logo exact crystal orange/white
  S wali file se icon bana hai (neeche dekhen).

---

## 1. Is VM ki tooling (2026-12-24 ko asal check)

| Tool | Nateeja |
|---|---|
| Node.js | **v24.22.1** maujood |
| npm | **10.9.4** maujood |
| Wine | **nahi hai** (`wine: command not found`) |
| ImageMagick (`convert`/`magick`) | **nahi hai** |
| Python | 3.12.3 maujood |
| Python PIL (Pillow) | **10.2.0 maujood** — icon isi se bana |
| ffmpeg | **9.1** maujood (`/usr/bin/ffmpeg`, Linux build — sirf dev test ke liye, Windows bundle ke liye nahi) |
| OS / arch | Linux x86_64, 4 CPU, disk ~144G free |
| Docker/Podman | nahi hai |

Dobara check karne ke liye: `node scripts/check-env.js`

## 2. Icon (ban chuka, verify shuda)

Source logo (exact file, koi redesign/crop nahi):
`~/workspace/imagine_media/media-generation-s-flow-studio-logo-spectacular-0-a148dc9c-ef4a-4534-8f6f-5ef6114f5ea0.webp`
— 1600×1600, RGB, **alpha nahi hai** (safed background logo mein baked hai).

Banayi gayi files (Python PIL, LANCZOS resize, poora square frame jaisa tha waisa):

| File | Size | Verification |
|---|---|---|
| `build/icon.png` | 512×512, 372,790 bytes | `file`: PNG image data, 512 x 512, 8-bit/color RGB |
| `build/icon.ico` | 155,374 bytes, 7 sizes: 16, 24, 32, 48, 64, 128, 256 | `file`: MS Windows icon resource - 7 icons; PIL se har size wapas parh kar verify |

Saaf baatein / limits:

- Logo mein transparency nahi, is liye taskbar/desktop par icon **safed square**
  ke andar dikhega. Transparent version chahiye to wo alag approved logo file se
  banna hoga — is phase mein logo change nahi kiya gaya.
- Logo bohat detailed hai; 16×16 par S ki bareek tafseel dhundli hogi. Ye asal
  logo ki had hai, chhota simplified icon banana redesign hota, is liye nahi banaya.
- electron-builder ke liye `build/icon.ico` (Windows) aur `build/icon.png`
  (512×512) dono standard jagah par hain.

## 3. electron-builder config (coordinator `package.json` mein lagaye)

```json
{
  "name": "s-flow-studio",
  "version": "0.1.0",
  "productName": "S Flow Studio",
  "description": "S Flow Studio — alag alag Google Flow accounts, ek hi app mein",
  "main": "src/main.js",
  "scripts": {
    "start": "electron .",
    "test": "node --test test/",
    "dist": "electron-builder --win nsis --x64",
    "pack": "electron-builder --win --dir --x64"
  },
  "build": {
    "appId": "com.sflowstudio.app",
    "productName": "S Flow Studio",
    "asar": true,
    "directories": {
      "buildResources": "build",
      "output": "dist"
    },
    "files": [
      "package.json",
      "src/**/*",
      "assets/**/*"
    ],
    "extraResources": [
      {
        "from": "resources/ffmpeg",
        "to": "ffmpeg",
        "filter": ["ffmpeg.exe", "LICENSE*", "README*"]
      }
    ],
    "win": {
      "target": [
        { "target": "nsis", "arch": ["x64"] }
      ],
      "icon": "build/icon.ico",
      "artifactName": "S-Flow-Studio-Setup-${version}.exe"
    },
    "nsis": {
      "oneClick": false,
      "perMachine": false,
      "allowToChangeInstallationDirectory": true,
      "allowElevation": true,
      "createDesktopShortcut": true,
      "createStartMenuShortcut": true,
      "shortcutName": "S Flow Studio",
      "installerIcon": "build/icon.ico",
      "uninstallerIcon": "build/icon.ico",
      "deleteAppDataOnUninstall": false
    }
  }
}
```

Notes:

- **`appId` pehli release se pehle final kar len aur phir kabhi na badlen** —
  Windows install identity aur update pehchan isi se judi hoti hai.
  `com.sflowstudio.app` tajweez hai; coordinator confirm kare.
- `main` ka path (`src/main.js`) coordinator apne asal structure ke mutabiq rakhe.
- `files` mein `build/` nahi dalna — icon `buildResources` se jata hai.
  `assets/**/*` sirf tab rakhen jab assets folder asal mein app ke kaam ka ho.
- `deleteAppDataOnUninstall: false` jaan boojh kar hai: uninstall par profiles/
  library khud-ba-khud delete na hon. (Agar baad mein ye badalna ho to Zafar se
  pooch kar.)
- Code signing abhi nahi hai (certificate nahi). Nateeja: Windows SmartScreen
  pehli dafa "Windows protected your PC" warning dega, "More info → Run anyway"
  se chalega. Ye baat Zafar ko pehle se bata deni hai, chhupani nahi.
- `extraResources` ki wajah se `ffmpeg.exe` asar ke **bahar**
  `resources/ffmpeg/ffmpeg.exe` par jayega — executable asar ke andar se nahi
  chal sakta. App code path is tarah banaye:
  `path.join(process.resourcesPath, 'ffmpeg', 'ffmpeg.exe')`
  (dev mode mein `resources/ffmpeg/` folder se fallback).
- `resources/ffmpeg/` slot abhi khaali rakha jaye (sirf `.gitkeep` jaisi cheez
  coordinator chahe to). Windows ffmpeg binary **abhi download nahi karna** —
  neeche wali strategy ke mutabiq, hash verify karke, release build ke waqt.

## 4. Installer feasibility — is Linux VM mein banega ya nahi?

**Verdict: is VM mein abhi Windows NSIS installer NAHI ban sakta. Blocker: Wine maujood nahi.**

Wajah: electron-builder Linux/macOS se Windows NSIS target banate waqt exe ke
icon/version resources likhne (rcedit) aur NSIS installer banane ke liye Wine
maangta hai. Yahan `wine` installed nahi, Docker bhi nahi hai. Sirf
`npm run dist` chalane se build usi marhale par rukegi — ye andaza nahi,
electron-builder ki documented requirement hai.

Exact commands (jab route tay ho jaye):

```bash
cd ~/workspace/s-flow-studio-app
node scripts/check-env.js
npm install
npm test
npm run dist
# Nateeja: dist/S-Flow-Studio-Setup-0.1.0.exe
```

Routes (coordinator/Zafar chunein, is task mein koi route execute nahi hua):

1. **GitHub Actions `windows-latest` runner** (sab se saaf free raasta):
   repo mein workflow `runs-on: windows-latest`, `npm ci`, `npm test`,
   `npm run dist`, phir `dist/S-Flow-Studio-Setup-0.1.0.exe` ko release asset
   bana kar upload. Public repo par minutes free; private repo par free quota
   ke andar. Wine ki zaroorat hi nahi, asal Windows par build hota hai.
2. **Zafar ke apne Windows PC par build**: Node.js install karke wahi commands.
   Asal machine par test bhi wahin hoga, lekin har release us ke PC par munhasir.
3. **Is VM mein Wine install karna**: `sudo apt install wine64` jaisa qadam —
   bara download, sudo chahiye, aur phir bhi NSIS/rcedit kabhi kabhi Wine par
   ajeeb behave karta hai. Is task mein ye **nahi** kiya gaya (ijazat/scope se
   bahar tha). Agar ye route chuna jaye to pehle Zafar ki manzoori.

Teeno routes mein installer ka naam aur config upar wali hi rahegi.

## 5. Update system (packaging hissa)

- App khulne par (internet ho to) khud
  `https://s-flow-studio-updates.zza702334.workers.dev/stable/latest.json`
  check kare. Check Update button dabane par munhasir nahi.
- Manifest mein kam az kam ye fields hon (coordinator final kare):
  `version`, `url` (free release hosting par installer ka direct link),
  `sha256`, `size` (bytes), `notes`.
- Download ke dauran **MB aur percent progress** saaf dikhe.
- Install se pehle download shuda file ka **SHA-256 manifest se mila kar verify**
  ho; match na ho to install rok kar saaf error dikhaya jaye.
- NSIS `oneClick: false` hai, is liye silent update ke liye installer ko `/S`
  flag ke saath chalana hoga ya wizard dikhana hoga — coordinator ye faisla
  app code mein wazeh rakhe. (electron-updater ka apna `latest.yml` wala tareeqa
  is custom manifest se alag hai; dono ko mix na karen.)
- R2/card wala raasta bilkul nahi: installer free release hosting par,
  Cloudflare sirf chhota manifest deta hai.

## 6. Windows ffmpeg bundling strategy (abhi download NAHI karna)

Phase 1 upscale: ffmpeg `scale=2560:1440:flags=lanczos` se 2K, progress + cancel,
output `*_2K.mp4`. Saaf labeling: ye ffmpeg upscale hai, AI upscale nahi,
native 2K nahi (README mein bhi yahi likha hai).

Jab release build ka waqt aye:

- **Source**: sirf official/ma'roof static builds —
  `gyan.dev/ffmpeg/builds/` (Windows builds, "essentials" ya "full") ya
  BtbN ke GitHub releases (`github.com/BtbN/FFmpeg-Builds`, `win64` builds).
  Random sites se ffmpeg.exe kabhi nahi lena.
- **License — ye asal faisla hai, coordinator pehle tay kare:**
  - `libx264` (H.264 encode) GPL hai. Jo build libx264 rakhti hai (gyan.dev ki
    aam builds) wo **GPLv3** ke tehat aati hai: app ke saath license text,
    ffmpeg source ka offer/link, aur GPL shartein poori karni hongi.
  - **LGPL** build (BtbN `lgpl` variant) libx264 nahi rakhti; phir H.264 encode
    ke liye Windows ka `h264_mf` (Media Foundation) encoder ya koi aur raasta
    test karna hoga — quality/speed alag hogi, pehle asal test zaroori hai.
  - Dono surat mein `LICENSE` file `resources/ffmpeg/` mein installer ke andar
    jayegi (upar `extraResources` filter mein shamil hai).
- **Size**: static `ffmpeg.exe` aam tor par takreeban 70–90 MB uncompressed hota
  hai (build par munhasir); NSIS compression ke baad installer mein is ka hissa
  kafi kam ho jata hai, phir bhi installer Electron (~80–100 MB) + ffmpeg mila
  kar bara hoga. Exact size download ke waqt naap kar yahan likha jaye —
  andaza final na mana jaye.
- **Verification (lazmi, bundling se pehle)**:
  1. Publisher ki di hui SHA-256 (gyan.dev har build ke saath `.sha256` deta hai)
     se download shuda file ka hash milayen; record yahan likhen.
  2. Windows par `ffmpeg.exe -version` aur `ffmpeg.exe -encoders` chala kar
     confirm karen ke zaroori encoder (libx264 ya h264_mf) maujood hai.
  3. Ek asal chhoti video par 2560×1440 lanczos upscale test, phir hi bundle.
- Is task mein ffmpeg download **nahi** kiya gaya, sirf strategy likhi hai.

## 7. Real-ESRGAN (ncnn-vulkan) — phase 2 feasibility note

- Official source: `github.com/xinntao/Real-ESRGAN` releases —
  `realesrgan-ncnn-vulkan-*-windows.zip` (exe + models).
- Models: `realesrgan-x4plus` model file takreeban 64 MB ki hai; anime/x2 models
  mila kar package aur bara ho jata hai. Sirf zaroori model bundle karna hoga.
- **Vulkan GPU lazmi hai**: ncnn-vulkan build CPU par nahi chalti; Vulkan-capable
  GPU + sahi driver chahiye. Integrated GPU chalegi lekin sust hogi; kamzor/
  purane PC par fail ya bohat slow ho sakti hai — app ko pehle detect karke
  saaf batana hoga, chup chaap hang nahi.
- Video par matlab: har frame alag image bana kar upscale, phir dobara video
  jodna — waqt, disk aur frame-to-frame flicker, teeno asal masle hain.
- Isi liye phase 1 mein honest ffmpeg lanczos hai aur AI upscale **phase 2** hai.
  Phase 1 ki labeling mein "AI 2K" kabhi nahi likhna.

## 8. Accounts / credits (packaging se mutalliq saaf baatein)

- Har account ka alag profile; Google Flow login Zafar khud karega, app password
  nahi maangegi/rakhegi.
- Credits har account ke alag, manual `+`/`-`, rozana reset 50. Pooled nahi,
  auto account switch nahi. (App ke andar ki tafseel README mein hai.)
- Profiles/library/accounts ka data app ke user-data folder mein rehta hai;
  uninstall par delete nahi hota (upar `deleteAppDataOnUninstall: false`).

## 9. Phase 1.1 (2026-12-24) — design fixes + ffmpeg bundle + installer

Design fixes (approved preview exact rakhte hue):
- 4 steps ab 1440 width par ek hi row mein hain (hero grid 1.18fr/.82fr,
  steps nowrap + flex cards; 680px se neeche 2x2 wrap).
- Logo ke pearl-white square kinare khatam: hero aur header dono mein
  `mix-blend-mode:multiply` + `radial-gradient(circle closest-side, …)`
  feather mask. Logo artwork file bilkul nahi badli.
- Header status asal Electron app mein server connection dikhata hai
  ("Server se connect hai (server version 0.1.0)…") aur version `v0.1.0`;
  preview-mode text sirf browser fallback mein hai. Asal app chala kar
  screenshot se verify kiya gaya (`renderer-screenshot.png`).

Windows ffmpeg bundle (download + verify ho chuka):
- Source: gyan.dev official builds —
  `https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip`
  (redirect: `packages/ffmpeg-9.1-essentials_build.zip`), ffmpeg **9.1**
  essentials build, 2026-12-24 ko download.
- Publisher SHA-256 (`.zip.sha256` se): zip hash
  `b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd`
  — download shuda zip se **match verify** hua.
- `resources/ffmpeg/` mein rakha gaya: `ffmpeg.exe` (110,590,976 bytes,
  PE32+ x86-64 Windows, SHA-256
  `ed8f66cb877087a96f5bbb40a2944f0e764f2ad8870d5cb647360d912e62bc07`),
  `LICENSE` (GPLv3 — essentials build libx264 rakhti hai) aur `README.txt`.
  `ffprobe.exe`/`ffplay.exe` bundle nahi kiye (app ko sirf ffmpeg chahiye),
  size kam rakhne ke liye. Windows binary VM mein execute nahi kiya gaya;
  `ffmpeg.exe -version`/encoder aur asal upscale test Zafar ke PC par hoga.

Real-ESRGAN bundle (PC AI optional halka mode ke liye):
- Source: official xinntao GitHub release v0.2.5.0,
  `realesrgan-ncnn-vulkan-20220424-windows.zip` (45,474,481 bytes),
  SHA-256 `abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d`
  (publisher checksum maujood nahi, GitHub API digest null tha — ye hamara
  naapa hua hash hai).
- `resources/realesrgan/` mein: `realesrgan-ncnn-vulkan.exe` (6,161,408
  bytes, SHA-256 `07e49f7cbb4ede01ae4dd4c399d3a7e5846e3d2085c3128eff881e55cb7b1a0c`),
  `vcomp140.dll`, `models/realesrgan-x4plus.bin` (33,424,520 bytes,
  SHA-256 `713ee713b0353afaa27976f0563a64a5043bd70b9bd8936c2e26e25ebcdbcddf`)
  + `.param`, `LICENSE` (BSD-3, repo se), `README_windows.md`.
  Anime models bundle nahi kiye (size).
- VM smoke test: Ubuntu build chalaya, lekin VM mein Vulkan/GPU nahi —
  `vkCreateInstance failed -9`, `invalid gpu device`. AI is VM mein NAHI
  chala; asal test Zafar ke PC / server par hoga.
- PC AI kabhi auto-start nahi hota; low process priority + tile 256.
  Asal raasta Server AI hai (contract README mein), PC par load nahi.

Installer build (2026-12-24):
- Wine route genuine attempts: system wine 9.0 (wine64 + preloader + full
  suite) NSIS stub par `free(): invalid pointer` crash; electron-builder
  wine 11 toolset `ntdll.dll error c0000135`; wine32:i386 apt mirror par
  atka. Hal: `scripts/patch-builder-wine.js` builder ke JS
  UninstallerReader ko Linux par bhi lagata hai (macOS wala raasta).
  `npm run dist` pehle patch, phir electron-builder chalata hai.
  Code signing band hai (`signExecutable:false`), icon/metadata lagta hai.
- Installer: `dist/S-Flow-Studio-Setup-0.1.0.exe`, 184,610,255 bytes
  (~176 MB — Electron + ffmpeg 110 MB + Real-ESRGAN/model 39 MB).
- SHA-256: `ccda9287e75518358e24e65ef4a77c66eb7851470563fb05ef39421b41cc35d4`
- SHA-512 (hex): `ab2fbf9d5cd0be1d63f64c790813a61635146e32a76f5485d219e1631973a4e724868b4e747146a2d2ab1313d53860d2c364f64bea599abc768a579ec10cc68e`
- SHA-512 (base64): `qy+/nVzQvh1j9kx5CBOmFjUUbjKnb1SF0hnhYxlzpOckhotOdHFGotKrExPVOGDSw2T2S+pZmrx2ileewQzGjg==`
- win-unpacked mein verify: resources/ffmpeg/ffmpeg.exe + LICENSE,
  resources/realesrgan/realesrgan-ncnn-vulkan.exe + vcomp140.dll +
  models/realesrgan-x4plus.bin/.param + LICENSE maujood hain.
- Tests: 68/68 pass. Publish/upload kuch nahi hua.
- Bina-card chain: 1) Hugging Face ZeroGPU server, 2) one-time trial
  servers baad mein, 3) PC AI Halka optional aakhri fallback. Modal sirf
  tab jab user khud faisla badle; server list generic hai.
