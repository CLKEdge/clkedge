// Prediction engine (scanPrediction): scalp/day/swing style classification,
// per-style entry bars, and the event lead-time fix (short-dated events used
// to be blocked entirely by a flat 72h requirement) — against the real
// sliced scanner.
const { loadSource, makeSlicer, runSlice, Suite } = require('./harness');

function build() {
  const src = loadSource();
  const slice = makeSlicer(src);
  const pieces = [
    `const PREDICTION_CLASSES = ['polymarket','kalshi'];`,
    slice('const DAY_ENTRY_RELAXATION', '// ── Open / close positions'),
    slice('const PREDICTION_LEAD_MS', 'async function scanTechnical'),
    slice('async function scanPrediction', 'async function markToMarketAndCheckExits'),
  ];

  const opened = [];
  let FIXTURE_MARKETS = [];
  const sandbox = runSlice(pieces, {
    bot: { edgeGapPrediction: 25, edgeGapTechnical: 15, positions: [], cooldowns: {}, predRunning: true, strategyGapFloorPred: 15 },
    fetchPredictionMarkets: async () => FIXTURE_MARKETS,
    openPosition: (sym, platform, side, price, edge, meta) => {
      opened.push({ sym, side, edge, meta });
      sandbox.bot.positions.push({ sym, assetClass: platform, side, meta });
    },
    inCooldown: () => false,
  });

  function mk(over) {
    return { id: 'm1', platform: 'kalshi', question: 'Q', price: 0.5, momentum: 0, volume: 5000,
      closeTime: null, predEdge: 90, isCrypto: false, ...over };
  }

  async function run(markets, maxPos = 100) {
    FIXTURE_MARKETS = markets;
    sandbox.bot.positions = [];
    sandbox.bot.cooldowns = {};
    opened.length = 0;
    await sandbox.scanPrediction(maxPos);
    return opened.map(o => `${o.sym}:${o.side}:${o.meta.predStyle}`).join(' | ') || '(none)';
  }
  return { run, mk };
}

module.exports = async function () {
  const suite = new Suite('Prediction engine (scanPrediction)');
  const { run, mk } = build();
  const c = async (name, markets, expect, maxPos) => {
    const got = await run(markets, maxPos);
    suite.check(name, got === expect, `expected: ${expect}\n        got:      ${got}`);
  };

  await c('crypto 15m at edge 90 -> SCALP',
    [mk({ id: 'c1', isCrypto: true, timeframe: '15m', predEdge: 90, closeTime: new Date(Date.now() + 3600e3).toISOString() })],
    'c1:long:scalp');

  await c('crypto hourly at edge 90 -> SCALP',
    [mk({ id: 'c2', isCrypto: true, timeframe: 'hourly', predEdge: 90, closeTime: new Date(Date.now() + 5 * 3600e3).toISOString() })],
    'c2:long:scalp');

  await c('crypto daily at edge 90 -> DAY',
    [mk({ id: 'c3', isCrypto: true, timeframe: 'daily', predEdge: 90, closeTime: new Date(Date.now() + 20 * 3600e3).toISOString() })],
    'c3:long:day');

  await c('crypto weekly at edge 90 -> DAY',
    [mk({ id: 'c4', isCrypto: true, timeframe: 'weekly', predEdge: 90, closeTime: new Date(Date.now() + 5 * 24 * 3600e3).toISOString() })],
    'c4:long:day');

  await c('event closing in 24h -> DAY (the fix: used to be blocked entirely by a flat 72h lead)',
    [mk({ id: 'e1', platform: 'polymarket', predEdge: 90, closeTime: new Date(Date.now() + 24 * 3600e3).toISOString() })],
    'e1:long:day');

  await c('event closing in 200h (>72h) -> SWING',
    [mk({ id: 'e2', platform: 'polymarket', predEdge: 90, closeTime: new Date(Date.now() + 200 * 3600e3).toISOString() })],
    'e2:long:swing');

  await c('edge=62 (below swing/day bar, above scalp bar) -> only SCALP crypto opens',
    [
      mk({ id: 's1', isCrypto: true, timeframe: '15m', predEdge: 62, closeTime: new Date(Date.now() + 3600e3).toISOString() }),
      mk({ id: 's2', isCrypto: true, timeframe: 'daily', predEdge: 62, closeTime: new Date(Date.now() + 20 * 3600e3).toISOString() }),
    ],
    's1:long:scalp');

  await c('edge=68 (below swing bar, above day bar) -> DAY event opens, far-out SWING rejected',
    [
      mk({ id: 'd1', platform: 'polymarket', predEdge: 68, closeTime: new Date(Date.now() + 24 * 3600e3).toISOString() }),
      mk({ id: 'd2', platform: 'polymarket', predEdge: 68, closeTime: new Date(Date.now() + 200 * 3600e3).toISOString() }),
    ],
    'd1:long:day');

  await c('event closing in 2h (under the 6h day-lead) -> rejected entirely',
    [mk({ id: 'lead1', platform: 'kalshi', predEdge: 90, closeTime: new Date(Date.now() + 2 * 3600e3).toISOString() })],
    '(none)');

  await c('event closing in 8h (clears the 6h day-lead) -> DAY',
    [mk({ id: 'lead2', platform: 'kalshi', predEdge: 90, closeTime: new Date(Date.now() + 8 * 3600e3).toISOString() })],
    'lead2:long:day');

  await c('two strikes of the same question -> only the first opens (dedup)',
    [
      mk({ id: 'dup1', question: 'BTC 5pm', isCrypto: true, timeframe: '15m', predEdge: 90, closeTime: new Date(Date.now() + 3600e3).toISOString() }),
      mk({ id: 'dup2', question: 'BTC 5pm', isCrypto: true, timeframe: '15m', predEdge: 92, closeTime: new Date(Date.now() + 3600e3).toISOString() }),
    ],
    'dup1:long:scalp');

  await c('sports market never opens, even at max conviction and a fully clear entry bar',
    [mk({ id: 'sport1', platform: 'kalshi', category: 'sports', predEdge: 95, closeTime: new Date(Date.now() + 24 * 3600e3).toISOString() })],
    '(none)');

  await c('sports filtered out but a qualifying economics event in the same scan still opens',
    [
      mk({ id: 'sport2', platform: 'kalshi', category: 'sports', predEdge: 95, closeTime: new Date(Date.now() + 24 * 3600e3).toISOString() }),
      mk({ id: 'econ1', platform: 'kalshi', category: 'economics', predEdge: 90, closeTime: new Date(Date.now() + 24 * 3600e3).toISOString() }),
    ],
    'econ1:long:day');

  await c('crypto is prioritized over an economics event for the single available slot',
    [
      mk({ id: 'econ2', platform: 'polymarket', category: 'economics', predEdge: 90, closeTime: new Date(Date.now() + 24 * 3600e3).toISOString() }),
      mk({ id: 'c5', isCrypto: true, timeframe: 'daily', predEdge: 90, closeTime: new Date(Date.now() + 20 * 3600e3).toISOString() }),
    ],
    'c5:long:day', 1);

  return suite;
};
