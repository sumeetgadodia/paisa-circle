import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { analyticsIntent, answerAnalytics, transactionIntent } from '../supabase/functions/expense-intake/analytics.ts';

import { answerUtility, appHelp, isGeneralQuestion, isLedgerQuestion } from '../supabase/functions/expense-intake/questions.ts';

const today = '2026-12-17';
const rows = [
  { date: '2026-12-05', category: 'Travel', amount: 90000, name: 'train pass', status: 'approved' },
  { date: '2026-12-07', category: 'Dining', amount: 8000, name: 'breakfast', status: 'approved' },
  { date: '2026-12-08', category: 'Dining', amount: 120000, name: 'office party', status: 'approved' },
  { date: '2026-12-09', category: 'Shopping', amount: 200000, name: 'electronics purchase', status: 'approved' },
  { date: '2026-12-12', category: 'Travel', amount: 15000, name: 'rickshaw', status: 'approved' },
  { date: '2026-12-14', category: 'Groceries', amount: 60000, name: 'weekly groceries', status: 'approved' },
  { date: '2026-12-15', category: 'Dining', amount: 20000, name: 'cafe', status: 'approved' },
  { date: '2026-12-16', category: 'Travel', amount: 11250, name: 'parking', status: 'approved' },
  { date: '2026-12-17', category: 'Dining', amount: 110000, name: 'dinner', status: 'pending' },
];

const rpcCalls = [];
const rpc = async (method, params) => {
  rpcCalls.push({ method, params });
  if (method === 'claim_intake_slot') return { data: true };
  if (method === 'space_people') return { data: [{ user_id: 'member', display_name: 'Alex Rao' }] };
  if (method === 'space_snapshot') return { data: { fund_balance_minor: 25000, budget:{frequency:'monthly',amount_minor:100000}, spent_minor:112345, pending_count:2 } };
  if (method === 'chat_transaction_review') {
    assert.equal(params.target_entity,'space');
    assert.deepEqual([params.start_date,params.end_date],['2026-12-01','2026-12-17']);
    return {data:[{id:'sample',merchant:'Office party',category:'Dining',expense_date:'2026-12-08',amount_minor:120000,matched_minor:120000}]};
  }
  if (method === 'expense_context_total') return { data: { amount_minor: 11250, count: 1 } };
  assert.equal(method, 'spending_analysis');
  const { start_date, end_date, expense_categories, excluded_queries } = params;
  const days = (Date.parse(end_date) - Date.parse(start_date)) / 86400000 + 1;
  const eligible = rows.filter(row => row.status === 'approved' && row.date >= start_date && row.date <= end_date
    && (!expense_categories || expense_categories.includes(row.category))
    && !excluded_queries.some(term => row.name.includes(term.toLowerCase())));
  const amounts = new Map();
  for (const row of eligible) amounts.set(row.category, (amounts.get(row.category) || 0) + row.amount);
  const breakdown = [...amounts].map(([category, amount_minor]) =>
    ({ category, amount_minor, daily_average_minor: Math.round(amount_minor / days) }))
    .sort((a, b) => b.amount_minor - a.amount_minor);
  const total_minor = eligible.reduce((sum, row) => sum + row.amount, 0);
  return { data: { total_minor, daily_average_minor: Math.round(total_minor / days), days, expense_count: eligible.length, breakdown } };
};

