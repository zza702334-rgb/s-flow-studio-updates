# S Flow Studio

**Version 0.1.11**

S Flow Studio ek Windows app hai jisme aap apne alag alag Google Flow accounts
ek hi jagah, alag alag profiles mein chala sakte hain. Har account apni jagah
alag rehta hai — ek account ka login, credits aur videos dusre account se mix
nahi hote.

App ka design bilkul wahi hai jo preview mein pasand kiya gaya tha — wahi rang,
wahi crystal orange/white **S** logo. Design badla nahi gaya.

---

## App mein kya kya hai

- **Alag alag accounts, alag alag profiles** — har account ki apni profile,
  apna login, apne credits.
- **Google Flow** har profile ke andar khulta hai.
- **Credits ka hisaab** har account ke saath saaf dikhta hai.
- **Video library** — banayi gayi videos ek jagah jama hoti hain.
- **Server AI 2K / 4K Upscale** — asal AI server par video bara karega,
  PC par load nahi parega (server lagne par settings mein address + token).
- **PC AI 2K (halka mode)** — optional, Real-ESRGAN isi PC par halki
  priority se; khud kabhi shuru nahi hota.
- **Fast 2K** — sirf size bara, AI nahi.
- **Automatic update** — naya version aye to app khud update ho jati hai.

---

## Install kaise karen

1. `S-Flow-Studio-Setup-0.1.11.exe` file chalayen.
2. Installer khulega — install ki jagah aap khud chun sakte hain.
3. Install mukammal hone par Desktop aur Start Menu mein **S Flow Studio**
   ka shortcut ban jayega.

> **Ek saaf baat:** pehli dafa Windows "Windows protected your PC" wali
> warning dikha sakta hai, kyunke app par abhi paid digital signature nahi
> hai. Ye aam baat hai — **More info → Run anyway** dabane se app chal jayegi.

---

## Account add karna aur Google login

1. App kholen aur **Add Account** dabayen.
2. Account ko naam den (masalan `Flow-1`, `Flow-2`).
3. Nayi profile khulegi — wahan **Google login aap khud karen ge**, bilkul
   aam browser ki tarah.
4. Login ho jane ke baad usi profile mein Google Flow khul jayega.

Saaf baatein:

- App aap ka Google password **nahi maangti aur nahi rakhti**. Login seedha
  Google ke page par hota hai.
- Har profile ka login alag hai. Ek profile mein login karne se dusri profile
  login nahi hoti.
- Jitne accounts chahiyein, utni profiles bana sakte hain.

---

## Credits — saaf aur seedhi baat

- Har account ke credits **bilkul alag** hain. Ek account ke credits dusre
  account mein istemal nahi hote — **pooled (mile hue) credits nahi hain**.
- Credits aap **khud manual** `+` aur `−` se kam/zyada karte hain, jab aap
  Flow mein video banayen to yahan hisaab mila len.
- Har account ke credits **rozana 50 par reset** ho jate hain.
- App **khud-ba-khud account switch nahi karti**. Kaunsa account istemal
  karna hai, ye faisla hamesha aap ka hai.

Ye hisaab sirf aap ki sahulat ke liye app ke andar hai — asal credits Google
Flow ke andar hi hote hain.

---

## Video banana, library aur 2K upscale — test ka tareeqa

1. Kisi account ki profile kholen, Google Flow mein video banayen.
2. Video download karke app ki **Library** mein layen.
3. Library mein video chunen, mode chunen (**Server AI 2K** asal raasta hai) aur upscale dabayen.
4. Upscale chalte hue **progress (percent)** saaf dikhega. Beech mein rokna
   ho to **Cancel** dabayen.
5. Mukammal hone par nayi file library mein `*_2K.mp4` naam se ban jayegi
   (masalan `meri-video_2K.mp4`). Asal video waisi ki waisi rehti hai,
   delete nahi hoti.

### Upscale ke baare mein bilkul saaf baat

Teen mode hain, teeno ke naam alag aur saaf hain:

1. **Server AI 2K / 4K (asal raasta)** — video AI server par jati hai,
   wahan asal AI (Real-ESRGAN) se bari hoti hai, tayyar video wapas
   download ho jati hai. **Tumhare PC par koi load nahi parta, lag nahi
   hoga.** Abhi server deploy nahi hua; jab lagega to player ke neeche
   settings mein server ka address aur token dalna hoga. Us se pehle ye
   mode saaf error dega ke server tayyar nahi — jhoota kaam nahi dikhayega.
2. **PC AI 2K/4K Halka (default PC mode)** — Real-ESRGAN isi PC par
   chalta hai, lekin shart ke mutabiq PC lag nahi karega: halki (low)
   process priority, chhota tile (128), sirf 1 thread, aur kaam chhote
   chunks mein ek ek karke hota hai — **Pause/Resume** bhi hai, pause par
   PC bilkul free ho jata hai. Ye khud kabhi shuru nahi hota, sirf
   tumhare dabane par. GPU (Vulkan) chahiye; na mile to saaf error aayega.
   **PC AI Full** alag button hai — tez hai lekin zyada load dalta hai,
   sirf tum chuno to chalta hai. Output exact 2K/4K blurred-pad ke saath
   (crop nahi, kaale kinare nahi), awaz original wali.
