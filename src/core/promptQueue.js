'use strict';
/* Prompts Queue: user ek line mein ek prompt likhta hai, videos ek ek
   karke khud banti aur download hoti hain (reference: 10 prompts queue).
   Har video se pehle credits check; credits kam hon ya koi video fail
   ho to queue wahin rukti hai aur wajah saaf aati hai — aage ki videos
   par credits zaya nahi hote. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SFlowPromptQueue = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const MAX_PROMPTS = 20;

  function parsePrompts(text) {
    const lines = String(text || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    return {
      prompts: lines.slice(0, MAX_PROMPTS),
      total: lines.length,
      truncated: lines.length > MAX_PROMPTS,
      max: MAX_PROMPTS,
    };
  }

  /* Queue ka hisaab pehle se: har prompt ke credits, kitni videos ban
     sakti hain, kahan rukegi. estimate = ek video ke andaza credits. */
  function planQueue(prompts, credits, estimate) {
    const per = Math.max(0, Number(estimate) || 0);
    let remaining = Math.max(0, Number(credits) || 0);
    const items = (prompts || []).map((prompt, index) => {
      const affordable = per === 0 || remaining >= per;
      const item = {
        index, prompt, estimate: per,
        creditsBefore: remaining,
        creditsAfter: affordable ? remaining - per : remaining,
        affordable,
      };
      if (affordable) remaining -= per;
      return item;
    });
    const firstUnaffordable = items.find((i) => !i.affordable);
    return {
      items,
      totalEstimate: per * items.length,
      affordableCount: items.filter((i) => i.affordable).length,
      stopAtIndex: firstUnaffordable ? firstUnaffordable.index : -1,
      creditsLeft: remaining,
    };
  }

  function queueStatusText(index, total, phase) {
    const head = total > 1 ? `Queue ${index + 1}/${total}: ` : '';
    return head + phase;
  }

  return { MAX_PROMPTS, parsePrompts, planQueue, queueStatusText };
});