const handlerSource = (await readFile(new URL('../supabase/functions/expense-intake/index.ts', import.meta.url), 'utf8')).replace(/^import .*$/gm, '');
let handler;
let providerCalls = 0;
let generalCalls = 0;
let generalEnabled = true;
const query = {
  select() { return this; }, eq() { return this; }, order() { return this; },
  async limit() { return { data: [] }; },
  async single() { return { data: { kind: 'personal' } }; },
  async maybeSingle() { return { data: null }; },
};
vm.runInNewContext(stripTypeScriptTypes(handlerSource), {
  Deno: { serve(fn) { handler = fn; }, env: { get: name => name === 'GEMINI_API_KEY' ? 'synthetic' : name === 'PAISA_GENERAL_ANSWERS' && !generalEnabled ? 'off' : '' } },
  Response, Intl,
  console: { info() {}, error() {}, warn() {} },
  allowedAppOrigin: () => 'http://localhost:3002',
  readTextBounded: request => request.text(),
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) }, from: () => query, rpc }),
  analyticsIntent, answerAnalytics, transactionIntent, answerUtility, appHelp, isGeneralQuestion, isLedgerQuestion,
  answerGeneralQuestion: async question => {
    generalCalls++;
    if (question === 'Tell me a slow joke') return {answer:null};
    return {answer:/capital of France/i.test(question)?'Paris.':'Here is a general response.'};
  },
  categories: ['Dining', 'Travel', 'Groceries', 'Shopping', 'Bills'],
  withBreakdown: value => value,
  intakeUserContext: value => value, intakeParts: (context, image) => ({ context, image }), intakeModelRequest: (_prompt, parts) => parts,
  selectIntakePrompt: () => ({ version: 'v1', instruction: 'synthetic' }),
  generateContent: async ({ context, image }) => {
    providerCalls++;
    const expense = image.imageBase64
      ? { merchant: 'Receipt lunch', amount: 120, category: 'Dining', expenseDate: today }
      : { merchant: 'Coffee', amount: 120, category: 'Dining', expenseDate: today };
    assert.ok(image.imageBase64 || /coffee|green grocer/i.test(context.message));
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ expenses: [expense] }) }] } }] });
  },
  normalizeIntake: value => value, findExpenseDuplicate: () => null,
});
async function send(message, fields = {}) {
  const response = await handler(new Request('http://localhost:3002', {
    method: 'POST', body: JSON.stringify({ entityId: 'space', today, message, ...fields }),
  }));
  assert.equal(response.status, 200, message);
  return response.json();
}

const week = { start: '2026-12-14', end: '2026-12-17', total: 91250, metric: 'total' };
const month = { start: '2026-12-01', end: '2026-12-17', total: 524250, metric: 'total' };
const cases = [
  ['Spending summary this month', month],
  ['Spending summary in November 2026', {start:'2026-11-01',end:'2026-11-30',total:0,metric:'total'}],
  ['How much was spent this week?', week],
  ['Show total expenses today', { start: today, end: today, total: 0, metric: 'total' }],
  ['What was total spending yesterday?', { start: '2026-12-16', end: '2026-12-16', total: 11250, metric: 'total' }],
  ['Spending summary last week', { start: '2026-12-07', end: '2026-12-13', total: 343000, metric: 'total' }],
  ['Spending summary last 7 days', { start: '2026-12-11', end: '2026-12-17', total: 106250, metric: 'total' }],
  ['Total spending from 2026-12-15 to 2026-12-16', { start: '2026-12-15', end: '2026-12-16', total: 31250, metric: 'total' }],
  ['Daily average spending this week', { ...week, metric: 'average', average: 22813 }],
  ['Where did most of my money go?', { ...month, metric: 'ranking', top: 'Shopping' }],
  ['Spending breakdown this week', { ...week, metric: 'ranking', top: 'Groceries' }],
  ['Compare my spending this week vs last week', { ...week, metric: 'comparison', previous: 343000 }],
  ['Compare average spending this week vs last week', { ...week, metric: 'comparison', previous: 343000, compareAverage: true }],
  ['Groceries aur khana ka expense total this week', { ...week, total: 80000 }],
  ['What was average spending on travel and eating this week?', { ...week, total: 31250, average: 7813, metric: 'average' }],
  ['Spending summary this month excluding office party, electronics purchase', { ...month, total: 204250 }],
];
for (const [message, expected] of cases) {
  const result = await send(message);
  assert.deepEqual(result.expenses, [], message);
  assert.equal(result.analysis.start_date, expected.start, message);
  assert.equal(result.analysis.end_date, expected.end, message);
  assert.equal(result.analysis.metric, expected.metric, message);
  assert.equal(result.insight.total_minor, expected.total, message);
  if (expected.average) assert.equal(result.insight.daily_average_minor, expected.average, message);
  if (expected.previous) assert.equal(result.insight.previous?.total_minor, expected.previous, message);
  if (expected.compareAverage) assert.equal(result.analysis.compare_average, true, message);
  if (expected.top) assert.equal(result.insight.breakdown[0].category, expected.top, message);
}

const original = await send('Daily average spending this week');
const followups = [
  ['Exlude weekly groceries', original.analysis, 31250, 'average'],
  ['Only Dining', original.analysis, 20000, 'average'],
  ['Show the breakdown', original.analysis, 91250, 'ranking'],
  ['What about last week?', original.analysis, 343000, 'average'],
  ['Are you sure?', original.analysis, 91250, 'average'],
  ['I spent atleast 30 for breakfast', original.analysis, 91250, 'average'],
];
for (const [message, analysis, total, metric] of followups) {
  const result = await send(message, { analysis });
  assert.equal(result.insight?.total_minor, total, message);
  assert.equal(result.analysis?.metric, metric, message);
  assert.deepEqual(result.expenses, []);
}
const excluded = await send('Exclude office party', { analysis: (await send('Spending summary this month')).analysis });
assert.equal((await send('Include office party', { analysis: excluded.analysis })).insight.total_minor, month.total);

