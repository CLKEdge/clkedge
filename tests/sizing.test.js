// Position sizing (computeQty): conviction drives size (not raw contract
// price), per-trade concentration is hard-capped, a strategy's Risk Base
// still differentiates prediction sizing within that cap, and the sizing
// reason ("boundBy") is reported correctly for the trade log.
const { loadSource, makeSlicer, runSlice, Suite } = require('./harness');

function build() {
  const src = loadSource();
  const slice = makeSlicer(src);
  const pieces = [
    `const PREDICTION_CLASSES = ['polymarket','kalshi'];`,
    slice('function convictionRatio', 'function exposureBucket'),
    slice('function computeQty', '// ── Adaptive risk'),
    slice('const DAY_TRADE_MAX_HOLD_MS', 'const PREDICTION_LEAD_MS'),
  ];
  return runSlice(pieces, {
    bot: { edgeGapPrediction: 15, edgeGapTechnical: 15, adaptiveRiskPct: 1.0, cash: 100000, positions: [], strategyRiskBase: 1.0 },
    autoRiskCaps: () => ({ maxExposurePct: 100 }),
    activeExposureBuckets: () => ['prediction'],
    exposureBucket: () => 'prediction',
    LEVERAGE: { forex: 30 },
  }, ['PREDICTION_MAX_TRADE_RANGE', 'TECHNICAL_MAX_TRADE_RANGE']);
}

module.exports = async function () {
  const suite = new Suite('Position sizing (computeQty)');
  const sandbox = build();
  const equity = 100000;

  // ── Conviction, not price, drives prediction notional ──
  const dist = 0.15;
  const bitcoin = sandbox.computeQty(0.90, dist, equity, 90, 'kalshi', {}); // |edge-50|=40
  const chiefs  = sandbox.computeQty(0.09, dist, equity, 9,  'kalshi', {}); // |edge-50|=41, STRONGER, priced opposite
  const eth     = sandbox.computeQty(0.59, dist, equity, 59, 'kalshi', {}); // |edge-50|=9, weakest
  const sol     = sandbox.computeQty(0.26, dist, equity, 26, 'kalshi', {}); // |edge-50|=24, moderate
  const byConviction = ['Chiefs', 'Bitcoin', 'SOL', 'ETH'];
  const byNotional = [
    { n: 'Chiefs', v: chiefs.notional }, { n: 'Bitcoin', v: bitcoin.notional },
    { n: 'SOL', v: sol.notional }, { n: 'ETH', v: eth.notional },
  ].sort((a, b) => b.v - a.v).map(x => x.n);
  suite.check('notional ranks strictly by conviction, independent of contract price',
    JSON.stringify(byConviction) === JSON.stringify(byNotional),
    `expected order: ${byConviction.join(' > ')}\n        got order:      ${byNotional.join(' > ')}`);
  suite.check('the cheaper-but-stronger-signal contract (Chiefs, 9¢) sizes >= the pricier one (Bitcoin, 90¢)',
    chiefs.notional >= bitcoin.notional, `chiefs=${chiefs.notional} bitcoin=${bitcoin.notional}`);

  // ── Absolute concentration ceilings hold regardless of conviction/riskBase ──
  sandbox.bot.strategyRiskBase = 1.8; // the highest of any Edge strategy (Full Throttle)
  const predMax = sandbox.computeQty(0.5, dist, equity, 100, 'kalshi', {}); // theoretical max conviction too
  suite.check(`prediction notional never exceeds ${sandbox.PREDICTION_MAX_TRADE_RANGE[1]}% of equity even at 1.8x riskBase + max conviction`,
    predMax.notional / equity <= sandbox.PREDICTION_MAX_TRADE_RANGE[1] / 100 + 0.0005,
    `${(predMax.notional / equity * 100).toFixed(2)}%`);
  sandbox.bot.strategyRiskBase = 1.0;
  const forexMax = sandbox.computeQty(1.1, 0.007, equity, 100, 'forex', {});
  suite.check(`forex notional never exceeds ${sandbox.TECHNICAL_MAX_TRADE_RANGE[1]}% of equity even at max conviction`,
    forexMax.notional / equity <= sandbox.TECHNICAL_MAX_TRADE_RANGE[1] / 100 + 0.0005,
    `${(forexMax.notional / equity * 100).toFixed(2)}%`);

  // ── Risk Base differentiates prediction sizing (bounded) ──
  sandbox.bot.strategyRiskBase = 0.8; // Deep Value
  const deepValue = sandbox.computeQty(0.5, dist, equity, 90, 'kalshi', {});
  sandbox.bot.strategyRiskBase = 1.0; // default / no strategy
  const defaultRisk = sandbox.computeQty(0.5, dist, equity, 90, 'kalshi', {});
  sandbox.bot.strategyRiskBase = 1.2; // Momentum Hunter
  const momentum = sandbox.computeQty(0.5, dist, equity, 90, 'kalshi', {});
  suite.check('strategyRiskBase differentiates prediction sizing: Deep Value(0.8x) < Default(1.0x) < Momentum(1.2x)',
    deepValue.notional < defaultRisk.notional && defaultRisk.notional < momentum.notional,
    `deepValue=${deepValue.notional} default=${defaultRisk.notional} momentum=${momentum.notional}`);

  // ── Sizing transparency (boundBy) ──
  sandbox.bot.cash = 100000; sandbox.bot.strategyRiskBase = 1.0;
  const wideStop = sandbox.computeQty(1.1, 1.0, equity, 65, 'forex', {}); // small raw amount, stays under the ceiling
  suite.check('wide-stop forex trade reports boundBy="risk formula"', wideStop.boundBy === 'risk formula', wideStop.boundBy);

  sandbox.bot.cash = 50;
  const starved = sandbox.computeQty(1.1, 0.001, equity, 100, 'forex', {});
  suite.check('starved cash reports boundBy="available cash"', starved.boundBy === 'available cash', starved.boundBy);
  sandbox.bot.cash = 100000;

  const predBound = sandbox.computeQty(0.5, dist, equity, 100, 'kalshi', {});
  suite.check('prediction sizing always reports boundBy="conviction target" (ceiling check is a designed no-op there)',
    predBound.boundBy === 'conviction target', predBound.boundBy);

  sandbox.bot.predAllocation = 10;
  const engineBound = sandbox.computeQty(0.5, dist, equity, 90, 'kalshi', {});
  suite.check('tiny per-engine allocation reports boundBy="pred allocation"', engineBound.boundBy === 'pred allocation', engineBound.boundBy);
  delete sandbox.bot.predAllocation;

  return suite;
};
