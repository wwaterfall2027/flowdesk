// Numeric consistency check for optional AI summaries.
// Matches whole numeric values, including their sign, currency and unit.
// A match certifies numeric presence only. Claims can still misattribute a value.

const NUMBER_PATTERN =
  /(?<date>\b\d{4}-\d{2}-\d{2}\b)|(?<signBefore>[+\-−])?(?<currency>[$€£])?(?<signAfter>[+\-−])?(?<amount>(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?<unit>[kmbt]\b|\s*%|\s+(?:basis\s+points?|bps?|BTC|ETH|SOL|XRP|USD|EUR|GBP)\b)?/gi;

function normalizeAmount(amount) {
  const [whole, fraction = ''] = amount.replace(/,/g, '').split('.');
  const integer = whole.replace(/^0+(?=\d)/, '') || '0';
  const decimal = fraction.replace(/0+$/, '');

  return decimal ? `${integer}.${decimal}` : integer;
}

function normalizeUnit(unit = '') {
  const text = unit.trim().toLowerCase();

  if (/^(?:basis\s+points?|bps?)$/.test(text)) {
    return 'bps';
  }

  return text;
}

function numericTokens(text) {
  return Array.from(String(text ?? '').matchAll(NUMBER_PATTERN), (match) => {
    const { date, signBefore, currency, signAfter, amount, unit } = match.groups;

    if (date) {
      return { key: `date:${date}`, original: date };
    }

    const value = normalizeAmount(amount);
    const negative = /[-−]/.test(signBefore ?? signAfter ?? '');
    const sign = negative && value !== '0' ? '-' : '';

    return {
      key: `${sign}${currency ?? ''}${value}|${normalizeUnit(unit)}`,
      original: match[0],
    };
  });
}

export function groundedNumbers(text, facts) {
  const allowed = new Set(
    numericTokens(JSON.stringify(facts)).map(({ key }) => key),
  );

  const extra = [
    ...new Set(
      numericTokens(text)
        .filter(({ key }) => !allowed.has(key))
        .map(({ original }) => original),
    ),
  ];

  return { ok: extra.length === 0, extra };
}
