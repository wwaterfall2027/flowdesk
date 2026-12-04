// FlowDesk signal engine. Pure functions shared by the Node agent and browser tests.

const DAY_MS = 86_400_000;
const ETF_BASELINE_DAYS = 20;
const ETF_Z_THRESHOLD = 2;
const ETF_STREAK_DAYS = 3;
const FOMC_THRESHOLD_BPS = 5;
const TREASURY_THRESHOLD_BTC = 5000;
const SCORE_MIN = -2;
const SCORE_MAX = 2;

export const WEIGHTS = Object.freeze({ etf: 1, fomc: 0.5, treasury: 0.5 });

const asArray = (value) => Array.isArray(value) ? value : [];
const clampScore = (score) => Math.max(SCORE_MIN, Math.min(SCORE_MAX, score));

export function num(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function fmtUsd(value) {
  if (!Number.isFinite(value)) return '—';

  const amount = Math.abs(value);
  const sign = value < 0 ? '-' : '';

  if (amount >= 1e9) return `${sign}$${(amount / 1e9).toFixed(2)}B`;
  if (amount >= 1e6) return `${sign}$${(amount / 1e6).toFixed(1)}M`;
  return `${sign}$${Math.round(amount).toLocaleString('en-US')}`;
}

function dateMs(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;

  const timestamp = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(timestamp)) return NaN;

  return new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : NaN;
}

function mean(values) {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function sampleStd(values, average) {
  const squared = values.reduce((total, value) => total + (value - average) ** 2, 0);
  return Math.sqrt(squared / Math.max(1, values.length - 1));
}

/** Score one asset's ETF flows from daily observations in any order. */
export function etfFlowSignal(symbol, rows) {
  const byDate = new Map();

  for (const row of asArray(rows)) {
    const date = row?.date;
    const flow = num(row?.total_net_inflow);

    if (!Number.isFinite(dateMs(date)) || flow === null || byDate.has(date)) continue;
    byDate.set(date, { date, flow, assets: num(row.total_net_assets) });
  }

  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));

  if (days.length < 5) {
    return {
      kind: 'etf',
      symbol,
      score: 0,
      confidence: 'low',
      label: 'Not enough data',
      reasons: [`Only ${days.length} trading days of ETF data.`],
      facts: { days: days.length },
    };
  }

  const last = days[days.length - 1];
  const flows = days.map(({ flow }) => flow);
  const baseline = flows.slice(0, -1).slice(-ETF_BASELINE_DAYS);
  const average = mean(baseline);
  const deviation = sampleStd(baseline, average);
  const z = deviation > 0 ? (last.flow - average) / deviation : null;
  const unusuallyLarge = z !== null && Math.abs(z) >= ETF_Z_THRESHOLD;
  const sum5 = flows.slice(-5).reduce((total, flow) => total + flow, 0);
  const sign = Math.sign(last.flow);
  const flowPctAssets = last.assets > 0 ? (last.flow / last.assets) * 100 : null;

  let streak = 0;
  for (
    let index = flows.length - 1;
    index >= 0 && sign !== 0 && Math.sign(flows[index]) === sign;
    index--
  ) {
    streak++;
  }

  let score = 0;
  const reasons = [];
  const flowDescription = last.flow === 0
    ? 'zero net flow'
    : `net ${last.flow > 0 ? 'inflow' : 'outflow'} of ${fmtUsd(Math.abs(last.flow))}`;
  const latest = `Latest day (${last.date}): ${flowDescription}`;

  if (unusuallyLarge) {
    score += Math.sign(z);
    reasons.push(
      `${latest}. The flow was ${Math.abs(z).toFixed(1)} standard deviations ` +
      `${z > 0 ? 'above' : 'below'} the prior ${baseline.length}-day average.`,
    );
  } else if (z === null) {
    reasons.push(`${latest}. The comparison period had no variation, so no z-score is available.`);
  } else {
    reasons.push(`${latest}, within the normal range (z = ${z.toFixed(1)}).`);
  }

  reasons.push(`Last 5 trading days: ${fmtUsd(sum5)} net.`);

  if (streak >= ETF_STREAK_DAYS && Math.sign(sum5) === sign) {
    score += sign;
    reasons.push(`${streak} ${sign > 0 ? 'inflow' : 'outflow'} days in a row.`);
  }

  if (flowPctAssets !== null && Math.abs(flowPctAssets) >= 0.5) {
    reasons.push(`Net flow was ${flowPctAssets.toFixed(2)}% of total ETF assets.`);
  }

  score = clampScore(score);

  const labels = {
    '-2': 'Strong outflows',
    '-1': 'Leaning outflows',
    0: 'Neutral flows',
    1: 'Leaning inflows',
    2: 'Strong inflows',
  };
  const confidence = days.length >= 15 && unusuallyLarge
    ? 'high'
    : days.length >= 10 ? 'medium' : 'low';

  return {
    kind: 'etf',
    symbol,
    score,
    confidence,
    label: labels[score],
    reasons,
    facts: {
      lastDate: last.date,
      lastFlow: last.flow,
      z: z === null ? null : Number(z.toFixed(2)),
      sum5,
      streak: streak ? streak * sign : 0,
      flowPctAssets,
      days: days.length,
    },
  };
}

