const $ = (selector) => document.querySelector(selector);

const entities = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => entities[char]);
const list = (value) => Array.isArray(value) ? value : [];

function scoreClass(score) {
  if (!Number.isFinite(score)) return 'flat';
  return score > 0 ? 'up' : score < 0 ? 'down' : 'flat';
}

function signed(score) {
  if (!Number.isFinite(score)) return '—';
  return `${score > 0 ? '+' : ''}${score}`;
}

function usd(value) {
  if (!Number.isFinite(value)) return '—';

  const amount = Math.abs(value);
  const sign = value < 0 ? '-' : '';

  if (amount >= 1e12) return `${sign}$${(amount / 1e12).toFixed(2)}T`;
  if (amount >= 1e9) return `${sign}$${(amount / 1e9).toFixed(2)}B`;
  if (amount >= 1e6) return `${sign}$${(amount / 1e6).toFixed(1)}M`;
  return `${sign}$${Math.round(amount)}`;
}

function meter(score) {
  if (!Number.isFinite(score)) return '';
  const position = Math.min(100, Math.max(0, ((score + 2) / 4) * 100));
  return `<div class="meter" aria-hidden="true"><i style="left:${position}%"></i></div>`;
}

function headlineWithSource(headline, sourceMode) {
  const text = String(headline ?? '');

  if (sourceMode === 'sample' && !/^sample(?: data)?\b/i.test(text)) {
    return `SAMPLE DATA — ${text}`;
  }

  return text;
}

