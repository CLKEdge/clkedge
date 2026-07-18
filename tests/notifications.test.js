// Desktop notification CALL LOGIC: which events trigger notify() and which
// don't (routine closes shouldn't spam), and the engine-offline transition
// detection (only true->false notifies, not every poll while already
// offline). The actual OS toast can only be observed in a real
// browser/Electron window — this proves the app decides correctly WHEN to
// call notify().
const { loadSource, makeSlicer, runSlice, Suite } = require('./harness');

module.exports = async function () {
  const suite = new Suite('Desktop notifications (call logic)');
  const src = loadSource();
  const slice = makeSlicer(src);
  const notifyCalls = [];

  // ── closePosition reason filtering ──
  {
    const pieces = [`const PREDICTION_CLASSES = [];`, slice('function applySlippage', 'function closePositionById')];
    const sandbox = runSlice(pieces, {
      bot: { cash: 100000, cooldowns: {}, history: [] },
      tradeFee: () => 0, logBot: () => {}, labelFor: (sym) => sym, fmtPrice: (p) => String(p),
      notify: (title, body) => notifyCalls.push({ title, body }),
    });
    const p = { sym: 'EURUSD=X', assetClass: 'forex', side: 'long', entry: 1.1, qty: 1000, notional: 1100, entryFee: 0 };
    for (const reason of ['target', 'stop', 'trail-stop']) {
      notifyCalls.length = 0;
      sandbox.closePosition({ ...p }, 1.11, reason);
      suite.check(`closePosition(reason="${reason}") calls notify()`, notifyCalls.length === 1, JSON.stringify(notifyCalls));
    }
    for (const reason of ['manual', 'pre-expiry', 'day-trade-timeout']) {
      notifyCalls.length = 0;
      sandbox.closePosition({ ...p }, 1.11, reason);
      suite.check(`closePosition(reason="${reason}") does NOT call notify() (routine, would be noise)`, notifyCalls.length === 0, JSON.stringify(notifyCalls));
    }
  }

  // ── checkDailyLimits ──
  {
    const pieces = [slice('function checkDailyLimits', 'function rearmBreakerIfTripped')];
    let equity;
    const sandbox = runSlice(pieces, {
      bot: { dayStartDate: new Date().toDateString(), dayStartEquity: 100000, forexRunning: true, predRunning: false },
      computeEquity: () => equity,
      autoRiskCaps: () => ({ maxDailyLossPct: 10, dailyProfitLockPct: 5 }),
      logBot: () => {}, showToast: () => {},
      toggleForexBot: () => { sandbox.bot.forexRunning = false; },
      togglePredBot: () => {},
      notify: (title, body) => notifyCalls.push({ title, body }),
    });

    notifyCalls.length = 0; equity = 89000; // -11%, past -10% limit
    sandbox.checkDailyLimits();
    suite.check('loss-limit trip calls notify()', notifyCalls.length === 1 && notifyCalls[0].title.toLowerCase().includes('loss'), JSON.stringify(notifyCalls));

    sandbox.bot.dayStartDate = new Date().toDateString(); sandbox.bot.dayStartEquity = 100000; sandbox.bot.forexRunning = true;
    notifyCalls.length = 0; equity = 106000; // +6%, past +5% profit lock
    sandbox.checkDailyLimits();
    suite.check('profit-lock trip calls notify()', notifyCalls.length === 1 && notifyCalls[0].title.toLowerCase().includes('profit'), JSON.stringify(notifyCalls));

    sandbox.bot.dayStartDate = new Date().toDateString(); sandbox.bot.dayStartEquity = 100000; sandbox.bot.forexRunning = true;
    notifyCalls.length = 0; equity = 101000; // +1%, well within limits
    sandbox.checkDailyLimits();
    suite.check('normal day (within limits) does NOT call notify()', notifyCalls.length === 0, JSON.stringify(notifyCalls));
  }

  // ── checkEngineOnline transition detection ──
  {
    const pieces = [slice('async function checkEngineOnline', 'function toggleSidebar')];
    let fetchOk = true;
    const sandbox = runSlice(pieces, {
      AbortSignal,
      fetch: async () => ({ ok: fetchOk }),
      PROXY: 'http://x',
      _engineOnline: null,
      renderDashboardStatus: () => {},
      notify: (title, body) => notifyCalls.push({ title, body }),
    });

    notifyCalls.length = 0; fetchOk = true;
    await sandbox.checkEngineOnline(); // null -> true: first check ever, not a real transition
    suite.check('first check (null->online) does NOT notify', notifyCalls.length === 0, JSON.stringify(notifyCalls));

    notifyCalls.length = 0;
    await sandbox.checkEngineOnline(); // true -> true
    suite.check('still-online poll does NOT notify', notifyCalls.length === 0, JSON.stringify(notifyCalls));

    notifyCalls.length = 0; fetchOk = false;
    await sandbox.checkEngineOnline(); // true -> false: the transition
    suite.check('online->offline transition DOES notify', notifyCalls.length === 1, JSON.stringify(notifyCalls));

    notifyCalls.length = 0;
    await sandbox.checkEngineOnline(); // false -> false
    suite.check('still-offline poll does NOT re-notify (no spam)', notifyCalls.length === 0, JSON.stringify(notifyCalls));
  }

  return suite;
};
