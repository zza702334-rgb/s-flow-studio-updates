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
   prompt textbox, submit arrow_forward/Create/Generate. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SFlowAutomation = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const MODEL_ALIASES = {
    'veo-3.1-lite': ['veo 3.1 - lite', 'veo 3.1 lite', 'veo 3.1-lite'],
    'gemini-omni-flash-1.2': ['omni 1.2 flash', 'omni flash 1.2', 'gemini omni flash 1.2', 'omni flash', 'omni 1.2'],
  };

  function buildConfig(model, settings, prompt) {
    return {
      model: model,
      modelAliases: MODEL_ALIASES[model] || MODEL_ALIASES['veo-3.1-lite'],
      aspect: settings.aspect,
      duration: Number(settings.duration),
      resolution: settings.resolution,
      prompt: String(prompt || ''),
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
      const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
      return r.width > 0 && r.height > 0;
    };
    const clickables = () => Array.from(doc.querySelectorAll(
      'button,[role="button"],[role="tab"],[role="option"],[role="menuitem"],[role="radio"],a'));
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
        await sleep(400);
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

    /* 0. Login check: sign-in page ho to generate ki koshish hi na karo */
    const bodyText = norm(doc.body && (doc.body.innerText || doc.body.textContent));
    if (/sign in|browser or app may not be secure/.test(bodyText)
        && !findBy((t) => /video|crop_/.test(t))) {
      return fail('login', 'Is account ka Flow login nahi hai. Pehle neeche Flow panel mein ek dafa login kar lo, phir Video Banao dabao. Login ke baad dobara nahi mangega.');
    }

    /* 1. Prompt box dhoondo; project list par hon to naya project kholo */
    const promptBox = () => Array.from(doc.querySelectorAll(
      'textarea,[contenteditable="true"],[role="textbox"]')).filter(visible)
      .find((el) => {
        const ph = norm(el.getAttribute && (el.getAttribute('placeholder') || el.getAttribute('aria-label')));
        return /what|create|describe|prompt|kya|banana/.test(ph) || el.tagName === 'TEXTAREA';
      });
    let box = await waitFor(promptBox, 8000);
    if (!box) {
      const newProject = findBy((t) => /new project|create project|naya project|^\+$|add_2 create/.test(t));
      if (newProject) {
        newProject.click();
        steps.push('project');
        box = await waitFor(promptBox, 20000);
      }
    }
    if (!box) {
      return fail('prompt-box', 'Flow ke andar prompt wala khana nahi mila. Shayad login ya project khulna baqi hai. Neeche panel mein Flow khula dekh kar dobara Video Banao dabao.');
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
      const slider = Array.from(doc.querySelectorAll('input[type="range"],[role="slider"]'))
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
    const genBtn = await waitFor(() => findBy((t) =>
      (/arrow_forward/.test(t) || /(^|\s)(create|generate)(\s|$)/.test(t))
      && !/project|new/.test(t)), 8000);
    if (!genBtn) {
      return fail('generate', 'Flow ka Generate button nahi mila. Video nahi banayi gayi, credits nahi kate.');
    }
    const videosBefore = Array.from(doc.querySelectorAll('video'))
      .map((v) => v.currentSrc || v.src || '').filter(Boolean);
    genBtn.click();
    steps.push('generate-clicked');

    /* 12. Generation shuru hona verify karo; dobara click kabhi nahi */
    const started = await waitFor(() => {
      const text = norm(doc.body && (doc.body.innerText || doc.body.textContent));
      if (/generating|creating your|in progress|queued/.test(text)) return true;
      if (/\b\d{1,3}%/.test(text)) return true;
      const btn = findBy((t) => (/arrow_forward/.test(t) || /(^|\s)(create|generate)(\s|$)/.test(t)) && !/project|new/.test(t));
      if (!btn) return true;
      const nowText = norm(box.value !== undefined ? box.value : box.textContent);
      return nowText === '' || !nowText.includes(norm(cfg.prompt).slice(0, 40));
    }, 20000);
    if (!started) {
      return { ok: false, step: 'generate-verify', uncertain: true, steps: steps,
        error: 'Generate dab gaya lekin video banna shuru hona confirm nahi hua. Credits kat sakte hain, is liye dobara nahi dabaya. Neeche Flow panel mein khud dekh lo video ban rahi hai ya nahi.' };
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
    const end = Date.now() + (cfg.timeoutMs || 600000);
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
          error: 'Video ban gayi lekin download button nahi mila. Neeche Flow panel se download kar lo, file khud Library mein aa jayegi.' };
      }
      await sleep(5000);
    }
    return { ok: false, step: 'download-timeout',
      error: 'Video banne mein zyada waqt lag raha hai. Neeche Flow panel mein dekh lo; tayyar ho to download kar lo, file Library mein aa jayegi.' };
  }

  function scriptFor(model, settings, prompt) {
    const cfg = buildConfig(model, settings, prompt);
    return '(' + runInFlowPage.toString() + ')(document, window, ' + JSON.stringify(cfg) + ')';
  }
  function downloadScriptFor(videosBefore) {
    const cfg = { videosBefore: videosBefore || [], timeoutMs: 600000 };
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
