// Unified Forex engine (scanTechnical): swing-vs-day classification, session
// gating, market-hours gating, and data-staleness gating — against the real
// sliced scanner, not a reimplementation.
const { loadSource, makeSlicer, runSlice, Suite } = require('./harness');

function build() {
  const src = loadSource();
  const slice = makeSlicer(src);
  const pieces = [
    `const PREDICTION_CLASSES = ['polymarket','kalshi'];
     const MIN_ADX_FOR_ENTRY = 22; const MIN_ADX_FOR_ENTRY_CRYPTO = 15;
     const DATA_MODE = 'proxy';`,
    slice('const DAY_ENTRY_RELAXATION', 'function openPosition'),
    slice('const MAX_PER_CURRENCY_SIDE', '// Below this, ADX calls it'),
    slice('// Metals-only fast leg', '// The Prediction engine'),
  ];

  let FIXTURES = {};
  let dataAgeMin = 1;
  const opened = [];
  const sandbox = runSlice(pieces, {
    bot: { forexRunning: true, forexStyle: 'both', positions: [], cooldowns: {},
           edgeGapTechnical: 15, edgeGapPrediction: 25 },
    LISTS: { forex: [] },
    sleep: async () => {},
    fetchSymbolFull: async (sym, tf) => {
      const edge = FIXTURES[sym] && FIXTURES[sym][tf];
      if (edge == null) throw new Error('no data');
      return { closes: [edge], highs: [1], lows: [1], volumes: [1], price: 1.2345,
               timestamps: [Date.now() / 1000 - dataAgeMin * 60] };
    },
    computeEdgeScore: (closes) => closes[0],
    adxLast: () => 30,
    atrLast: () => 0.001,
    openPosition: (sym, assetClass, side, price, edge, meta) => {
      opened.push({ sym, side, edge, dayTrade: !!meta.dayTrade, tf: meta.tf });
      sandbox.bot.positions.push({ sym, assetClass, side, meta });
    },
    inCooldown: () => false,
    isForexSessionActive: () => sessionOpen,
    isForexMarketOpen: () => marketOpen,
  });
  let sessionOpen = true, marketOpen = true;
  sandbox.isForexSessionActive = () => sessionOpen;
  sandbox.isForexMarketOpen = () => marketOpen;

  async function run(opts) {
    FIXTURES = opts.fixtures;
    sessionOpen = opts.session ?? true;
    marketOpen = opts.market ?? true;
    dataAgeMin = opts.dataAgeMin ?? 1;
    sandbox.bot.forexStyle = opts.style ?? 'both';
    sandbox.bot.positions = [];
    sandbox.bot.cooldowns = opts.cooldowns ?? {};
    opened.length = 0;
    sandbox.LISTS.forex = Object.keys(opts.fixtures);
    await sandbox.scanTechnical('forex', 100);
    return opened.map(o => `${o.sym}:${o.side}:${o.dayTrade ? 'DAY' : 'SWING'}:${o.tf}`).join(' | ') || '(none)';
  }
  return run;
}