/** Compute the probability-weighted midpoint for one FOMC meeting. */
export function expectedRate(data, meetingIndex = 0) {
  const meeting = asArray(data?.meetings)[meetingIndex];
  const ranges = asArray(data?.rate_ranges);
  const probabilities = asArray(meeting?.probabilities);

  if (
    !Number.isFinite(dateMs(meeting?.meeting_date)) ||
    !ranges.length ||
    ranges.length !== probabilities.length
  ) {
    return null;
  }

  let total = 0;
  let weightedRate = 0;

  for (let index = 0; index < ranges.length; index++) {
    const probability = num(probabilities[index]);
    const bounds = /^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/.exec(
      String(ranges[index]).trim(),
    );

    if (!bounds || probability === null || probability < 0 || probability > 100) {
      return null;
    }

    const lower = Number(bounds[1]);
    const upper = Number(bounds[2]);
    if (!Number.isFinite(lower) || !Number.isFinite(upper) || upper <= lower) return null;

    weightedRate += probability * (lower + upper) / 2;
    total += probability;
  }

  const bps = weightedRate / total;
  return Number.isFinite(bps) ? { date: meeting.meeting_date, bps, probSum: total } : null;
}

export function fomcSignal(data, prev) {
  const current = expectedRate(data);

  if (!current) {
    return {
      kind: 'fomc',
      score: 0,
      confidence: 'low',
      label: 'No FOMC data',
      reasons: ['FOMC probabilities unavailable.'],
      facts: {},
    };
  }

  const reasons = [
    `Market-implied target rate for the ${current.date} FOMC meeting: ` +
    `${(current.bps / 100).toFixed(2)}%.`,
  ];
  const previousIndex = asArray(prev?.meetings)
    .findIndex((meeting) => meeting?.meeting_date === current.date);
  const previous = previousIndex < 0 ? null : expectedRate(prev, previousIndex);
  const delta = previous ? current.bps - previous.bps : null;

  let score = 0;
  let label = 'No comparable FOMC reading';

  if (delta === null) {
    reasons.push('No valid earlier reading for this meeting.');
  } else if (Math.abs(delta) >= FOMC_THRESHOLD_BPS) {
    score = delta < 0 ? 1 : -1;
    label = score > 0 ? 'Easing odds up' : 'Easing odds down';
    const direction = delta < 0 ? 'toward more easing' : 'toward tighter policy';
    reasons.push(`Since the last run, expectations moved ${direction} by ${Math.abs(delta).toFixed(1)} basis points.`);
  } else {
    label = 'Rates steady';
    reasons.push('Little change since the last run.');
  }

  return {
    kind: 'fomc',
    score,
    confidence: previous ? 'medium' : 'low',
    label,
    reasons,
    facts: {
      meeting: current.date,
      expectedBps: Number(current.bps.toFixed(1)),
      deltaBps: delta === null ? null : Number(delta.toFixed(1)),
    },
  };
}

