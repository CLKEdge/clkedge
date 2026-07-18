// Backtest engine (runBacktest): reuses the REAL entryThresholds/
// computeEdgeScore/adxLast/computeStopTarget/computeQty/applySlippage/
// tradeFee functions against synthetic historical data, and — critically —
// must NEVER mutate the live bot's cash/positions, even if the simulation
// throws partway through.
const { loadSource, makeSlicer, Suite } = require('./harness');
const vm = require('vm');

function buildUptrendData(n = 200) {
  const closes = [], highs = [], lows = [], volumes = [], timestamps = [];
  let price = 1.10;
  const t0 = Math.floor(Date.now() / 1000) - n * 900;
  for (let i = 0; i < n; i++) {
    price *= 1.003;
    const noise = price * 0.0005;
    closes.push(price); highs.push(price + noise); lows.push(price - noise);
    volumes.push(1000 + i * 5); timestamps.push(t0 + i * 900);
  }
  return { price: closes[closes.length - 1], changePct: 0, closes, opens: closes, highs, lows, volumes, timestamps };
}

module.exports = async function () {
  const suite = new Suite('Backtest engine (runBacktest)');
  const src = loadSource();
  const slice = makeSlicer(src);

  const pieces = [
    slice('function ema(', 'const STARTING_CASH'), // indicator library + computeEdgeScore + real PREDICTION_CLASSES
    `const STARTING_CASH = 100000;`,
    // Deliberately EXCLUDES `let bot = defaultBotState();` — a top-level
    // `let` in a vm-executed script shadows a same-named sandbox property,
    // which would make computeQty/runBacktest silently bind to THIS
    // declaration's defaults instead of the isolated snapshot below.
    slice('const RISK_PARAMS', 'let bot = defaultBotState'),
    slice('const TICK_MS = 5000;', 'const MIN_ADX_FOR_ENTRY'),
    slice('const MIN_ADX_FOR_ENTRY', 'const DAY_TRADE_MAX_HOLD_MS'),
    `const DAY_TRADE_MAX_HOLD_MS = 4 * 3600 * 1000; const DAY_TRADE_RISK_BOOST = 2.0;`,
    slice('const BACKTEST_STARTING_CASH', 'async function runBacktestFromUI'),
  ];

  const uptrend = buildUptrendData(200);
  const sandbox = {
    console, Date, Math, Array, JSON,
    document: { getElementById: () => null, querySelectorAll: () => [], addEventListener: () => {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(pieces.join('\n\n'), sandbox);
  // Set AFTER running the slice: the real `async function fetchSymbolFull`
  // is a function declaration also swept into the first slice, and function
  // declarations become sandbox properties when the script runs — which
  // would silently overwrite a pre-set stub if assigned beforehand.
  sandbox.fetchSymbolFull = async () => uptrend;

  const realBotSnapshot = {
    cash: 42123.45, startingCash: 100000,
    positions: [{ sym: 'GBPUSD=X', assetClass: 'forex', notional: 5000 }],
    forexRunning: true, predRunning: true,
    forexAllocation: 60000, predAllocation: 40000,
    edgeGapTechnical: 15, edgeGapPrediction: 25, adaptiveRiskPct: 1.23,
  };
  sandbox.bot = JSON.parse(JSON.stringify(realBotSnapshot));
  const liveBotRef = sandbox.bot;

  const result = await sandbox.runBacktest('EURUSD=X', 'forex', '15M');

  suite.check('bot identity is restored to the exact same live object after the run',
    sandbox.bot === liveBotRef, 'bot reference changed — swap/restore is broken');
  suite.check('live bot.cash is completely unchanged',
    sandbox.bot.cash === realBotSnapshot.cash, `${sandbox.bot.cash} !== ${realBotSnapshot.cash}`);
  suite.check('live bot.positions is completely unchanged',
    JSON.stringify(sandbox.bot.positions) === JSON.stringify(realBotSnapshot.positions), JSON.stringify(sandbox.bot.positions));
  suite.check('live bot.forexAllocation/predAllocation unchanged',
    sandbox.bot.forexAllocation === 60000 && sandbox.bot.predAllocation === 40000,
    `${sandbox.bot.forexAllocation}, ${sandbox.bot.predAllocation}`);

  sandbox.bot = JSON.parse(JSON.stringify(realBotSnapshot));
  sandbox.fetchSymbolFull = async () => { throw new Error('simulated network failure'); };
  let threw = false;
  try { await sandbox.runBacktest('EURUSD=X', 'forex', '15M'); } catch (e) { threw = true; }
  suite.check('a fetch failure propagates as a real error (not silently swallowed)', threw, 'did not throw');
  suite.check('bot.cash still unchanged after a failed backtest (isolation survives an exception mid-run)',
    sandbox.bot.cash === realBotSnapshot.cash, sandbox.bot.cash);
  sandbox.fetchSymbolFull = async () => uptrend;

  suite.check('a clean synthetic uptrend produces at least one trade', result.trades.length > 0, 'no trades opened');
  const longs = result.trades.filter(t => t.side === 'long');
  suite.check('the uptrend produces LONG trades only — directionally correct',
    longs.length === result.trades.length && longs.length > 0, JSON.stringify(result.trades.map(t => t.side)));
  suite.check('equity curve has one entry per simulated bar (140 = 200 - 60 warmup)',
    result.equityCurve.length === 140, result.equityCurve.length);
  suite.check('starting cash is the isolated $100,000, not the live account\'s $42,123.45',
    result.startingCash === 100000, result.startingCash);
  suite.check('maxDrawdown is a sane fraction in [0,1]', result.maxDrawdown >= 0 && result.maxDrawdown <= 1, result.maxDrawdown);

  const validReasons = new Set(['stop', 'target', 'timeout', 'end-of-backtest']);
  suite.check('every trade has a numeric pnl and a valid reason',
    result.trades.every(t => typeof t.pnl === 'number' && isFinite(t.pnl) && validReasons.has(t.reason)),
    JSON.stringify(result.trades.map(t => ({ pnl: t.pnl, reason: t.reason }))));

  return suite;
};
