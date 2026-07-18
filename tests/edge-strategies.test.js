// Every Edge strategy preset, applied through the REAL applyStrategy(),
// checked field-by-field against what the card claims (entry bars, gap
// floors, risk base, allocation split, engine set, forex style, platform
// lock), plus mid-run realignment and idempotent re-apply.
const { loadSource, makeSlicer, runSlice, Suite } = require('./harness');

module.exports = async function () {
  const suite = new Suite('Edge strategy presets (applyStrategy)');
  const src = loadSource();
  const slice = makeSlicer(src);
  const pieces = [
    `const PREDICTION_CLASSES = ['polymarket','kalshi']; const STARTING_CASH = 100000;`,
    slice('function computeUnrealizedPnl()', 'function computeUnrealizedPnlDisplay'),
    `function computeEquity() { return bot.cash + bot.positions.reduce((s,p)=>s+p.notional,0) + computeUnrealizedPnl(); }`,
    slice('const STRATEGIES', 'async function checkEngineOnline'),
  ];
  const predSelect = { value: 'kalshi', dispatchEvent() {} };
  const toggleLog = [];
  const sandbox = runSlice(pieces, {
    Event: class Event { constructor(type) { this.type = type; } },
    document: { getElementById: id => id === 'predPlatform' ? predSelect : null, querySelectorAll: () => [] },
    bot: null,
    saveBotState: () => {}, renderBotAll: () => {}, showToast: () => {}, renderStrategyCards: () => {},
    syncForexStyleButtons: () => {},
    toggleForexBot: () => { sandbox.bot.forexRunning = !sandbox.bot.forexRunning; toggleLog.push('forex'); },
    togglePredBot: () => { sandbox.bot.predRunning = !sandbox.bot.predRunning; toggleLog.push('pred'); },
  }, ['STRATEGIES']);

  function freshBot() {
    sandbox.bot = {
      cash: 100000, startingCash: 100000, positions: [],
      forexRunning: false, predRunning: false, forexStyle: 'both',
      forexAllocation: 100000, predAllocation: 100000,
      activeStrategy: null, strategyEngines: ['forex', 'pred'],
      strategyRiskBase: 1.0, strategyGapFloorTech: 15, strategyGapFloorPred: 15,
      adaptiveRiskPct: 1.0, edgeGapTechnical: 15, edgeGapPrediction: 25,
    };
  }

  suite.check('STRATEGIES array is non-empty and loaded from the real source', Array.isArray(sandbox.STRATEGIES) && sandbox.STRATEGIES.length > 0,
    'STRATEGIES not found or empty — CLKEdge.html may have changed shape');

  for (const s of sandbox.STRATEGIES) {
    freshBot();
    predSelect.value = 'kalshi'; // deliberately mismatched vs most strategies' target, forces a real observed change
    sandbox.applyStrategy(s.id);
    const b = sandbox.bot;
    const ok =
      b.edgeGapTechnical === s.gapTechnical &&
      b.edgeGapPrediction === s.gapPrediction &&
      b.strategyGapFloorTech === s.gapFloorTech &&
      b.strategyGapFloorPred === s.gapFloorPred &&
      b.strategyRiskBase === s.riskBase &&
      b.forexAllocation === Math.round(100000 * s.alloc.forex) &&
      b.predAllocation === Math.round(100000 * s.alloc.pred) &&
      JSON.stringify(b.strategyEngines) === JSON.stringify(s.engines) &&
      b.forexStyle === (s.forexStyle || 'both') &&
      b.activeStrategy === s.id &&
      (s.platform ? predSelect.value === s.platform : true);
    suite.check(`${s.name} — every field applied correctly`, ok,
      JSON.stringify({
        gapT: b.edgeGapTechnical, gapP: b.edgeGapPrediction, floorT: b.strategyGapFloorTech, floorP: b.strategyGapFloorPred,
        risk: b.strategyRiskBase, allocF: b.forexAllocation, allocP: b.predAllocation, engines: b.strategyEngines,
        style: b.forexStyle, platform: predSelect.value,
      }));
  }

  // Mid-run realignment: Balanced Core (both engines) -> Deep Value (pred-only, Polymarket)
  freshBot();
  predSelect.value = 'kalshi';
  sandbox.applyStrategy('balanced-core');
  toggleLog.length = 0;
  sandbox.bot.forexRunning = true; sandbox.bot.predRunning = true;
  sandbox.applyStrategy('deep-value');
  suite.check('mid-run switch to a pred-only strategy stops forex, keeps pred running, no redundant toggles',
    sandbox.bot.forexRunning === false && sandbox.bot.predRunning === true &&
    toggleLog.filter(t => t === 'forex').length === 1 && toggleLog.filter(t => t === 'pred').length === 0,
    JSON.stringify({ toggleLog, forexRunning: sandbox.bot.forexRunning, predRunning: sandbox.bot.predRunning }));
  suite.check('platform actually switched to Polymarket for Deep Value', predSelect.value === 'polymarket', predSelect.value);

  // Idempotent re-apply
  freshBot();
  sandbox.applyStrategy('forex-fortress');
  const stateAfterFirst = JSON.stringify(sandbox.bot);
  sandbox.applyStrategy('forex-fortress');
  suite.check('re-applying the same active strategy is a no-op', JSON.stringify(sandbox.bot) === stateAfterFirst, 'state changed on reapply');

  return suite;
};