/** Score reported BTC purchases within the lookback, through the brief date. */
export function treasurySignal(purchases, asOf, days = 7) {
  const end = dateMs(asOf);

  if (!Number.isFinite(end) || !Number.isSafeInteger(days) || days < 1) {
    return {
      kind: 'treasury',
      symbol: 'BTC',
      score: 0,
      confidence: 'low',
      label: 'Treasury window unavailable',
      reasons: ['A valid reference date and lookback are required.'],
      facts: { btc: 0, usd: null, buyers: [] },
    };
  }

  const cutoff = end - days * DAY_MS;
  const recent = [];

  for (const purchase of asArray(purchases)) {
    const timestamp = dateMs(purchase?.date);
    const btc = num(purchase?.btc_acq);
    const usd = num(purchase?.acq_cost);
    const ticker = typeof purchase?.ticker === 'string' ? purchase.ticker.trim() : '';

    if (timestamp > cutoff && timestamp <= end && btc > 0 && ticker) {
      recent.push({ btc, usd: usd !== null && usd >= 0 ? usd : null, ticker });
    }
  }

  const btc = recent.reduce((total, purchase) => total + purchase.btc, 0);
  const usd = recent.every((purchase) => purchase.usd !== null)
    ? recent.reduce((total, purchase) => total + purchase.usd, 0)
    : null;
  const buyers = [...new Set(recent.map((purchase) => purchase.ticker))];
  const score = btc >= TREASURY_THRESHOLD_BTC ? 1 : 0;
  const cost = usd === null ? '' : ` for ${fmtUsd(usd)}`;
  const companies = buyers.length === 1 ? 'company' : 'companies';

  const reasons = recent.length
    ? [
      `${buyers.length} tracked ${companies} (${buyers.join(', ')}) bought ` +
      `${btc.toLocaleString('en-US')} BTC${cost} in the last ${days} days.`,
    ]
    : [`No tracked corporate BTC purchases were reported in the last ${days} days.`];

  if (recent.length && usd === null) {
    reasons.push('A complete USD purchase total was unavailable.');
  }

  return {
    kind: 'treasury',
    symbol: 'BTC',
    score,
    confidence: recent.length ? 'medium' : 'low',
    label: score ? 'Corporate buying' : recent.length ? 'Buying below threshold' : 'Quiet treasuries',
    reasons,
    facts: { btc, usd, buyers },
  };
}

/** Count featured news mentions by tag, matched currency or headline. */
export function newsAttention(items, symbols) {
  const counts = Object.fromEntries(symbols.map((symbol) => [symbol, 0]));
  const headlines = Object.fromEntries(symbols.map((symbol) => [symbol, []]));
  const matchers = symbols.map((symbol) => {
    const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return { symbol, pattern: new RegExp(`\\b${escaped}\\b`, 'i') };
  });

  for (const item of asArray(items)) {
    if (!item || typeof item !== 'object') continue;

    const title = typeof item.title === 'string' ? item.title : '';
    const currencies = asArray(item.matched_currencies).map(
      (currency) => currency?.symbol ?? currency?.currency_symbol ?? currency,
    );
    const tags = new Set(
      [...asArray(item.tags), ...currencies]
        .filter((tag) => typeof tag === 'string')
        .map((tag) => tag.trim().toUpperCase()),
    );

    for (const { symbol, pattern } of matchers) {
      if (!tags.has(symbol.toUpperCase()) && !pattern.test(title)) continue;

      counts[symbol]++;
      if (title && headlines[symbol].length < 3) {
        headlines[symbol].push({
          title,
          link: item.source_link,
          time: item.release_time,
        });
      }
    }
  }

  return { counts, headlines };
}

