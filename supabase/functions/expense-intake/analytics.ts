import { categories } from './prompt.ts';

type Metric = 'total' | 'average' | 'ranking' | 'comparison';
type Scope = {
  start_date: string;
  end_date: string;
  categories: string[];
  exclusions: string[];
  metric: Metric;
  comparison?: { start_date: string; end_date: string };
  compare_average?: boolean;
};

const aliases: Record<string, string> = {
  grocery: 'Groceries', eating: 'Dining', food: 'Dining', meals: 'Dining',
  restaurants: 'Dining', khana: 'Dining', kirana: 'Groceries', transport: 'Travel', commuting: 'Travel',
  किराना: 'Groceries', खाना: 'Dining', यात्रा: 'Travel',
};
const validDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const iso = (date: Date) => date.toISOString().slice(0, 10);
function shift(day: string, days: number) {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return iso(date);
}
function month(day: string, offset: number) {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return iso(date);
}
function dateRange(query: string, today: string) {
  const explicit = query.match(/\d{4}-\d{2}-\d{2}/g);
  if (explicit) return { start_date: explicit[0], end_date: explicit[1] || explicit[0] };
  const lastDays = query.match(/\b(?:last|past)\s+(\d{1,4})\s+days?\b/i);
  if (lastDays) return { start_date: shift(today, 1 - Number(lastDays[1])), end_date: today };
  const weekday = (new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7;
  if (/\b(?:last week|previous week)\b/i.test(query)) {
    return { start_date: shift(today, -weekday - 7), end_date: shift(today, -weekday - 1) };
  }
  if (/\b(?:last month|previous month)\b/i.test(query)) return { start_date: month(today, -1), end_date: shift(month(today, 0), -1) };
  if (/\b(?:this week|week to date)\b/i.test(query)) return { start_date: shift(today, -weekday), end_date: today };
  if (/\b(?:this year|year to date)\b/i.test(query)) return { start_date: today.slice(0, 4) + '-01-01', end_date: today };
  if (/\b(?:this month|month to date)\b/i.test(query)) return { start_date: month(today, 0), end_date: today };
  if (/\byesterday\b/i.test(query)) return { start_date: shift(today, -1), end_date: shift(today, -1) };
  if (/\btoday\b/i.test(query)) return { start_date: today, end_date: today };
  const calendarMonth = query.match(/(?:^|\b(?:in|during|for)\s+)(January|February|March|April|May|June|July|August|September|October|November|December)(?:\s+(\d{4}))?(?:\b|$)/i);
  if (calendarMonth) {
    const names = ['january','february','march','april','may','june','july','august','september','october','november','december'];
    const number = names.indexOf(calendarMonth[1].toLowerCase()) + 1;
    const year = Number(calendarMonth[2] || today.slice(0,4)) - (!calendarMonth[2] && number > Number(today.slice(5,7)) ? 1 : 0);
    const start = `${year}-${String(number).padStart(2,'0')}-01`;
    return validDate(start) ? { start_date: start, end_date: shift(month(start,1),-1) } : { start_date: start, end_date: start };
  }
  return null;
}
function validRange(range: { start_date: string; end_date: string }) {
  return validDate(range.start_date) && validDate(range.end_date)
    && range.end_date >= range.start_date
    && (Date.parse(range.end_date) - Date.parse(range.start_date)) / 86_400_000 <= 3660;
}
function categoryTerms(text: string) {
  const tokens = text.toLowerCase().match(/[\p{L}\p{M}]+/gu) || [];
  const words = new Set(tokens);
  const phrase = ' ' + tokens.join(' ') + ' ';
  return [...new Set([
    ...categories.filter(category => phrase.includes(' ' + category.toLowerCase() + ' ')),
    ...Object.entries(aliases).filter(([word]) => words.has(word)).map(([, category]) => category),
  ])];
}
const listTerms = (value: unknown) => typeof value === 'string'
  ? value.split(/\s*(?:,|&|\band\b)\s*/i).map(term => term.trim()).filter(term => term.length > 0 && term.length <= 160).slice(0, 10)
  : [];
const metrics = ['total', 'average', 'ranking', 'comparison'];

export function analyticsIntent(query: string, today: string, previous: Partial<Scope> | undefined) {
  const prior = previous && validRange(previous as Scope) && Array.isArray(previous.categories) && Array.isArray(previous.exclusions) ? previous as Scope : null;
  const [main, exclusion] = query.split(/\b(?:exclud(?:e|ing)|exlud(?:e|ing)|leave out|without)\s+(.+)$/i);
  const include = query.match(/^(?:please\s+)?(?:include|including|add back)\s+(.+?)[?.!]*$/i);
  const compare = /\b(?:compare|versus|vs\.?|compared to|more than|less than)\b/i.test(main);
  const ranking = /\b(?:top|highest|biggest|most|breakdown|by category|where did (?:all )?(?:my |our |the )?money go)\b/i.test(main);
  const average = /\b(?:avg|average|per[- ]day)\b/i.test(main);
  const spending = /\b(?:spend(?:ing)?|spent|expenses?|outgoings|costs?)\b|खर्च/u.test(main.toLowerCase());
  const total = /\b(?:how much|total|summari[sz]e|summary|show|what(?:[’']s|s| is)|kitna)\b/i.test(main) && spending;
  const mentioned = categoryTerms(main);
  const period = dateRange(main, today);
  const followup = !!prior && (
    /^\s*(?:and\s+|what about\s+|how about\s+|only\s+|just\s+|for\s+|show\s+(?:me\s+)?)/i.test(main) && (period || mentioned.length || average || ranking)
    || /^(?:are you sure|recalculate|calculate again|check again|i (?:spent|spend) (?:at\s*least|maybe))\b/i.test(main)
    || !!include || !!exclusion && !main.trim()
    || /^(?:avg|average)[?.!]*$/i.test(main)
    || !!period && /^(?:last|past|this|today|yesterday|\d{4}-)/i.test(main)
  );
  const financialQuestion = spending || mentioned.length > 0 || /where did .*money go/i.test(main);
  const shortAnalysis = /^(?:(?:and|just|show(?: me)?|give(?: me)?|the|daily|what(?:[’']s| is))\s+)*(?:avg|average|breakdown)\b/i.test(main);
  const explicit = (compare || ranking || average) && (financialQuestion || shortAnalysis && (!!period || !!prior));
  // Keep activity lookup, payer and named-merchant totals on their existing RPC.
  const namedScope = /\b(?:did i|have i|paid by|at)\b/i.test(main) || /\bdid [A-Z][\p{L}]+\b/u.test(main) || /\bfrom\s+(?!\d{4}-)/i.test(main);
  const isLedgerTotal = total && !namedScope && (!/\b(?:on|for)\s+/i.test(main) || mentioned.length > 0)
    && !/\b(?:which|list|show me the|pending|unapproved|find|budget|fund balance)\b/i.test(main);
  if (!followup && !explicit && !isLedgerTotal) {
    if (include || exclusion && !main.trim() || /^(?:just\s+)?(?:give\s+(?:me\s+)?)?(?:the\s+)?(?:avg|average)[?.!]*$/i.test(main)) return { clarification: 'Which spending period should I use? Try “daily average this week.”' };
    return null;
  }
  const metric: Metric = compare ? 'comparison' : ranking ? 'ranking' : average ? 'average'
    : followup && prior && metrics.includes(prior.metric) ? prior.metric : 'total';
  const base = period || (followup && prior) || { start_date: month(today, 0), end_date: today };
  if (!validRange(base)) return { clarification: 'Use a valid date range with the earlier date first, for example “spending from 2026-12-01 to 2026-12-07.”' };
  const categoriesToUse = mentioned.length ? mentioned : followup && prior ? prior.categories.filter(category => categories.includes(category)) : [];
  const removed = new Set(listTerms(include?.[1]).map(value => value.toLowerCase()));
  const exclusions = [...new Set([
    ...(followup && prior ? prior.exclusions.filter(value => typeof value === 'string' && value.trim().length <= 160) : []),
    ...listTerms(exclusion?.replace(/[?.!]+$/, '')),
  ])].filter(value => !removed.has(value.toLowerCase())).slice(0, 10);
  const scope: Scope = { start_date: base.start_date, end_date: base.end_date, categories: categoriesToUse, exclusions, metric };
  if (metric === 'comparison') {
    scope.compare_average = average || Boolean(followup && prior?.compare_average);
    const split = main.split(/\s+(?:vs\.?|versus|compare(?:d)? (?:to|with)|against|more than|less than|and)\s+/i);
    const first = split.length > 1 && dateRange(split[0], today);
    const second = split.length > 1 && dateRange(split[1], today);
    if (first && second && validRange(first) && validRange(second)) {
      Object.assign(scope, first, { comparison: second });
    } else if (followup && !period && prior?.comparison && validRange(prior.comparison)) {
      scope.comparison = prior.comparison;
    } else {
      const span = Math.round((Date.parse(scope.end_date) - Date.parse(scope.start_date)) / 86_400_000) + 1;
      scope.comparison = { start_date: shift(scope.start_date, -span), end_date: shift(scope.start_date, -1) };
    }
  }
  return { scope };
}

type Rollup = {
  total_minor: number; daily_average_minor: number; days: number; expense_count: number;
  breakdown: { category: string; amount_minor: number; daily_average_minor: number }[];
};
type LedgerResult = { data: Rollup | null; error: unknown };

export async function answerAnalytics(scope: Scope, read: (start: string, end: string, categories: string[] | null, exclusions: string[]) => PromiseLike<LedgerResult>) {
  const args = [scope.categories.length ? scope.categories : null, scope.exclusions] as const;
  const [current, baseline] = await Promise.all([
    read(scope.start_date, scope.end_date, ...args),
    scope.comparison ? read(scope.comparison.start_date, scope.comparison.end_date, ...args) : null,
  ]);
  if (current.error || !current.data || baseline && (baseline.error || !baseline.data)) return null;
  const data = current.data;
  const money = (minor: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(minor / 100);
  const selected = scope.categories.length ? scope.categories.join(' and ') : 'Approved spending';
  const days = data.days + ' calendar day' + (data.days === 1 ? '' : 's');
  const dates = scope.start_date + ' to ' + scope.end_date;
  const filters = scope.exclusions.length ? ' Excluding ' + scope.exclusions.join(', ') + '.' : '';
  const breakdown = data.breakdown.map(part => part.category + ' ' + money(scope.metric === 'average' ? part.daily_average_minor : part.amount_minor) + (scope.metric === 'average' ? '/day' : '')).join(' · ');
  const usesDailyAverage = scope.metric === 'average' || scope.compare_average;
  const overview = usesDailyAverage ? money(data.daily_average_minor) + '/day' : money(data.total_minor);
  const previous = baseline?.data;
  const comparisonText = previous ? ' Compared with ' + (scope.compare_average ? money(previous.daily_average_minor) + '/day' : money(previous.total_minor)) + ' from ' + scope.comparison?.start_date + ' to ' + scope.comparison?.end_date + '.' : '';
  const reply = data.expense_count === 0 && !previous ? 'No approved expenses matched from ' + dates + '.' + filters
    : selected + ': ' + overview + ' across ' + days + ' and ' + data.expense_count + ' approved expense' + (data.expense_count === 1 ? '' : 's') + ' from ' + dates + '.'
      + (breakdown ? ' ' + breakdown + '.' : '') + comparisonText + filters;
  return { expenses: [], analysis: scope, insight: { ...data, scope, previous: previous ? { total_minor: previous.total_minor, daily_average_minor: previous.daily_average_minor, days: previous.days } : null }, reply };
}

export function transactionIntent(query: string, today: string) {
  const [main, exclude] = query.split(/\b(?:exclud(?:e|ing)|exlud(?:e|ing)|without)\s+(.+)$/i);
  const amountOrder = /\b(?:top|biggest|largest|highest|most expensive)\b/i.test(main);
  const latestSingle = /\blast (?:saved )?(?:expense|purchase|transaction)\b/i.test(main);
  const recent = latestSingle || /\b(?:list|show|latest|recent|last \d+)\b/i.test(main);
  if ((!amountOrder && !recent) || !/\b(?:transactions?|purchases?|expenses?)\b/i.test(main)
    || /\b(?:categories|by category|pending|unapproved|average)\b/i.test(main)) return null;
  // Plain "show total expenses" belongs to the aggregate path.
  if (!amountOrder && !latestSingle && !/\b(?:recent|latest|last \d+|individual|transactions?|purchases?|list)\b/i.test(main)) return null;
  if (!/^(?:please\s+)?(?:what|which|show|list|give|find|top|biggest|largest|highest|latest|recent|last)\b/i.test(main)) return null;
  const explicitLimit = main.match(/\b(?:top|last|latest|first|show|list)\s+(\d{1,2})\s+(?!days?\b|weeks?\b|months?\b)/i)?.[1];
  const single = /\b(?:biggest|largest|highest|most expensive)\s+(?:(?:individual|single)\s+)?(?:expense|purchase|transaction)\b/i.test(main);
  const range = dateRange(main, today) || { start_date: month(today, 0), end_date: today };
  if (!validRange(range)) return { clarification: 'Use a valid date range with the earlier date first.' };
  return { query: {
    ...range, expense_categories: categoryTerms(main), excluded_queries: listTerms(exclude?.replace(/[?.!]+$/, '')),
    order_by_amount: amountOrder, max_results: explicitLimit ? Math.max(1, Math.min(Number(explicitLimit), 10)) : single || latestSingle ? 1 : 5,
  } };
}
