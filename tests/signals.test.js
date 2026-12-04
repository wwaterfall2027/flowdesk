// Shared by tests/index.html and tests/run-node.mjs.
import {
  buildBrief,
  deskView,
  etfFlowSignal,
  expectedRate,
  fomcSignal,
  newsAttention,
  riskChecks,
  treasurySignal,
} from '../src/signals.js';
import { groundedNumbers } from '../src/guard.js';
import { sampleData } from '../fixtures/sample.mjs';

function equal(actual, expected, label = 'value') {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function near(actual, expected, tolerance, label = 'value') {
  if (!Number.isFinite(actual) || Math.abs(actual - expected) > tolerance) {
    throw new Error(`${label}: expected ${expected} ± ${tolerance}, got ${actual}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function etfDays(finalFlow) {
  const rows = Array.from({ length: 20 }, (_, index) => ({
    date: `2026-10-${String(index + 1).padStart(2, '0')}`,
    total_net_inflow: index % 2 ? 120e6 : 80e6,
    total_net_assets: 100e9,
  }));

  rows.push({
    date: '2026-10-21',
    total_net_inflow: finalFlow,
    total_net_assets: 100e9,
  });

  return rows;
}

function fomcData(probabilities, date = '2026-12-09') {
  return {
    rate_ranges: ['350-375', '375-400'],
    meetings: [{ meeting_date: date, probabilities }],
  };
}

export function run() {
  const results = [];

  function test(name, execute) {
    try {
      execute();
      results.push({ name, ok: true });
    } catch (error) {
      results.push({
        name,
        ok: false,
        err: error instanceof Error ? error.message : String(error),
      });
    }
  }

  test('ETF: a normal day without a qualifying streak scores zero', () => {
    const rows = etfDays(100e6).map((row, index) => ({
      ...row,
      total_net_inflow: index % 2 ? -50e6 : 50e6,
    }));

    equal(etfFlowSignal('BTC', rows).score, 0);
  });

  test('ETF: an unusually large inflow with an inflow streak scores +2', () => {
    const signal = etfFlowSignal('BTC', etfDays(900e6));

    equal(signal.score, 2);
    assert(signal.facts.z > 2, 'Expected a z-score above 2.');
    equal(signal.label, 'Strong inflows');
  });

  test('ETF: an unusually large outflow scores negative', () => {
    const signal = etfFlowSignal('ETH', etfDays(-700e6));

    assert(signal.score < 0, 'Expected a negative score.');
    assert(signal.facts.z < -2, 'Expected a z-score below -2.');
  });

  test('ETF: z-score matches a hand calculation', () => {
    const sampleDeviation = Math.sqrt(20 * (20e6) ** 2 / 19);
    const signal = etfFlowSignal('BTC', etfDays(300e6));

    near(signal.facts.z, (300e6 - 100e6) / sampleDeviation, 0.01, 'z-score');
  });

  test('ETF: input order does not affect distinct observations', () => {
    const rows = etfDays(900e6);
    const forward = etfFlowSignal('BTC', rows);
    const reversed = etfFlowSignal('BTC', [...rows].reverse());

    equal(JSON.stringify(forward), JSON.stringify(reversed));
  });

  test('ETF: duplicate dates count once and invalid flows are skipped', () => {
    const rows = etfDays(900e6);
    const signal = etfFlowSignal('BTC', [
      ...rows,
      { ...rows[0] },
      { date: '2026-10-22', total_net_inflow: 'invalid' },
    ]);

    equal(signal.facts.days, 21);
    equal(signal.facts.lastDate, '2026-10-21');
  });

  test('ETF: fewer than five observations gives a low-confidence neutral score', () => {
    const signal = etfFlowSignal('SOL', etfDays(1e6).slice(0, 3));

    equal(signal.score, 0);
    equal(signal.confidence, 'low');
  });

  test('ETF: numeric strings from the API are parsed', () => {
    const rows = etfDays(900e6).map((row) => ({
      ...row,
      total_net_inflow: String(row.total_net_inflow),
    }));

    equal(etfFlowSignal('BTC', rows).score, 2);
  });

  test('ETF: a baseline without variation has no z-score', () => {
    const rows = etfDays(100e6).map((row) => ({
      ...row,
      total_net_inflow: 100e6,
    }));

    equal(etfFlowSignal('BTC', rows).facts.z, null);
  });

  test('FOMC: expected rate is the probability-weighted midpoint', () => {
    const reading = expectedRate(fomcData(['40.0', '60.0']));

    near(reading?.bps, 0.4 * 362.5 + 0.6 * 387.5, 1e-9);
  });

  test('FOMC: a lower implied rate scores +1', () => {
    const signal = fomcSignal(
      fomcData(['60.0', '40.0']),
      fomcData(['30.0', '70.0']),
    );

    equal(signal.score, 1);
    near(signal.facts.deltaBps, -7.5, 1e-9);
  });

  test('FOMC: small moves and first readings score zero', () => {
    const current = fomcData(['41.0', '59.0']);

    equal(fomcSignal(current, fomcData(['40.0', '60.0'])).score, 0);

    const first = fomcSignal(current, null);
    equal(first.score, 0);
    equal(first.facts.deltaBps, null);
  });

  test('FOMC: missing probabilities invalidate the reading', () => {
    equal(expectedRate(fomcData(['50.0', null])), null);
  });

  test('FOMC: a zero probability is valid', () => {
    near(expectedRate(fomcData(['100.0', '0.0']))?.bps, 362.5, 1e-9);
  });

  test('FOMC: compares the same meeting even if its position changed', () => {
    const previous = fomcData(['30.0', '70.0']);
    previous.meetings.unshift({
      meeting_date: '2026-11-04',
      probabilities: ['50.0', '50.0'],
    });

    const signal = fomcSignal(fomcData(['60.0', '40.0']), previous);

    equal(signal.score, 1);
    near(signal.facts.deltaBps, -7.5, 1e-9);
  });

  test('Treasury: includes only the seven-day window and deduplicates buyers', () => {
    const signal = treasurySignal([
      { date: '2026-11-06', ticker: 'MARA', btc_acq: 9000, acq_cost: 900e6 },
      { date: '2026-11-07', ticker: 'MSTR', btc_acq: 4000, acq_cost: 400e6 },
      { date: '2026-11-13', ticker: 'MSTR', btc_acq: 1500, acq_cost: 150e6 },
      { date: '2026-11-14', ticker: 'MARA', btc_acq: 9000, acq_cost: 900e6 },
    ], '2026-11-13');

    equal(signal.facts.btc, 5500);
    equal(signal.facts.usd, 550e6);
    equal(signal.score, 1);
    equal(signal.facts.buyers.join(','), 'MSTR');
  });

  test('Treasury: an unreported purchase cost leaves the USD total unknown', () => {
    const signal = treasurySignal([
      { date: '2026-11-10', ticker: 'MSTR', btc_acq: 5000, acq_cost: null },
    ], '2026-11-13');

    equal(signal.facts.btc, 5000);
    equal(signal.facts.usd, null);
    equal(signal.score, 1);
  });

  test('News: counts tags, matched currencies and headline mentions', () => {
    const attention = newsAttention([
      { title: 'btc ETF inflows jump', tags: ['ETF'] },
      { title: 'Solana upgrade', matched_currencies: [{ symbol: 'SOL' }] },
      { title: 'Macro week', tags: ['btc'] },
    ], ['BTC', 'SOL', 'ETH']);

    equal(attention.counts.BTC, 2);
    equal(attention.counts.SOL, 1);
    equal(attention.counts.ETH, 0);
  });

  test('Desk view: applies weights and caps the composite score', () => {
    const etf = { kind: 'etf', score: 2, confidence: 'high', label: 'Strong inflows' };
    const fomc = { kind: 'fomc', score: 1, confidence: 'medium', label: 'Easing odds up' };
    const treasury = { kind: 'treasury', score: 1, confidence: 'medium', label: 'Corporate buying' };

    equal(deskView('BTC', [fomc, treasury]).score, 1, 'weighted contribution');

    const view = deskView('BTC', [etf, fomc, treasury]);
    equal(view.score, 2, 'capped score');
    equal(view.stance, 'Constructive');
    equal(view.confidence, 'high');
  });

  test('Risk checks identify sample data and stale ETF observations', () => {
    const risks = riskChecks({
      asOf: '2026-11-13',
      etf: [{ symbol: 'BTC', facts: { lastDate: '2026-11-03' } }],
      fomc: { confidence: 'medium' },
      sourceMode: 'sample',
    });

    assert(risks[0].startsWith('SAMPLE DATA'), 'Expected a sample-data notice.');
    assert(risks.some((risk) => risk.includes('10 days old')), 'Expected a stale-data notice.');
  });

  test('Full brief builds views and excludes ETF data after the reference date', () => {
    const rows = etfDays(900e6);
    const brief = buildBrief({
      asOf: '2026-10-21',
      sourceMode: 'sample',
      etfBySymbol: {
        BTC: [...rows, { date: '2026-10-22', total_net_inflow: 5e9 }],
        ETH: etfDays(-700e6),
      },
      fomc: fomcData(['60.0', '40.0']),
      fomcPrev: fomcData(['30.0', '70.0']),
      purchases: [],
      news: [],
      market: {
        total_market_cap: '1',
        total_market_cap_change_pct: '0.5',
        total_volume_24h: '2',
      },
    });

    equal(brief.views.length, 2);
    equal(brief.etf.find((signal) => signal.symbol === 'BTC')?.facts.lastDate, '2026-10-21');
    equal(brief.method.scoreRange.join(','), '-2,2');
    assert(brief.headline.includes('ETFs'), 'Expected an ETF headline.');
    assert(brief.views.every((view) => view.drivers.length >= 2), 'Expected drivers on each view.');
  });

  test('AI guard: accepts known values with equivalent formatting', () => {
    const facts = { flow: '$912.0M', date: '2026-11-12', rate: '3.66%', move: '5.7 basis points' };
    const result = groundedNumbers(
      'BTC ETFs took in $912M on 2026-11-12. The rate was 3.66% after a 5.7 bps move.',
      facts,
    );

    equal(result.ok, true);
  });

  test('AI guard: reports an unsupported number in its original format', () => {
    const result = groundedNumbers('BTC could reach $150,000 soon.', { flow: '$912.0M' });

    equal(result.ok, false);
    equal(result.extra.join(','), '$150,000');
  });

  test('AI guard: rejects changes to sign, unit or date', () => {
    const facts = { flow: '-$238.0M', rate: '3.66%', date: '2026-11-12' };

    for (const claim of ['$238M', '-$238B', '3.66 bps', '2026-11-13']) {
      equal(groundedNumbers(claim, facts).ok, false, claim);
    }
  });

  test('Sample data: produces four views, a measured FOMC change and the capped BTC score', () => {
    const sample = sampleData();
    const brief = buildBrief({ ...sample, asOf: '2026-11-13', sourceMode: 'sample' });
    const btcView = brief.views.find((view) => view.symbol === 'BTC');
    const btcEtf = brief.etf.find((signal) => signal.symbol === 'BTC');

    equal(brief.views.map((view) => view.symbol).join(','), 'BTC,ETH,SOL,XRP');
    equal(btcView?.score, 2);
    equal(btcEtf?.facts.days, 31);
    equal(btcEtf?.facts.lastDate, '2026-11-12');
    near(brief.fomc.facts.deltaBps, -5.7, 0.01);
    assert(brief.headline.startsWith('ETH ETFs:'), 'Expected the strongest ETF deviation in the headline.');
    assert(brief.risks[0].startsWith('SAMPLE DATA'), 'Expected a sample-data notice.');
  });

  return results;
}
