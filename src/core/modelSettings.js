'use strict';
/* Flow model settings guide.
   Asal settings Google Flow ke andar select hoti hain; ye sirf wohi
   options hain jo Flow mein asal available hain, taake user pehle se
   size, waqt, resolution aur credits ka andaza laga sake.
   Aspect ratio: Flow mein dono models par sirf 9:16 aur 16:9 hain,
   1:1 nahi hai — is liye 1:1 yahan jaan boojh kar nahi diya. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SFlowModelSettings = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const ASPECT_RATIOS = ['9:16', '16:9'];
  const MODELS = {
    'veo-3.1-lite': {
      name: 'Veo 3.1 Lite',
      durations: [4, 6, 8],
      resolutions: ['720p'],
      credits: function () { return 10; },
    },
    'gemini-omni-flash-1.2': {
      name: 'Gemini Omni Flash 1.2',
      // Free account par 3 se 10 second, har second select ho sakta hai.
      durations: [3, 4, 5, 6, 7, 8, 9, 10],
      resolutions: ['360p', '720p'],
      credits: function (duration, resolution) {
        return duration * (resolution === '360p' ? 1 : 3);
      },
    },
  };
  const DEFAULTS = { aspect: '9:16', duration: 8, resolution: '720p' };

  function modelConfig(model) {
    return MODELS[model] || MODELS['veo-3.1-lite'];
  }

  function normalizeSettings(model, settings) {
    const cfg = modelConfig(model);
    const input = settings && typeof settings === 'object' ? settings : {};
    const aspect = ASPECT_RATIOS.indexOf(input.aspect) >= 0
      ? input.aspect : DEFAULTS.aspect;
    let duration = Number(input.duration);
    if (cfg.durations.indexOf(duration) < 0) {
      duration = cfg.durations.indexOf(DEFAULTS.duration) >= 0
        ? DEFAULTS.duration : cfg.durations[cfg.durations.length - 1];
    }
    const resolution = cfg.resolutions.indexOf(input.resolution) >= 0
      ? input.resolution : cfg.resolutions[cfg.resolutions.length - 1];
    return { aspect: aspect, duration: duration, resolution: resolution };
  }

  function estimateCredits(model, settings) {
    const normalized = normalizeSettings(model, settings);
    return modelConfig(model).credits(normalized.duration, normalized.resolution);
  }

  function summaryText(model, settings) {
    const normalized = normalizeSettings(model, settings);
    return modelConfig(model).name + ' · ' + normalized.aspect + ' · '
      + normalized.duration + ' second · ' + normalized.resolution
      + ' · Andaza: ' + estimateCredits(model, normalized) + ' credits';
  }

  return {
    ASPECT_RATIOS: ASPECT_RATIOS,
    MODELS: MODELS,
    DEFAULTS: DEFAULTS,
    modelConfig: modelConfig,
    normalizeSettings: normalizeSettings,
    estimateCredits: estimateCredits,
    summaryText: summaryText,
  };
});
