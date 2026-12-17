const datePattern = String.raw`(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}[ -][A-Za-z]{3,9}[ -]\d{2,4}|[A-Za-z]{3,9} \d{1,2},? \d{4})`;
const dateAtStart = new RegExp('^(' + datePattern + ')\\s+');
const monthNames = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const exclusions = /^(?:(?:credit card |card |online |auto ?debit |upi |mobile )?payment(?:s| received| thank you| reversal)?\b|thank you\b|(?:closing|opening|previous|outstanding) balance\b|(?:total|minimum) (?:amount )?due\b|refund\b|reversal\b|cashback\b)|\b(?:payment received|payment thank you|cashback credit|refund|reversal)\b/i;
const bareAmount = String.raw`[+\-−]?(?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d{1,2})?`;
const amountAtEnd = new RegExp(String.raw`\s+((?:INR\s*|₹\s*)?\(?${bareAmount}\)?(?:\s*(?:CR|DR))?)$`, 'i');

function isoDate(value, dateOrder) {
  const parts = value.trim().replace(',', '').split(/[-/.\s]+/);
  if (parts.length !== 3) return null;
  let [day, month, year] = parts;
  if (/^\d{4}$/.test(day)) [year, month, day] = parts;
  else if (/^[a-z]/i.test(day)) [month, day, year] = parts;
  else if (dateOrder === 'MDY' && /^\d+$/.test(month)) [month, day] = parts;
  if (/^[a-z]/i.test(month)) month = String(monthNames.indexOf(month.slice(0, 3).toLowerCase()) + 1);
  if (!/^\d{1,2}$/.test(day) || !/^\d{1,2}$/.test(month) || !/^(?:\d{2}|\d{4})$/.test(year)) return null;
  const full = `${year.length === 2 ? '20' + year : year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const date = new Date(full + 'T00:00:00Z');
  return Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== full ? null : full;
}

function amount(value) {
  const text = String(value || '').trim().replace(/^(?:₹|INR|Rs\.?)\s*/i, '').replace(/\s*(?:₹|INR)$/i, '');
  const cleaned = text.replace(/\s*[CD]R$/i, '').trim();
  const digits = cleaned.replace(/^\((.*)\)$/, '$1').replaceAll(',', '').replace(/^[+\-−]/, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(digits)) return null;
  const [whole, fraction = ''] = digits.split('.');
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(minor) && minor > 0
    ? { minor, credit: /CR$/i.test(text), debit: /DR$/i.test(text), negative: /^[\-−(]/.test(cleaned) }
    : null;
}

function categoryFor(merchant) {
  const choices = [
    ['Groceries', /grocery|groceries|supermarket|bigbasket|blinkit|zepto|dmart/i],
    ['Dining', /restaurant|cafe|coffee|zomato|swiggy|bakery|pizza/i],
    ['Travel', /uber|\bola\b|railway|airline|indigo|fuel|petrol|parking|hotel/i],
    ['Bills', /electricity|broadband|airtel|\bjio\b|water bill/i],
    ['Health', /pharmac|hospital|clinic|medical/i],
    ['Entertainment', /cinema|bookmyshow|netflix|spotify/i],
    ['Education', /school|tuition|university/i],
  ];
  return choices.find(([, pattern]) => pattern.test(merchant))?.[0] || 'Other';
}

function makeRow({ date, merchant, value, kind = '', currency = '', negativePurchases = false }, dateOrder) {
  const parsedDate = isoDate(date, dateOrder);
  const parsedAmount = amount(value);
  merchant = merchant.trim().replace(/\s+/g, ' ').slice(0, 160);
  if (!parsedDate || !parsedAmount || !merchant) return null;
  const income = /^(?:income|salary|payroll|pension)\b/i.test(kind)
    || /\b(?:salary|payroll|wages|dividend|interest (?:paid|earned|credited)|pension)\b/i.test(merchant);
  const credit = /^(?:cr|credit|refund|payment|cashback|reversal|transfer)\b/i.test(kind)
    || exclusions.test(merchant) || parsedAmount.credit;
  const debit = /^(?:dr|debit|purchase|charge|sale|expense)\b/i.test(kind) || parsedAmount.debit;
  const unsupported = currency && !/^(?:INR|₹)$/i.test(currency);
  const directionMatches = negativePurchases ? parsedAmount.negative : !parsedAmount.negative;
  const refund = /\b(?:refund|reversal|cashback)\b/i.test(merchant) || /^refund\b/i.test(kind);
  const transfer = exclusions.test(merchant) || /\b(?:self transfer|own account|autopay|card repayment)\b/i.test(merchant) || /^transfer\b/i.test(kind);
  const classification = unsupported ? 'Non-INR' : refund ? 'Refund or reversal' : transfer ? 'Payment or transfer'
    : income && (credit || !debit) ? 'Income'
    : credit || (!debit && !directionMatches) ? 'Other credit' : 'Expense';
  return { date: parsedDate, merchant, amountMinor: parsedAmount.minor, currency: unsupported ? currency : 'INR', category: categoryFor(merchant), classification };
}

function readDelimited(text, delimiter) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { cell += '"'; index++; }
      else if (quoted || !cell) quoted = !quoted;
      else cell += char;
    } else if (!quoted && (char === delimiter || char === '\n')) {
      row.push(cell.trim());
      cell = '';
      if (char === '\n') { rows.push(row); row = []; }
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error('This export has an unfinished quoted field.');
  if (cell || row.length) rows.push([...row, cell.trim()]);
  return rows;
}

export function parseStatementTable(text, delimiter, dateOrder, negativePurchases) {
  const records = readDelimited(text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'), delimiter);
  const aliases = {
    date: /^(?:date|transactiondate|txndate|postingdate|posteddate|transdate|valuedate)$/,
    merchant: /^(?:description|merchant|merchantname|transactiondescription|transactiondetails|narration|particulars|details|payee)$/,
    amount: /^(?:amount|amountinr|transactionamount|billingamount|inramount|amountinrs)$/,
    debit: /^(?:debit|debitamount|withdrawal|withdrawals)$/,
    credit: /^(?:credit|creditamount|deposit|deposits)$/,
    kind: /^(?:type|transactiontype|debitcredit|creditdebit|drcr|crdr)$/,
    currency: /^(?:currency|currencycode|transactioncurrency|billingcurrency)$/,
  };
  let columns;
  const start = records.findIndex(record => {
    const names = record.map(name => name.toLowerCase().replace(/[^a-z]/g, ''));
    columns = Object.fromEntries(Object.entries(aliases).map(([key, pattern]) => [key, names.findIndex(name => pattern.test(name))]));
    return columns.date >= 0 && columns.merchant >= 0 && [columns.amount, columns.debit, columns.credit].some(index => index >= 0);
  });
  if (start < 0) throw new Error('Use an export with Date, Description and Amount columns, or separate Debit and Credit columns.');
  const rows = [];
  let unread = 0;
  for (const record of records.slice(start + 1)) {
    if (!record.some(Boolean)) continue;
    const get = name => record[columns[name]] || '';
    const credit = amount(get('credit'));
    const debit = amount(get('debit'));
    if (credit && debit) { unread++; continue; }
    const row = makeRow({
      date: get('date'), merchant: get('merchant'), currency: get('currency'),
      value: credit ? get('credit') : debit ? get('debit') : get('amount'),
      kind: credit ? 'credit' : debit ? 'debit' : get('kind'), negativePurchases,
    }, dateOrder);
    if (row) rows.push(row);
    else unread++;
  }
  return { rows, unread };
}

export function parseStatementPdf(lines, dateOrder, negativePurchases) {
  const rows = [];
  let unread = 0;
  for (const line of lines) {
    const match = (typeof line === 'string' ? line : line.text).match(dateAtStart);
    if (!match) continue;
    if (typeof line !== 'string') {
      const debit = amount(line.debit);
      const credit = amount(line.credit);
      const merchant = line.text.slice(match[0].length).replace(dateAtStart, '');
      const row = Boolean(debit) !== Boolean(credit) && line.balance && makeRow({
        date: match[1], merchant, value: debit ? line.debit : line.credit,
        kind: debit ? 'debit' : 'credit',
      }, dateOrder);
      if (row) rows.push(row);
      else unread++;
      continue;
    }
    const description = line.slice(match[0].length).replace(dateAtStart, '');
    const matchAmount = description.match(amountAtEnd);
    const merchant = matchAmount ? description.slice(0, matchAmount.index) : '';
    if (!matchAmount || amountAtEnd.test(merchant) || /\b(?:USD|EUR|GBP|AED|SGD|CAD|AUD|JPY|HKD)\b/.test(merchant)) {
      unread++;
      continue;
    }
    const row = makeRow({ date: match[1], merchant, value: matchAmount[1], negativePurchases }, dateOrder);
    if (row) rows.push(row);
    else unread++;
  }
  return { rows, unread };
}

export function parseScannedStatement(transactions) {
  const rows = [];
  let unread = 0;
  for (const item of transactions) {
    const row = makeRow({
      date: item.date, merchant: item.description, value: String(item.amountMinor / 100),
      kind: item.direction, currency: item.currency,
    }, 'DMY');
    if (row) rows.push(row);
    else unread++;
  }
  return { rows, unread };
}
