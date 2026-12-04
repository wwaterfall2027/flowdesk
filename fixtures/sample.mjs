// Deterministic synthetic data for local runs and tests.
// The fields match the SoSoValue payloads consumed by the FlowDesk agent.

const RANDOM_MODULUS = 2 ** 32;
const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_SAMPLE_DAY = Date.UTC(2026, 9, 1);
const LAST_SAMPLE_DAY = Date.UTC(2026, 10, 12);
const SAMPLE_TIMESTAMP = 1794600000000;

function sampleWeekdays() {
  const days = [];

  for (let timestamp = FIRST_SAMPLE_DAY; timestamp <= LAST_SAMPLE_DAY; timestamp += DAY_MS) {
    const date = new Date(timestamp);
    const weekday = date.getUTCDay();

    if (weekday >= 1 && weekday <= 5) {
      days.push(date.toISOString().slice(0, 10));
    }
  }

  return days;
}

export function sampleData() {
  let state = 42;

  function random() {
    state = (state * 1664525 + 1013904223) % RANDOM_MODULUS;
    return state / RANDOM_MODULUS;
  }

  function centeredNoise() {
    let total = 0;

    for (let draw = 0; draw < 6; draw++) {
      total += random();
    }

    return total - 3;
  }

  const tradingDays = sampleWeekdays();

  function etf({
    meanMillions,
    noiseMillions,
    assetsBillions,
    finalFlowMillions,
    streakBoostMillions = 0,
  }) {
    let cumulativeFlow = assetsBillions * 0.3e9;

    const rows = tradingDays.map((date, index) => {
      let flow = (meanMillions + noiseMillions * centeredNoise()) * 1e6;

      if (streakBoostMillions && index >= tradingDays.length - 4) {
        flow = Math.abs(flow) + streakBoostMillions * 1e6;
      }

      if (index === tradingDays.length - 1) {
        flow = finalFlowMillions * 1e6;
      }

      cumulativeFlow += flow;

      return {
        date,
        total_net_inflow: Math.round(flow).toFixed(16),
        total_value_traded: Math.round((2 + random() * 3) * 1e9).toFixed(16),
        total_net_assets: Math.round(
          assetsBillions * 1e9 + cumulativeFlow * 0.1,
        ).toFixed(16),
        cum_net_inflow: cumulativeFlow.toFixed(16),
      };
    });

    // The agent receives the newest observation first.
    return rows.reverse();
  }

  const rateRanges = ['300-325', '325-350', '350-375', '375-400', '400-425'];

  return {
    etfBySymbol: {
      BTC: etf({
        meanMillions: 60,
        noiseMillions: 180,
        assetsBillions: 140,
        finalFlowMillions: 912,
        streakBoostMillions: 150,
      }),
      ETH: etf({
        meanMillions: 10,
        noiseMillions: 60,
        assetsBillions: 22,
        finalFlowMillions: -238,
      }),
      SOL: etf({
        meanMillions: 2,
        noiseMillions: 6,
        assetsBillions: 1.2,
        finalFlowMillions: 4,
      }),
      XRP: etf({
        meanMillions: 1,
        noiseMillions: 3,
        assetsBillions: 0.6,
        finalFlowMillions: 1,
      }),
    },
    fomc: {
      rate_ranges: rateRanges,
      meetings: [
        {
          meeting_date: '2026-12-09',
          probabilities: ['0.0', '12.4', '63.1', '24.5', '0.0'],
        },
        {
          meeting_date: '2027-01-27',
          probabilities: ['8.2', '41.0', '40.3', '10.5', '0.0'],
        },
      ],
      as_of: SAMPLE_TIMESTAMP,
    },
    fomcPrev: {
      rate_ranges: [...rateRanges],
      meetings: [
        {
          meeting_date: '2026-12-09',
          probabilities: ['0.0', '5.0', '55.0', '40.0', '0.0'],
        },
      ],
    },
    market: {
      total_market_cap: '3412000000000.00',
      total_market_cap_change_pct: '1.8',
      total_volume_24h: '118000000000.00',
      eth_gas_gwei: '0.21',
      btc_gas_sat_vb: '4',
      as_of: SAMPLE_TIMESTAMP,
    },
    news: [
      {
        id: 's1',
        source_link: 'https://sosovalue.com/',
        release_time: 1794590000000,
        title: 'Sample: BTC spot ETFs log their largest inflow day this month',
        tags: ['ETF', 'BTC'],
      },
      {
        id: 's2',
        source_link: 'https://sosovalue.com/',
        release_time: 1794580000000,
        title: 'Sample: ETH ETFs see a second day of redemptions',
        tags: ['ETF', 'ETH'],
      },
      {
        id: 's3',
        source_link: 'https://sosovalue.com/',
        release_time: 1794570000000,
        title: 'Sample: futures traders price higher odds of a December cut',
        tags: ['Macro'],
      },
      {
        id: 's4',
        source_link: 'https://sosovalue.com/',
        release_time: 1794560000000,
        title: 'Sample: SOL ETF volumes stay muted',
        matched_currencies: [{ symbol: 'SOL' }],
      },
    ],
    purchases: [
      {
        date: '2026-11-10',
        ticker: 'MSTR',
        btc_holding: 690000,
        btc_acq: 4200,
        acq_cost: 420000000,
        avg_btc_cost: 71000,
      },
      {
        date: '2026-11-11',
        ticker: 'MARA',
        btc_holding: 52000,
        btc_acq: 900,
        acq_cost: 91000000,
        avg_btc_cost: 68000,
      },
    ],
  };
}