3. **Fast 2K (AI nahi)** — sirf ffmpeg se size 2560×1440 ho jata hai.
   Tez hai, lekin AI wali safai nahi milti.

AI upscale asal (native) 2K/4K nahi hota — jo detail original mein nahi
thi, AI use samajh kar banata hai.

### Server AI contract (server isi par bane ga)

Har request par `Authorization: Bearer <token>` (sirf `/health` baghair):

| Request | Jawab |
|---------|-------|
| `GET /health` | `{ok, service, version, gpu, model, ...}` |
| `POST /jobs` multipart: `video`=file, `target`=`2K` ya `4K` | `202 {id, status:"queued", stage, stage_message, progress, target, error, result_ready}` |
| `GET /jobs/{id}` (app har 2 second poll karti hai) | `{id, status: queued/running/done/error, stage, stage_message (Roman Urdu), progress: 0-100, target, error, result_ready}` |
| `GET /jobs/{id}/result` | MP4 download; tayyar na ho to `409`, job na mile to `404` |

Error jawab: `{"detail": "Roman Urdu wajah"}` — token ghalat `401`,
video limit se bari `413`. App upload progress, server ka
`stage_message` + progress, aur download progress dikhati hai. Token
sirf tumhare PC par encrypted save hota hai, kahin bheja/log nahi hota
(sirf tumhare apne server ko Authorization header mein jata hai).

**Kai servers (fallback):** settings mein ek se zyada server add kar sakte
ho (naam + address + token), masalan apne alag providers/accounts. App
tartib se try karti hai: pehla server limit/quota (429/503) par ruk jaye
ya health check fail ho to agla server khud lag jata hai, aur status mein
saaf dikhta hai ke kaun sa server kaam kar raha hai. Ek server ek hi dafa
try hota hai, loop nahi banta. Token ghalat (401) ya video limit se bari
(413) ho to app wahin ruk kar wajah batati hai.

---

## Automatic update

- App khulne par, internet maujood ho to, app khud update server se naya
  version check karti hai:
  `https://s-flow-studio-updates.zza702334.workers.dev/stable/latest.json`
- Naya version mile to download khud shuru hota hai aur **MB aur percent
  progress** saaf nazar ata hai, taake pata chale download ho raha hai ya
  ruk gaya.
- Aap ko alag se koi "Check Update" button dabane ki zaroorat nahi.
- Download mukammal aur check (verify) hone ke baad hi update lagta hai.

---

## Aap ka data kahan save hota hai

Phase 1 ke design ke mutabiq saara data aap ke apne computer par, app ke
data folder mein rehta hai (aam tor par
`C:\Users\<aap-ka-naam>\AppData\Roaming\S Flow Studio\` ke andar):

- **profiles** — har account ki alag profile aur us ka login session
- **accounts** — account ke naam aur credits ka hisaab
- **library** — aap ki videos aur un ki `*_2K.mp4` copies

Data kisi server par upload nahi hota. App uninstall karne se ye data
khud-ba-khud delete nahi hota, taake galti se accounts aur videos zaya na hon.

---

## Abhi ki limits (phase 1)

- Server AI abhi deploy nahi hua — settings mein address/token lagne par chalega.
- PC AI optional halka mode hai; asal raasta Server AI hai.
- Credits manual hain — app Flow ke asal credits khud parh kar nahi lati.
- Account khud-ba-khud switch nahi hota, aur credits pooled nahi hain.
- Pehli install par Windows SmartScreen warning aa sakti hai (signature
  abhi nahi hai).
- Sirf Windows (64-bit) ke liye hai.

## Agle steps

1. Bina-card AI server (pehle Hugging Face ZeroGPU) deploy karke app settings mein address + token lagana. Card wala raasta nahi lena.
2. Zafar ke PC par asal test: login, Flow video, library, Server AI 2K/4K, update.
3. Us ke baad jo kami nikle, ek ek karke fix.

---

## Developer commands

> Note: ye commands phase 1 ke planned commands hain. `package.json`
> coordinator ki taraf se banta hai — jab wo maujood ho, yehi commands
> chalein ge.

```bash
npm install     # dependencies lagana
npm start       # app dev mode mein chalana
npm test        # tests chalana
npm run dist    # Windows installer banana: dist/S-Flow-Studio-Setup-0.1.11.exe
node scripts/check-env.js   # machine ki tooling check (node, wine, ffmpeg...)
```

Packaging ki poori tafseel (electron-builder config, installer kahan banega,
ffmpeg bundling, Real-ESRGAN note) `packaging-notes.md` mein hai.
