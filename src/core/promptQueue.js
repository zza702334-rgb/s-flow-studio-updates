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
  const MAX_PROMPTS = 10;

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


  /* Accounts tartib: select kiye hue se shuru, phir list ke agle,
     aakhir par shuru walon par wapas (failed/insufficient skip). */
  function orderedAccounts(accounts, startId) {
    const list = (accounts || []).slice();
    const idx = list.findIndex((a) => a && a.id === startId);
    if (idx <= 0) return list;
    return list.slice(idx).concat(list.slice(0, idx));
  }
  function usable(a, estimate, failedIds) {
    if (!a || (failedIds && failedIds.has(a.id))) return false;
    if (!(a.loginSaved || a.running)) return false;
    return !(estimate > 0) || Number(a.credits || 0) >= estimate;
  }
  function pickAccount(accounts, estimate, failedIds, startId) {
    return orderedAccounts(accounts, startId).find((a) => usable(a, estimate, failedIds)) || null;
  }
  /* Poora hisaab pehle: konsi video kis account se, credits ghata kar. */
  function planAccountsQueue(prompts, accounts, estimate, startId) {
    const per = Math.max(0, Number(estimate) || 0);
    const pool = orderedAccounts(accounts, startId)
      .map((a) => ({ id: a.id, name: a.name, credits: Number(a.credits || 0), loginSaved: !!(a.loginSaved || a.running) }));
    const items = (prompts || []).map((prompt, index) => {
      const acc = pool.find((a) => a.loginSaved && (per === 0 || a.credits >= per)) || null;
      if (acc) acc.credits -= per;
      return { index, prompt, accountId: acc ? acc.id : null, accountName: acc ? acc.name : null, affordable: !!acc };
    });
    return { items, affordableCount: items.filter((i) => i.affordable).length,
      stopAtIndex: (items.find((i) => !i.affordable) || {}).index ?? -1, pool };
  }
  /* Simulation/asli tartib ek hi: runner(prompt, account, index) ->
     {ok} | {ok:false,error} | {ok:false,uncertain:true}.
     Fail account skip karke wahi prompt agle account se; uncertain par
     rukna (double Generate/credits risk nahi). Credits sirf ok par ghate. */
  async function runAccountsQueue(prompts, accounts, estimate, runner, startId) {
    const per = Math.max(0, Number(estimate) || 0);
    const pool = orderedAccounts(accounts, startId)
      .map((a) => ({ ...a, credits: Number(a.credits || 0) }));
    const failed = new Set(); const results = []; let done = 0;
    for (let i = 0; i < (prompts || []).length; i++) {
      let settled = false;
      while (!settled) {
        const acc = pickAccount(pool, per, failed, startId);
        if (!acc) return { done, total: prompts.length, results, stoppedAt: i,
          reason: 'credits/login wala account nahi bacha' };
        const r = await runner(prompts[i], acc, i);
        if (r && r.ok) {
          acc.credits -= per; done += 1; settled = true;
          results.push({ index: i, accountId: acc.id, accountName: acc.name, ok: true });
        } else if (r && r.uncertain) {
          results.push({ index: i, accountId: acc.id, accountName: acc.name, ok: false, uncertain: true, error: r.error || '' });
          return { done, total: prompts.length, results, stoppedAt: i, reason: r.error || 'uncertain' };
        } else {
          failed.add(acc.id);
          results.push({ index: i, accountId: acc.id, accountName: acc.name, ok: false, error: (r && r.error) || 'fail' });
        }
      }
    }
    return { done, total: prompts.length, results, stoppedAt: -1, reason: '' };
  }

  /* Parallel: ek saath 1-3 videos, har video alag account par.
     Credits pehle reserve, fail account skip, uncertain par sab rukna. */
  async function runParallelQueue(prompts, accounts, estimate, concurrency, runner, startId) {
    const per = Math.max(0, Number(estimate) || 0);
    const conc = Math.min(3, Math.max(1, Number(concurrency) || 1));
    const pool = orderedAccounts(accounts, startId)
      .map((a) => ({ ...a, credits: Number(a.credits || 0), reserved: 0 }));
    const failed = new Set(); const busy = new Set(); const results = [];
    let next = 0; let done = 0; let stopReason = '';
    async function worker() {
      while (!stopReason && next < (prompts || []).length) {
        const i = next; next += 1;
        let settled = false;
        while (!settled && !stopReason) {
          const acc = pool.find((a) => !busy.has(a.id) && usable(
            { ...a, credits: a.credits - a.reserved }, per, failed));
          if (!acc) {
            if (busy.size) { await new Promise((r) => setTimeout(r, 5)); continue; }
            stopReason = 'credits/login wala account nahi bacha'; break;
          }
          busy.add(acc.id); acc.reserved += per;
          let r;
          try { r = await runner(prompts[i], acc, i); }
          catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
          busy.delete(acc.id); acc.reserved -= per;
          if (r && r.ok) {
            acc.credits -= per; done += 1; settled = true;
            results.push({ index: i, accountId: acc.id, accountName: acc.name, ok: true });
          } else if (r && r.uncertain) {
            results.push({ index: i, accountId: acc.id, accountName: acc.name, ok: false, uncertain: true, error: r.error || '' });
            stopReason = r.error || 'uncertain';
          } else {
            failed.add(acc.id);
            results.push({ index: i, accountId: acc.id, accountName: acc.name, ok: false, error: (r && r.error) || 'fail' });
          }
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(conc, (prompts || []).length || 1) }, worker));
    return { done, total: (prompts || []).length, results, reason: stopReason, concurrency: conc };
  }

  return { MAX_PROMPTS, parsePrompts, planQueue, queueStatusText, orderedAccounts, pickAccount, planAccountsQueue, runAccountsQueue, runParallelQueue };
});