/** Combine the weighted signals and clamp the result to the published range. */
export function deskView(symbol, parts) {
  const used = asArray(parts).filter((part) => part && Number.isFinite(part.score));
  const raw = used.reduce((total, part) => total + (WEIGHTS[part.kind] ?? 0) * part.score, 0);
  const score = Math.round(clampScore(raw) * 10) / 10;
  const stance = score >= 1 ? 'Constructive' : score <= -1 ? 'Cautious' : 'Neutral';
  const confidence = used.some((part) => part.confidence === 'high')
    ? 'high'
    : used.some((part) => part.confidence === 'medium') ? 'medium' : 'low';

  return {
    symbol,
    score,
    stance,
    confidence,
    drivers: used.map(({ kind, label, score: driverScore }) => ({
      kind,
      label,
      score: driverScore,
    })),
  };
}

export function riskChecks({ asOf, etf, fomc, sourceMode }) {
  const risks = [];
  const reference = dateMs(asOf);

  if (sourceMode === 'sample') {
    risks.push('SAMPLE DATA: this brief was built from example data, not live SoSoValue data.');
  }

  for (const signal of asArray(etf)) {
    const timestamp = dateMs(signal.facts?.lastDate);

    if (!Number.isFinite(timestamp)) {
      risks.push(`${signal.symbol} has insufficient ETF history for a flow signal.`);
      continue;
    }

    const age = (reference - timestamp) / DAY_MS;
    if (age > 4) {
      risks.push(`${signal.symbol} ETF data is ${Math.floor(age)} days old (market holiday or delayed source).`);
    }
  }

  if (fomc?.confidence === 'low') {
    risks.push('FOMC change requires two valid readings for the same meeting.');
  }

  risks.push('Signals describe flows and expectations, not prices. They are not investment advice.');
  return risks;
}

/** Build the daily brief from the raw provider payloads. */
export function buildBrief({
  asOf,
  sourceMode,
  etfBySymbol,
  fomc,
  fomcPrev,
  purchases,
  news,
  market,
}) {
  const reference = dateMs(asOf);
  const etf = Object.entries(etfBySymbol ?? {}).map(([symbol, rows]) => {
    const observations = asArray(rows).filter((row) => dateMs(row?.date) <= reference);
    return etfFlowSignal(symbol, observations);
  });
  const symbols = etf.map(({ symbol }) => symbol);
  const fomcSig = fomcSignal(fomc, fomcPrev);
  const treasury = treasurySignal(purchases, asOf);
  const attention = newsAttention(news, symbols);
  const views = etf.map((signal) => deskView(signal.symbol, [
    signal,
    fomcSig,
    signal.symbol === 'BTC' ? treasury : null,
  ]));

  const strongest = etf
    .filter((signal) => Number.isFinite(signal.facts.lastFlow))
    .sort((a, b) => Math.abs(b.facts.z ?? 0) - Math.abs(a.facts.z ?? 0))[0];

  const headline = strongest
    ? `${strongest.symbol} ETFs: ${strongest.label.toLowerCase()} ` +
      `(${fmtUsd(strongest.facts.lastFlow)} on ${strongest.facts.lastDate}). ${fomcSig.label}.`
    : fomcSig.label;

  return {
    asOf,
    sourceMode,
    headline,
    market: market ? {
      capUsd: num(market.total_market_cap),
      capChangePct: num(market.total_market_cap_change_pct),
      volume24h: num(market.total_volume_24h),
    } : null,
    views,
    etf,
    fomc: fomcSig,
    treasury,
    attention,
    risks: riskChecks({ asOf, etf, fomc: fomcSig, sourceMode }),
    method: {
      weights: WEIGHTS,
      scoreRange: [SCORE_MIN, SCORE_MAX],
      scoreRule: 'Sum the weighted signals, clamp to the published range, then round to one decimal.',
      etfZ: `latest day vs up to ${ETF_BASELINE_DAYS} prior trading days`,
      etfZThreshold: ETF_Z_THRESHOLD,
      streak: `${ETF_STREAK_DAYS}+ same-sign days add one directional point when the five-day net agrees`,
      fomcThresholdBps: FOMC_THRESHOLD_BPS,
      treasuryThresholdBtc: TREASURY_THRESHOLD_BTC,
    },
  };
}