function newsLink(value) {
  if (typeof value !== 'string' || !value.trim()) return null;

  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function fetchJson(url, signal) {
  const response = await fetch(url, { cache: 'no-store', signal });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  try {
    return await response.json();
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('The server returned invalid JSON.');
  }
}

function reasons(items) {
  return `<ul class="reasons small">${list(items)
    .map((item) => `<li>${esc(item)}</li>`)
    .join('')}</ul>`;
}

function signalCard(signal) {
  if (!signal) return '<p class="muted">Data unavailable.</p>';

  return `
    <div class="${scoreClass(signal.score)}" style="font-weight:700">${esc(signal.label)}</div>
    ${reasons(signal.reasons)}`;
}

function renderBrief(brief) {
  const views = list(brief.views);
  const timestamp = typeof brief.generatedAt === 'string'
    ? Date.parse(brief.generatedAt)
    : NaN;
  const details = [`Brief for ${brief.asOf}`];

  if (Number.isFinite(timestamp)) {
    const utcTime = new Date(timestamp).toISOString().slice(0, 16).replace('T', ' ');
    details.push(`generated ${utcTime} UTC`);
  }

  details.push(`source: ${brief.sourceMode || 'unknown'}`);

  $('#asof').textContent = details.join(' · ');
  $('#headline').textContent = headlineWithSource(brief.headline, brief.sourceMode);
  $('#sampleBanner').innerHTML = brief.sourceMode === 'sample'
    ? `<div class="warn">Sample data: this brief uses synthetic example data in SoSoValue's format.</div>`
    : '';

  const market = brief.market;
  const change = market?.capChangePct;
  const changeText = Number.isFinite(change) ? `${signed(change)}%` : '—';

  $('#kpis').innerHTML = market ? `
    <div><span class="muted small">Crypto market cap</span><b>${usd(market.capUsd)}</b></div>
    <div><span class="muted small">24h change</span><b class="${scoreClass(change)}">${changeText}</b></div>
    <div><span class="muted small">24h volume</span><b>${usd(market.volume24h)}</b></div>` : '';

  const summary = views
    .map((view) => `${view.symbol}: ${view.stance} (${signed(view.score)})`)
    .join(' · ');

  $('#aiCard').innerHTML = `
    <div class="muted small">Desk summary</div>
    <p style="margin:6px 0 0">${esc(summary || 'Signals unavailable for this brief.')}</p>`;

  $('#views').innerHTML = views.map((view) => {
    const stanceClass = view.stance === 'Constructive'
      ? 'up'
      : view.stance === 'Cautious' ? 'down' : 'flat';

    const drivers = list(view.drivers).map((driver) => (
      `${esc(String(driver.kind ?? '').toUpperCase())}: ${esc(driver.label)} (${signed(driver.score)})`
    )).join('<br>');

    return `
      <div class="card view">
        <div style="display:flex;justify-content:space-between;align-items:baseline">
          <span class="sym">${esc(view.symbol)}</span>
          <span class="pill">${esc(view.confidence)} confidence</span>
        </div>
        <div class="stance ${stanceClass}">${esc(view.stance)} · ${signed(view.score)}</div>
        ${meter(view.score)}
        <div class="small muted">${drivers}</div>
      </div>`;
  }).join('');

  $('#etf').innerHTML = list(brief.etf).map((etf) => `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:baseline">
        <b>${esc(etf.symbol)} spot ETFs</b>
        <span class="${scoreClass(etf.score)}" style="font-weight:700">${esc(etf.label)}</span>
      </div>
      ${reasons(etf.reasons)}
    </div>`).join('');

  $('#fomc').innerHTML = signalCard(brief.fomc);
  $('#treasury').innerHTML = signalCard(brief.treasury);

  const counts = brief.attention?.counts ?? {};
  const headlines = brief.attention?.headlines ?? {};
  const newsRows = Object.entries(counts).map(([symbol, count]) => {
    const items = list(headlines[symbol]).map((item) => {
      const title = esc(item.title);
      const link = newsLink(item.link);

      return link
        ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">${title}</a>`
        : title;
    }).join('<br>');

    return `<tr>
      <td><b>${esc(symbol)}</b></td>
      <td>${esc(count)}</td>
      <td class="small">${items || '<span class="muted">—</span>'}</td>
    </tr>`;
  });

  $('#news').innerHTML = `
    <tr><th>Asset</th><th>Mentions</th><th>Top headlines</th></tr>
    ${newsRows.join('') || '<tr><td colspan="3" class="muted">No headlines available.</td></tr>'}`;

  const risks = list(brief.risks).map((risk) => `<li>${esc(risk)}</li>`);
  const sourceErrors = list(brief.sourceErrors);

  if (sourceErrors.length) {
    risks.push(`<li>Source issues: ${esc(sourceErrors.join('; '))}</li>`);
  }

  $('#risks').innerHTML = risks.join('');

  const method = brief.method;
  const treasuryThreshold = Number.isFinite(method?.treasuryThresholdBtc)
    ? method.treasuryThresholdBtc.toLocaleString('en-US')
    : '—';

  $('#method').innerHTML = method ? `
    <p style="margin-top:0">Each asset gets a score from −2 to +2.</p>
    <ul class="reasons">
      <li><b>ETF flows</b> (weight ${esc(method.weights?.etf ?? '—')}).
        The z-score compares the ${esc(method.etfZ)}. ${esc(method.streak)}.</li>
      <li><b>Fed expectations</b> (weight ${esc(method.weights?.fomc ?? '—')}).
        The signal is +1 when the implied rate falls by ${esc(method.fomcThresholdBps ?? '—')}
        basis points or more, and −1 when it rises by that amount.</li>
      <li><b>Corporate buying</b> (weight ${esc(method.weights?.treasury ?? '—')}, BTC only).
        The signal is +1 when tracked companies buy at least ${treasuryThreshold} BTC in seven days.</li>
    </ul>` : '<p class="muted">Methodology unavailable for this brief.</p>';
}

let activeRequest;

async function loadBrief(date) {
  activeRequest?.abort();

  const request = new AbortController();
  activeRequest = request;
  const url = date ? `data/history/${date}.json` : 'data/latest.json';

  try {
    const brief = await fetchJson(url, request.signal);
    if (activeRequest !== request) return;

    if (
      !brief ||
      typeof brief !== 'object' ||
      !validDate(brief.asOf) ||
      typeof brief.headline !== 'string' ||
      !Array.isArray(brief.views)
    ) {
      throw new Error('The file is missing required brief fields.');
    }

    if (date && brief.asOf !== date) {
      throw new Error('The brief date does not match the requested date.');
    }

    renderBrief(brief);
    if (date) window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (error) {
    if (activeRequest !== request) return;

    const target = date ? `the brief for ${date}` : 'the latest brief';
    const displayedDate = $('#headline').textContent ? ' The previous view is still displayed.' : '';
    $('#asof').textContent = `Could not load ${target}: ${error.message}.${displayedDate}`
      .replace(/\.\./g, '.');
  } finally {
    if (activeRequest === request) document.body.dataset.ready = '1';
  }
}

async function loadHistory() {
  const table = $('#history');

  try {
    const index = await fetchJson('data/index.json');
    if (!Array.isArray(index)) throw new Error('Invalid history index.');

    const rows = index.filter((entry) => validDate(entry?.date)).map((entry) => `
      <tr>
        <td><a href="#${entry.date}">${entry.date}</a></td>
        <td>${esc(headlineWithSource(entry.headline, entry.sourceMode))}</td>
        <td class="small muted">${esc(entry.sourceMode)}</td>
      </tr>`);

    table.innerHTML = `
      <tr><th>Date</th><th>Headline</th><th>Source</th></tr>
      ${rows.join('') || '<tr><td colspan="3" class="muted">No saved briefs.</td></tr>'}`;
  } catch {
    table.innerHTML = '<tr><td colspan="3" class="muted">Could not load history.</td></tr>';
  }
}

function loadSelectedBrief() {
  const date = location.hash.slice(1);
  void loadBrief(validDate(date) ? date : undefined);
}

window.addEventListener('hashchange', loadSelectedBrief);
loadSelectedBrief();
void loadHistory();