module.exports = async function () {
  const suite = new Suite('Forex engine (scanTechnical)');
  const run = build();
  const c = async (name, opts, expect) => {
    const got = await run(opts);
    suite.check(name, got === expect, `expected: ${expect}\n        got:      ${got}`);
  };

  await c('multi-TF agreement -> SWING, all frames labeled',
    { fixtures: { 'EURUSD=X': { '15M': 70, '4H': 68, '1D': 72 } } },
    'EURUSD=X:long:SWING:15M+1H+1D');

  await c('strong 15M-only signal in session -> DAY scalp, not swing (gold only)',
    { fixtures: { 'GC=F': { '15M': 72, '4H': 50, '1D': 50 } } },
    'GC=F:long:DAY:15M');

  await c('silver gets the same scalp treatment as gold',
    { fixtures: { 'SI=F': { '15M': 72, '4H': 50, '1D': 50 } } },
    'SI=F:long:DAY:15M');

  await c('same signal on a NON-gold pair -> skipped entirely, no proven edge for a lone 15M signal',
    { fixtures: { 'EURUSD=X': { '15M': 72, '4H': 50, '1D': 50 } } },
    '(none)');

  await c('same 15M-only signal, session CLOSED -> SWING (round-the-clock fallback, gold only)',
    { fixtures: { 'GC=F': { '15M': 72, '4H': 50, '1D': 50 } }, session: false },
    'GC=F:long:SWING:15M');

  await c('1D-only signal -> SWING even during session (any symbol, not gold-restricted)',
    { fixtures: { 'USDCHF=X': { '15M': 50, '4H': 50, '1D': 70 } } },
    'USDCHF=X:long:SWING:1D');

  await c('15M-only at the relaxed bar -> DAY (in session, gold only)',
    { fixtures: { 'GC=F': { '15M': 58, '4H': 50, '1D': 50 } } },
    'GC=F:long:DAY:15M');

  await c('15M-only at relaxed bar, session CLOSED -> nothing',
    { fixtures: { 'GBPUSD=X': { '15M': 58, '4H': 50, '1D': 50 } }, session: false },
    '(none)');

  await c('frames disagree at standard bar -> falls through to DAY leg (gold only)',
    { fixtures: { 'GC=F': { '15M': 70, '4H': 30, '1D': 50 } } },
    'GC=F:long:DAY:15M');

  await c('frames disagree, NON-gold pair -> still skipped (no swing, no day)',
    { fixtures: { 'USDJPY=X': { '15M': 70, '4H': 30, '1D': 50 } } },
    '(none)');

  await c('style=swing blocks the day-only signal',
    { fixtures: { 'GC=F': { '15M': 58, '4H': 50, '1D': 50 } }, style: 'swing' },
    '(none)');

  await c('style=day blocks the swing setup but takes its 15M leg as DAY (gold only)',
    { fixtures: { 'GC=F': { '15M': 70, '4H': 68, '1D': 72 } }, style: 'day' },
    'GC=F:long:DAY:15M');

  await c('short side works end to end',
    { fixtures: { 'AUDUSD=X': { '15M': 28, '4H': 30, '1D': 33 } } },
    'AUDUSD=X:short:SWING:15M+1H+1D');

  await c('swing-cooldown symbol can still DAY-trade (1h vs 4h windows, gold only)',
    { fixtures: { 'GC=F': { '15M': 70, '4H': 68, '1D': 72 } },
      cooldowns: { 'GC=F': Date.now() - 2 * 3600 * 1000 } },
    'GC=F:long:DAY:15M');

  await c('one symbol never opens twice; second (gold) symbol still scanned',
    { fixtures: { 'EURUSD=X': { '15M': 70, '4H': 68, '1D': 72 }, 'GC=F': { '15M': 58, '4H': 50, '1D': 50 } } },
    'EURUSD=X:long:SWING:15M+1H+1D | GC=F:long:DAY:15M');

  await c('forex market CLOSED (weekend) -> a perfect swing signal opens NOTHING',
    { fixtures: { 'EURUSD=X': { '15M': 75, '4H': 75, '1D': 75 } }, market: false },
    '(none)');

  await c('100-min-old data: scalp signal skipped, multi-frame swing still opens',
    { fixtures: { 'GC=F': { '15M': 58, '4H': 50, '1D': 50 }, 'EURUSD=X': { '15M': 70, '4H': 68, '1D': 72 } }, dataAgeMin: 100 },
    'EURUSD=X:long:SWING:15M+1H+1D');

  await c('200-min-old data (dead feed): nothing opens at all',
    { fixtures: { 'EURUSD=X': { '15M': 75, '4H': 75, '1D': 75 } }, dataAgeMin: 200 },
    '(none)');

  return suite;
};
