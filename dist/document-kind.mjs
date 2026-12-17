const statementSummary = /\b(?:bank statement|credit card statement|statement period|account statement|payment due date|opening balance|closing balance|running balance)\b/i;
const statementColumns = /\b(?:debit|withdrawals?)\b.*\b(?:credit|deposits?)\b|\b(?:credit|deposits?)\b.*\b(?:debit|withdrawals?)\b/i;
const receiptSummary = /\b(?:tax invoice|invoice (?:no|number|date)|sales receipt|receipt (?:no|number)|grand total|total payable|amount paid|taxable amount|cash memo)\b/i;

export function documentKind(pages, statementRows = []) {
  if (statementRows.some(row => typeof row === 'object')) return 'statement';
  const text = pages.join('\n');
  if (statementSummary.test(text) || statementColumns.test(text)) return 'statement';
  const markedTransactions = statementRows.filter(row => typeof row === 'string' && /\b(?:CR|DR)\s*$/.test(row)).length;
  if (markedTransactions >= 2) return 'statement';
  return receiptSummary.test(text) ? 'receipt' : 'unknown';
}