const guarded = [
  ['What is the capital of France?', /Paris/i],
  ['Write me a story about a chef', /general response/i],
  ['Can you predict inflation?', /general response/i],
  ['How much would I spend if I bought 100 coffees?', /scenario with amounts/i],
  ['What if I spend ₹200 per day?', /scenario with amounts/i],
  ['Compare the weather today vs last week?', /general response/i],
  ['What was the biggest individual transaction?', /Office party/i],
  ['How do I add a receipt?', /paste a receipt/i],
  ['How can I correct an amount?', /saved entry/i],
  ['What can you do?', /record expenses/i],
  ['Remove duplicate ask me one by one', /saved expense in Activity/],
  ['Total spending from 2026-02-30 to 2026-03-02', /valid date range/i],
  ['Exclude breakfast', /which spending period/i],
  ['What is our shared fund balance?', /₹250/],
  ['How much did I spend on parking yesterday?', /₹112.50/],
];
for (const [message, pattern] of guarded) {
  const result = await send(message);
  assert.deepEqual(result.expenses, [], message);
  assert.match(result.reply, pattern, message);
}
assert.equal((await send('What is a budget?')).kind,'answer');
assert.equal((await send('Explain compound interest')).kind,'answer');
assert.match((await send('How do I change my budget?')).reply,/Edit budget/);
assert.match((await send('How can I invite someone?')).reply,/Open People/);
assert.equal((await send('Split ₹1,200 between 4 people')).reply,'₹300 per person before any rounding adjustments.');
assert.equal((await send('What is 15% of ₹800?')).reply,'₹120');
assert.equal((await send('Calculate ₹200 × 30')).reply,'₹6,000');
assert.match((await send('Who paid for parking?')).reply,/clearer ledger question/);
assert.equal((await send('Am I over budget?')).budget.remaining,-12345);
assert.match((await send('What was my budget last month?')).reply,/current budget/);
assert.match((await send('How many pending expenses?')).reply,/2 expenses are awaiting approval/);
assert.equal((await send('Top 3 expenses this month')).transactions.scope.max_results,3);
assert.equal((await send('Show recent transactions')).transactions.scope.order_by_amount,false);
assert.equal((await send('What was my last expense?')).transactions.scope.max_results,1);
assert.equal(generalCalls,6);
const unavailable=await handler(new Request('http://localhost:3002',{
 method:'POST',body:JSON.stringify({entityId:'space',today,message:'Tell me a slow joke'}),
}));
assert.equal(unavailable.status,502);
assert.match((await unavailable.json()).error,/try again/i);
generalEnabled=false;
assert.match((await send('What is the capital of France?')).reply,/General answers are unavailable/);
assert.equal(generalCalls,7);
generalEnabled=true;
assert.equal(providerCalls, 0);
assert.equal((await send('Groceries')).expenses[0].amount, null);
assert.equal((await send('250', { drafts: [{ merchant: 'Groceries', category: 'Groceries' }] })).expenses[0].amount, 250);
assert.equal((await send('Can you record coffee 120?')).expenses[0].amount, 120);
assert.equal((await send('What does this say?', { imageBase64: 'aGVsbG8=', mimeType: 'image/jpeg' })).expenses[0].merchant, 'Receipt lunch');
const pastedBill='GREEN GROCER\nWhat is the total spending on this receipt?\nAmount paid Rs. 120';
assert.equal((await send(pastedBill,{receiptText:true})).expenses.length,1);
assert.equal(providerCalls, 3);
const contributor=await send('How much did Alex contribute on parking yesterday?');
assert.match(contributor.reply,/Alex Rao spent/);
assert.equal(rpcCalls.filter(x => x.method === 'expense_context_total').at(-1).params.payer_user,'member');
assert.equal(rpcCalls.filter(x => x.method === 'expense_context_total').length, 2);
console.log('PASS 60 scenarios: ledger analytics, contextual follow-ups, general answers, calculation, budgets, individual transactions, existing actions, and text, pasted receipt, and photo routing. Provider and ledger are fixtures.');
