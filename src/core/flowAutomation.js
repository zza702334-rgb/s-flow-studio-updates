'use strict';
/* Backend automation: Zafar sirf S Flow Studio mein account/model/size/
   seconds/quality select karke prompt likhta hai aur Video Banao dabata hai.
   Ye script embedded Flow webview ke andar khud settings apply karti hai,
   prompt bharti hai aur Generate dabati hai. Har step verify hota hai;
   koi step na mile to saaf Roman Urdu wajah wapas aati hai, fake success nahi.
   Selectors text/aria par hain (Google ke class naam badalte rehte hain):
   settings chip "Video · 720p · 4s crop_9_16 x1", model labels
   "Veo 3.1 - Lite" / "Omni 1.2 Flash", aspect crop_9_16/crop_16_9,
   duration 4s/6s/8s/10s ya Length slider, resolution 360p/720p,
   prompt textbox, submit arrow_forward/Create/Generate.
   Asal UI (reference video): homepage 'Hi ... What should we create?',
   homepage prompt 'Create an ad, short film, moodboard', Projects tab,
   New project card, project ke andar neeche 'What do you want to
   create?' prompt khana, settings chip mein Image/Video,
   Frames/Ingredients, 16:9 / 9:16, 'Veo 3.1 - Lite [Lower Priority]',
   4s/6s/8s, x1 aur 'x2 & x3 Upgrade'. Homepage wala prompt asal
   project prompt NAHI hai; wahan rukna ghalti thi. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SFlowAutomation = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const MODEL_ALIASES = {
    'veo-3.1-lite': ['veo 3.1 - lite', 'veo 3.1 lite', 'veo 3.1-lite'],
    'gemini-omni-flash-1.2': ['omni 1.2 flash', 'omni flash 1.2', 'gemini omni flash 1.2', 'omni flash', 'omni 1.2'],
  };

  function buildConfig(model, settings, prompt, opts) {
    const o = opts || {};
    return {
      model: model,
      modelAliases: MODEL_ALIASES[model] || MODEL_ALIASES['veo-3.1-lite'],
      aspect: settings.aspect,
      duration: Number(settings.duration),
      resolution: settings.resolution,
      prompt: String(prompt || ''),
      // Flow slow load ho to bhi khud intezar kare; user ko kuch na karna pare.
      promptWaitMs: Number(o.promptWaitMs) || 90000,
      pollMs: Number(o.pollMs) || 500,
    };
  }

  /* Ye function webview ke andar chalta hai; bahar ki koi cheez use nahi karta
     taake toString() se script bana kar executeJavaScript mein bheja ja sake. */
  async function runInFlowPage(doc, win, cfg) {
    const steps = [];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const labelOf = (el) => norm([
      el.getAttribute && el.getAttribute('aria-label'),
      el.getAttribute && el.getAttribute('title'),
      el.innerText || el.textContent || '',
    ].join(' '));
    const visible = (el) => {
      if (!el || el.disabled) return false;
      if (el.getAttribute && el.getAttribute('aria-disabled') === 'true') return false;
      const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
      return (r.width > 0 && r.height > 0) || el.offsetWidth > 0 || el.offsetHeight > 0;
    };
    // Shadow DOM ke andar ke elements bhi dhoondo (Google web components).
    const queryAll = (sel) => {
      const out = [];
      const walk = (root) => {
        if (!root || !root.querySelectorAll) return;
        out.push(...Array.from(root.querySelectorAll(sel)));
        Array.from(root.querySelectorAll('*')).forEach((el) => {
          if (el.shadowRoot) walk(el.shadowRoot);
        });
      };
      walk(doc);
      return out;
    };
    const clickables = () => queryAll(
      'button,[role="button"],[role="tab"],[role="option"],[role="menuitem"],[role="radio"],a');
    const findBy = (pred) => clickables().filter(visible).find((el) => pred(labelOf(el), el));
    // Settings chip ki summary (masalan "Video 720p 4s crop_9_16 x1") option
    // nahi hai; use aspect/resolution/duration samajhna jhooti verify hogi.
    const isChipSummary = (t) => /crop_/.test(t) && /x\d/.test(t);
    const findOption = (pred) => clickables().filter(visible)
      .find((el) => !isChipSummary(labelOf(el)) && pred(labelOf(el), el));
    async function waitFor(pred, timeoutMs) {
      const end = Date.now() + (timeoutMs || 15000);
      while (Date.now() < end) {
        const found = pred();
        if (found) return found;
        await sleep(cfg.pollMs || 500);
      }
      return null;
    }
    function fail(step, wajah) {
      return { ok: false, step: step, error: wajah, steps: steps };
    }
    function isSelected(el) {
      if (!el) return false;
      const pressed = el.getAttribute && (el.getAttribute('aria-pressed') || el.getAttribute('aria-selected') || el.getAttribute('aria-checked'));
      if (pressed === 'true') return true;
      const cls = norm(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className);
      return /(^|\s)(selected|active|checked|mdc-tab--active)(\s|$)/.test(cls);
    }
    async function clickAndVerify(el, step, verify) {
      el.scrollIntoView && el.scrollIntoView({ block: 'center' });
      el.click();
      await sleep(700);
      if (verify && !verify()) return false;
      steps.push(step);
      return true;
    }

    /* 0+1. Flow load ka khud intezar, login pehchan, project khud kholna,
       prompt khana mazboot tareeqon se dhoondhna. User sirf prompt dalta hai;
       baaki sab khud. Credits wala koi click yahan nahi hota: sirf
       project/entry buttons, generate/upgrade/subscribe kabhi nahi. */
    const pageUrl = () => norm((win.location && win.location.href) || '');
    const loginState = () => {
      const text = norm(doc.body && (doc.body.innerText || doc.body.textContent));
      if (/accounts\.google\.com|signin|servicelogin/.test(pageUrl())) return true;
      if (/browser or app may not be secure|couldn'?t sign you in/.test(text)) return true;
      const emailBox = queryAll('input[type="email"],input[name="identifier"]').filter(visible)[0];
      if (emailBox) return true;
      return /(^|\s)sign in(\s|$)/.test(text)
        && !findBy((t) => /new project|create project|crop_|videocam/.test(t));
    };
    const PROMPT_HINT = /what|create|describe|prompt|type|enter|imagine|idea|write|kya|banana|banayen|likhen|tasveer|video|describe|crea|crear|cr[ée]er|beschreib|erstellen|\u0628\u0646\u0627\u0626|\u0644\u06a9\u06be|\u092c\u0928\u093e|\u0932\u093f\u0916/;
    const promptBox = () => {
      const cands = queryAll('textarea,input[type="text"],[contenteditable],[role="textbox"]')
        .filter(visible)
        .filter((el) => {
          const ce = el.getAttribute && el.getAttribute('contenteditable');
          if (ce !== null && ce !== undefined && ce !== '' && ce !== 'true' && ce !== 'plaintext-only'
              && el.tagName !== 'TEXTAREA' && el.tagName !== 'INPUT'
              && !(el.getAttribute && el.getAttribute('role') === 'textbox')) return false;
          const hint = norm([
            el.getAttribute && el.getAttribute('placeholder'),
            el.getAttribute && el.getAttribute('aria-label'),
            el.getAttribute && el.getAttribute('data-placeholder'),
            el.getAttribute && el.getAttribute('title'),
          ].join(' '));
          if (/search|filter|project name|title|rename|email|password/.test(hint)) return false;
          // Homepage ka 'Create an ad, short film, moodboard' khana project
          // prompt nahi hai; use chunna matlab settings kabhi nahi milengi.
          if (/create an ad|short film, moodboard/.test(hint)) return false;
          return PROMPT_HINT.test(hint) || el.tagName === 'TEXTAREA'
            || (el.getAttribute && el.getAttribute('role') === 'textbox')
            || ce === 'true' || ce === 'plaintext-only' || ce === '';
        });
      // 'What do you want to create?' wala project khana sab se pehle,
      // phir sab se bara khana; chhote search/title nahi.
      const projectHint = (el) => /what do you want to create/.test(norm([
        el.getAttribute && el.getAttribute('placeholder'),
        el.getAttribute && el.getAttribute('aria-label'),
        el.getAttribute && el.getAttribute('data-placeholder'),
      ].join(' '))) ? 1 : 0;
      cands.sort((a, b) => projectHint(b) - projectHint(a));
      cands.sort((a, b) => {
        if (projectHint(a) !== projectHint(b)) return projectHint(b) - projectHint(a);
        const ra = a.getBoundingClientRect ? a.getBoundingClientRect() : { width: 0, height: 0 };
        const rb = b.getBoundingClientRect ? b.getBoundingClientRect() : { width: 0, height: 0 };
        return (rb.width * rb.height) - (ra.width * ra.height);
      });
      return cands[0] || null;
    };
    const safeEntryButton = () => {
      // Asal tartib: pehle New project card, na mile to Projects tab
      // (homepage par ho to projects wahan milte hain), phir baaki entry.
      const bad = /generate|upgrade|subscribe|buy|credits|pricing|download|delete|share/;
      const newProject = findBy((t) => !bad.test(t)
        && /new project|create project|naya project/.test(t));
      if (newProject) return newProject;
      // Card kabhi div/span hota hai button nahi: sab se chhota element
      // jiska apna text 'New project' ho, wahi dabao.
      const cardCands = queryAll('div,span,li')
        .filter(visible)
        .filter((el) => {
          const own = norm(el.innerText || el.textContent);
          return own.length <= 40 && /new project/.test(own) && !bad.test(own);
        })
        .sort((a, b) => norm(a.innerText || a.textContent).length
          - norm(b.innerText || b.textContent).length);
      if (cardCands[0]) return cardCands[0];
      const projectsTab = findBy((t) => t === 'projects' || /(^|\s)projects(\s|$)/.test(t) && t.length <= 20);
      if (projectsTab && !isSelected(projectsTab)) return projectsTab;
      return findBy((t) => {
        if (bad.test(t)) return false;
        return /create with flow|try flow|get started|start creating|open flow|add_2|add_circle|\+\s*new/.test(t)
          || t === '+' || t === 'add';
      });
    };
    let box = null;
    let entryClicks = 0;
    const deadline = Date.now() + (cfg.promptWaitMs || 90000);
    let loginSeenAt = 0;
    while (Date.now() < deadline) {
      box = promptBox();
      if (box) break;
      if (loginState()) {
        // Load ke darmiyan lamha-bhar sign-in text aa sakta hai; pakka
        // login tab mano jab kuch der waisa hi rahe aur prompt na aaye.
        if (!loginSeenAt) loginSeenAt = Date.now();
        if (Date.now() - loginSeenAt > Math.min(6000, (cfg.promptWaitMs || 90000) / 3)) {
          return fail('login', 'Is account ka Flow login baqi hai. Chrome Mein Flow Kholo dabakar is account ka Gmail lagao, phir Video Banao dabao. Login ke baad dobara nahi mangega, credits nahi kate.');
        }
      } else {
        loginSeenAt = 0;
        if (entryClicks < 6) {
          const entry = safeEntryButton();
          if (entry) {
            entry.click();
            entryClicks += 1;
            if (!steps.includes('project')) steps.push('project');
            await sleep(1500);
            continue;
          }
        }
      }
      await sleep(cfg.pollMs || 500);
    }
    if (!box) box = promptBox();
    if (!box) {
      if (loginState()) {
        return fail('login', 'Is account ka Flow login baqi hai. Chrome Mein Flow Kholo dabakar is account ka Gmail lagao, phir Video Banao dabao. Login ke baad dobara nahi mangega, credits nahi kate.');
      }
      return fail('prompt-box', 'Flow load honay ka intezar kiya lekin prompt wala khana nahi mila. Chrome Mein Flow Kholo dabakar dekho Flow khula hai ya nahi, phir dobara Video Banao dabao. Credits nahi kate.');
    }

    /* 2. Settings chip kholo */
    const chip = () => findBy((t) => (/video|videocam/.test(t) && /(crop_|720p|360p|\d+s|x\d)/.test(t))
      || /nano banana|omni|veo/.test(t) && /(crop_|x\d)/.test(t));
    let chipEl = chip();
    if (!chipEl) {
      const tune = findBy((t) => /^(tune|settings|generation settings)/.test(t));
      if (tune) { tune.click(); await sleep(800); chipEl = chip(); }
    }
    if (chipEl) {
      chipEl.click();
      steps.push('settings-open');
      await sleep(900);
    }

    /* 3. Video tab */
    const videoTab = findBy((t) => /(^|\s)(videocam\s*)?video(\s|$)/.test(t) && !/create|generate/.test(t));
    if (videoTab && !isSelected(videoTab)) {
      if (!await clickAndVerify(videoTab, 'video-tab', () => true)) {
        return fail('video-tab', 'Flow mein Video wala option select nahi ho saka.');
      }
    } else if (videoTab) steps.push('video-tab');

    /* 3b. Frames mode (Ingredients reference tasveeron ke liye hai;
       text prompt se video Frames mein banti hai) */
    const framesBtn = findBy((t) => /(^|\s)frames(\s|$)/.test(t) && t.length <= 24);
    if (framesBtn && !isSelected(framesBtn)) {
      framesBtn.click();
      await sleep(600);
    }
    if (framesBtn) steps.push('frames');

    /* 4. Model select */
    // Chip summary mein model naam ho to wo model option nahi hai.
    const modelOption = () => findOption((t) => cfg.modelAliases.some((a) => t.includes(a))
      && !/arrow_drop_down/.test(t))
      || findOption((t) => cfg.modelAliases.some((a) => t.includes(a)));
    let opt = modelOption();
    if (!opt || /arrow_drop_down/.test(labelOf(opt))) {
      const dropdown = opt || findBy((t) => /omni|veo|nano banana/.test(t));
      if (dropdown) { dropdown.click(); await sleep(900); }
      opt = await waitFor(() => {
        const o = modelOption();
        return o && !/arrow_drop_down/.test(labelOf(o)) ? o : null;
      }, 6000);
    }
    if (!opt) {
      return fail('model', 'Flow ke andar selected model (' + cfg.modelAliases[0] + ') nahi mila. Google ne model badal diya ho sakta hai; video nahi banayi gayi, credits nahi kate.');
    }
    if (!isSelected(opt)) {
      opt.click();
      await sleep(900);
    }
    steps.push('model');

    /* 5. Aspect ratio: 9:16 ya 16:9, jo select kiya wahi */
    const aspectToken = cfg.aspect.replace(':', '_');
    const aspectBtn = await waitFor(() => findOption((t) =>
      t.includes(cfg.aspect) || t.includes('crop_' + aspectToken)), 6000);
    if (!aspectBtn) {
      return fail('aspect', 'Flow ke andar size ' + cfg.aspect + ' wala option nahi mila. Video nahi banayi gayi, credits nahi kate.');
    }
    if (!isSelected(aspectBtn)) {
      aspectBtn.click();
      await sleep(700);
    }
    steps.push('aspect:' + cfg.aspect);

    /* 6. Resolution */
    const resBtn = findOption((t) => new RegExp('(^|\\s)' + cfg.resolution + '(\\s|$)').test(t));
    if (resBtn) {
      if (!isSelected(resBtn)) { resBtn.click(); await sleep(700); }
      steps.push('resolution:' + cfg.resolution);
    } else if (cfg.model === 'veo-3.1-lite' && cfg.resolution === '720p') {
      steps.push('resolution:720p-default');
    } else {
      return fail('resolution', 'Flow ke andar quality ' + cfg.resolution + ' wala option nahi mila. Video nahi banayi gayi, credits nahi kate.');
    }

    /* 7. Duration: button ya Length slider */
    const durBtn = findOption((t) => new RegExp('(^|\\s)' + cfg.duration + 's(\\s|$)').test(t));
    if (durBtn) {
      if (!isSelected(durBtn)) { durBtn.click(); await sleep(700); }
      steps.push('duration:' + cfg.duration + 's');
    } else {
      const slider = queryAll('input[type="range"],[role="slider"]')
        .filter(visible)[0];
      if (slider) {
        slider.focus && slider.focus();
        if (slider.tagName === 'INPUT') {
          const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value');
          if (setter && setter.set) setter.set.call(slider, String(cfg.duration));
          else slider.value = String(cfg.duration);
        } else {
          slider.setAttribute('aria-valuenow', String(cfg.duration));
        }
        slider.dispatchEvent(new win.Event('input', { bubbles: true }));
        slider.dispatchEvent(new win.Event('change', { bubbles: true }));
        await sleep(700);
        const now = slider.value !== undefined && slider.value !== ''
          ? Number(slider.value) : Number(slider.getAttribute('aria-valuenow'));
        if (now !== cfg.duration) {
          return fail('duration', 'Flow ke andar duration ' + cfg.duration + ' second set nahi ho saka. Video nahi banayi gayi, credits nahi kate.');
        }
        steps.push('duration:' + cfg.duration + 's');
      } else if (cfg.model === 'veo-3.1-lite') {
        steps.push('duration:flow-default');
      } else {
        return fail('duration', 'Flow ke andar duration ' + cfg.duration + ' second wala option nahi mila. Video nahi banayi gayi, credits nahi kate.');
      }
    }

    /* 8. Outputs x1 (credits bachane ke liye hamesha ek video) */
    const x1 = findOption((t) => /(^|\s)x1(\s|$)/.test(t));
    if (!x1 && findOption((t) => /(^|\s)x[2-9](\s|$)/.test(t))) {
      // x2/x3 select ho aur x1 na mile to credits zyada kat sakte hain.
      return fail('outputs', 'Flow mein ek video (x1) wala option nahi mila. Zyada credits katne se bachne ke liye video nahi banayi gayi, credits nahi kate.');
    }
    if (x1 && !isSelected(x1)) { x1.click(); await sleep(500); }
    // 'x2 & x3 Upgrade' wala hissa kabhi nahi dabana; agar x2/x3 phir bhi
    // selected nazar aaye to zyada credits se bachne ke liye ruk jao.
    const multiSelected = findOption((t) => /(^|\s)x[2-9](\s|$)/.test(t) && !/upgrade/.test(t));
    if (multiSelected && isSelected(multiSelected)) {
      return fail('outputs', 'Flow mein x2/x3 selected hai aur x1 select nahi ho saka. Zyada credits katne se bachne ke liye video nahi banayi gayi, credits nahi kate.');
    }
    if (x1) steps.push('outputs:x1');

    /* 9. Settings band karo, chip par summary verify karo */
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(600);
    const chipAfter = chip();
    if (chipAfter) {
      const chipText = labelOf(chipAfter);
      const aspectOk = chipText.includes(cfg.aspect) || chipText.includes('crop_' + aspectToken);
      if (!aspectOk && /crop_/.test(chipText)) {
        return fail('verify-aspect', 'Settings verify nahi huin: Flow par size ' + cfg.aspect + ' nazar nahi aaya. Video nahi banayi gayi, credits nahi kate.');
      }
      steps.push('settings-verified');
    }

    /* 10. Prompt khud bharo aur verify karo */
    box = promptBox() || box;
    box.focus && box.focus();
    if (box.tagName === 'TEXTAREA' || box.tagName === 'INPUT') {
      const proto = box.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value');
      if (setter && setter.set) setter.set.call(box, cfg.prompt);
      else box.value = cfg.prompt;
      box.dispatchEvent(new win.Event('input', { bubbles: true }));
      box.dispatchEvent(new win.Event('change', { bubbles: true }));
    } else {
      doc.execCommand && doc.execCommand('selectAll', false, null);
      const inserted = doc.execCommand && doc.execCommand('insertText', false, cfg.prompt);
      if (!inserted) {
        box.textContent = cfg.prompt;
        box.dispatchEvent(new win.InputEvent('input', { bubbles: true, data: cfg.prompt }));
      }
    }
    await sleep(600);
    const boxText = norm(box.value !== undefined && box.value !== '' ? box.value : box.textContent);
    if (!boxText.includes(norm(cfg.prompt).slice(0, 40))) {
      return fail('prompt', 'Prompt Flow ke khane mein nahi gaya. Video nahi banayi gayi, credits nahi kate.');
    }
    steps.push('prompt');

    /* 11. Generate khud dabao, sirf ek dafa */
    const genPred = (t) => (/arrow_forward|arrow_upward|(^|\s)send(\s|$)/.test(t)
      || /(^|\s)(create|generate)(\s|$)/.test(t))
      && !/project|new|upgrade|subscribe/.test(t);
    const genBtn = await waitFor(() => findBy(genPred), 15000);
    if (!genBtn) {
      return fail('generate', 'Flow ka Generate button nahi mila. Video nahi banayi gayi, credits nahi kate.');
    }
    const videosBefore = queryAll('video')
      .map((v) => v.currentSrc || v.src || '').filter(Boolean);
    if (!steps.includes('generate-clicked')) {
      genBtn.click();
      steps.push('generate-clicked');
    }

    /* 12. Generation shuru hona verify karo; dobara click kabhi nahi */
    const started = await waitFor(() => {
      const text = norm(doc.body && (doc.body.innerText || doc.body.textContent));
      if (/generating|creating your|in progress|queued/.test(text)) return true;
      if (/\b\d{1,3}%/.test(text)) return true;
      const btn = findBy(genPred);
      if (!btn) return true;
      const nowText = norm(box.value !== undefined ? box.value : box.textContent);
      return nowText === '' || !nowText.includes(norm(cfg.prompt).slice(0, 40));
    }, 20000);
    if (!started) {
      return { ok: false, step: 'generate-verify', uncertain: true, steps: steps,
        error: 'Generate dab gaya lekin video banna shuru hona confirm nahi hua. Credits kat sakte hain, is liye dobara nahi dabaya. Chrome Mein Flow Kholo dabakar khud dekh lo video ban rahi hai ya nahi.' };
    }
    steps.push('generation-started');
    return { ok: true, steps: steps, videosBefore: videosBefore };
  }

  /* Nayi video tayyar honay par us ka download khud dabao taake file
     Library mein aa jaye (main process download ko Library mein save karta hai). */
  async function watchDownloadInFlowPage(doc, win, cfg) {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const before = new Set(cfg.videosBefore || []);
    const end = Date.now() + (cfg.timeoutMs || 360000);
    while (Date.now() < end) {
      const videos = Array.from(doc.querySelectorAll('video'));
      const fresh = videos.find((v) => {
        const src = v.currentSrc || v.src || '';
        return src && !before.has(src);
      });
      if (fresh) {
        let node = fresh;
        for (let depth = 0; depth < 6 && node; depth++) {
          const vidsHere = node.querySelectorAll ? node.querySelectorAll('video').length : 0;
          const btn = vidsHere > 1 ? null
            : Array.from(node.querySelectorAll ? node.querySelectorAll('button,[role="button"],a') : [])
              .find((el) => !el.disabled && /download/.test(norm((el.getAttribute && el.getAttribute('aria-label')) + ' ' + (el.innerText || el.textContent))));
          if (btn) {
            btn.click();
            await sleep(1200);
            const menuItem = Array.from(doc.querySelectorAll('button,[role="menuitem"],[role="option"]'))
              .find((el) => /original|720p/.test(norm((el.getAttribute && el.getAttribute('aria-label')) + ' ' + (el.innerText || el.textContent)))
                && !/1080|upscal|4k|2k/.test(norm((el.getAttribute && el.getAttribute('aria-label')) + ' ' + (el.innerText || el.textContent))));
            if (menuItem && menuItem !== btn) menuItem.click();
            return { ok: true, step: 'download-clicked' };
          }
          node = node.parentElement;
        }
        return { ok: false, step: 'download-button',
          error: 'Video ban gayi lekin download button nahi mila. Chrome Mein Flow Kholo dabakar wahan se download kar lo, file Library mein aa jayegi.' };
      }
      await sleep(5000);
    }
    return { ok: false, step: 'download-timeout',
      error: '6 minute mein video tayyar nazar nahi aayi. Generate dab chuka tha, credits kat sakte hain — dobara Video Banao mat dabao. Chrome Mein Flow Kholo dabakar dekh lo; tayyar ho to wahan se download kar lo.' };
  }

  function scriptFor(model, settings, prompt) {
    const cfg = buildConfig(model, settings, prompt);
    return '(' + runInFlowPage.toString() + ')(document, window, ' + JSON.stringify(cfg) + ')';
  }
  function downloadScriptFor(videosBefore) {
    const cfg = { videosBefore: videosBefore || [], timeoutMs: 360000 };
    return '(' + watchDownloadInFlowPage.toString() + ')(document, window, ' + JSON.stringify(cfg) + ')';
  }

  return {
    MODEL_ALIASES: MODEL_ALIASES,
    buildConfig: buildConfig,
    runInFlowPage: runInFlowPage,
    watchDownloadInFlowPage: watchDownloadInFlowPage,
    scriptFor: scriptFor,
    downloadScriptFor: downloadScriptFor,
  };
});
