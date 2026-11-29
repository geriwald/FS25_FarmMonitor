// Number formatting for the dashboard, in the dashboard's language.
// Loaded as-is by the browser and unit-tested with node (tests/js/).
(function (root) {
  const LANGS = ['cs', 'de', 'en', 'es', 'fr', 'hu', 'ja', 'ko', 'nl', 'pl', 'pt', 'ro', 'tr', 'zh'];
  const REGION = { de: 'de-DE', en: 'en-US', fr: 'fr-FR' };

  // Same fallback as i18next (fallbackLng: 'de').
  function numberLocale(lang) {
    const code = LANGS.includes(lang) ? lang : 'de';
    return REGION[code] || code;
  }

  function formatNumber(n, lang) {
    if (n == null) return '—';
    return n.toLocaleString(numberLocale(lang));
  }

  // A value and its unit, joined by a no-break space so the unit never
  // starts a line on its own.
  function withUnit(text, unit) {
    return text + '\u00a0' + unit;
  }

  // n percent, the way the language writes it (fr "42 %", en "42%").
  function formatPercent(n, lang, digits = 0) {
    if (n == null || Number.isNaN(n)) return '—';
    return (n / 100).toLocaleString(numberLocale(lang), { style: 'percent', minimumFractionDigits: 0, maximumFractionDigits: digits });
  }

  function formatCurrency(n, lang, symbol) {
    if (n == null || n === 0) return '—';
    return withUnit(n.toLocaleString(numberLocale(lang), { minimumFractionDigits: 0, maximumFractionDigits: 0 }), symbol);
  }

  // A price per litre, shown the way Farming Simulator shows it: per 1000
  // litres, rounded to the currency unit (fr "1 792 € / 1000 l", en
  // "€1,792 / 1000 l"). The game's symbol, placed where the language puts a
  // currency; without a known currency code, after the amount.
  function formatPricePer1000L(n, lang, symbol, code, per) {
    if (n == null || n === 0) return '—';
    const v = Math.round(n * 1000) || 0;
    let money;
    try {
      money = new Intl.NumberFormat(numberLocale(lang), { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 0, maximumFractionDigits: 0 })
        .formatToParts(v).map(p => p.type === 'currency' ? symbol : p.value).join('');
    } catch (e) {
      money = withUnit(v.toLocaleString(numberLocale(lang)), symbol);
    }
    return withUnit(money, String(per).replace(/ /g, '\u00a0'));
  }

  // A name from the game, shown without the full stop the game puts after
  // some place names ("Silo de ferme alpine.").
  function gameName(n) {
    return String(n ?? '').replace(/[.\s]+$/, '');
  }

  // Every `name` field of the data, cleaned in place, once as it arrives.
  function cleanGameNames(o) {
    if (Array.isArray(o)) o.forEach(cleanGameNames);
    else if (o && typeof o === 'object') {
      for (const k of Object.keys(o)) {
        if (k === 'name' && typeof o[k] === 'string') o[k] = gameName(o[k]);
        else if (o[k] && typeof o[k] === 'object') cleanGameNames(o[k]);
      }
    }
    return o;
  }

  const api = { numberLocale, formatNumber, withUnit, formatPercent, formatCurrency, formatPricePer1000L, gameName, cleanGameNames };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FarmFormat = api;
})(this);
