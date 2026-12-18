import { parseScannedStatement, parseStatementPdf, parseStatementTable } from './statement-data.mjs';

const MAX_FILE_MB = 20;
const MAX_ROWS = 500;

export async function importStatement(file, { signal, categories, people, user, money, findExisting, saveBatch, prepared, suggestCategories }) {
  const scanned = prepared?.scannedTransactions;
  const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const delimiter = /\.(?:tsv|tab)$/i.test(file.name) ? '\t' : ',';
  if (!pdf && !/\.(?:csv|tsv|tab)$/i.test(file.name)) throw new Error('Choose a PDF, CSV or TSV statement.');
  if (!file.size || file.size > MAX_FILE_MB * 1024 * 1024) throw new Error('Choose a statement up to 20 MB.');
  const bytes = prepared ? null : await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes || await file.arrayBuffer());
  const fileId = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const source = prepared?.source ?? (pdf
    ? await (await import('./receipt-pdf.mjs')).pdfStatementRows(file, signal)
    : new TextDecoder().decode(bytes));
  if (source === null || signal.aborted) return null;

  const dialog = document.createElement('dialog');
  dialog.className = 'voice-permission-dialog statement-dialog';
  dialog.setAttribute('aria-labelledby', 'statement-title');
  dialog.innerHTML = `<form>
    <h2 id="statement-title">Review statement</h2>
    <p>${scanned ? 'Gemini read the scan. Verify dates, amounts and which rows are expenses.' : 'The statement stays on this device. Gemini suggests categories from redacted expense descriptions.'} Only selected INR expenses are saved to your Space. Income, credits, refunds and transfers stay in the preview.</p>
    <div class="statement-controls">
      <label>Date format <select name="dates"><option value="DMY">Day / month / year</option><option value="MDY">Month / day / year</option></select></label>
      <label>Amount sign <select name="sign"><option value="positive">Positive amounts are expenses</option><option value="negative">Negative amounts are expenses</option></select></label>
      <label>Paid by <select name="payer"></select></label>
    </div>
    <p class="statement-summary" role="status"></p>
    <div class="statement-rows"></div>
    <p class="statement-result" role="status"></p>
    <footer class="receipt-pdf-actions">
      <button type="button" class="setup-back">Close</button>
      <button type="submit" class="button" disabled>Save selected expenses</button>
    </footer>
  </form>`;

  const form = dialog.querySelector('form');
  const list = dialog.querySelector('.statement-rows');
  const summary = dialog.querySelector('.statement-summary');
  const result = dialog.querySelector('.statement-result');
  const submit = form.querySelector('[type=submit]');
  const close = form.querySelector('[type=button]');
  const payer = form.elements.payer;
  if(scanned && !prepared.scanPages){form.elements.dates.closest('label').hidden=true;form.elements.sign.closest('label').hidden=true;}
  for (const person of people) payer.add(new Option(person.user_id === user.id ? 'Me' : person.display_name || 'Space member', person.user_id));
  payer.value = user.id;
  const lineKey = row => JSON.stringify([row.date, row.amountMinor, row.merchant.trim().toLowerCase().replace(/\s+/g, ' ')]);
  let choices = [];
  let version = 0;
  let saving = false;
  let remaining;
  let countSaved = 0;
  const suggestionCache = new Map();

  function buildRow(row, duplicate) {
    const container = document.createElement('div');
    container.className = 'statement-row';
    const description = document.createElement('label');
    const name = document.createElement('strong');
    const meta = document.createElement('small');
    const total = document.createElement('span');
    name.textContent = row.merchant;
    meta.textContent = [row.date, duplicate ? 'Possible duplicate' : row.classification].join(' · ');
    total.textContent = row.currency === 'INR'
      ? money(row.amountMinor) : (row.amountMinor / 100).toFixed(2) + ' ' + row.currency;
    const detail = document.createElement('span');
    detail.append(name, meta);
    description.append(detail, total);
    container.append(description);
    if (row.classification === 'Expense') {
      const include = document.createElement('input');
      include.type = 'checkbox';
      include.checked = !duplicate;
      description.prepend(include);
      const category = document.createElement('select');
      category.setAttribute('aria-label', 'Category for ' + row.merchant);
      for (const value of categories) category.add(new Option(value, value));
      category.value = categories.includes(row.category) ? row.category : 'Other';
      category.onchange = () => { category.dataset.changed = 'true'; };
      container.append(category);
      choices.push({ row, include, category });
    }
    return container;
  }

  function updateSelection() {
    const count = choices.filter(item => item.include.checked).length;
    submit.disabled = saving || !count || !payer.value;
    submit.textContent = count ? `Save ${count} expense${count === 1 ? '' : 's'}` : 'Save selected expenses';
  }

  async function refresh() {
    const current = ++version;
    submit.disabled = true;
    list.replaceChildren();
    choices = [];
    result.textContent = '';
    summary.textContent = 'Checking the statement…';
    const order = form.elements.dates.value;
    const negative = form.elements.sign.value === 'negative';
    try {
      const local = pdf
        ? parseStatementPdf(source, order, negative)
        : parseStatementTable(source, delimiter, order, negative);
      const visual = scanned ? parseScannedStatement(scanned) : {rows:[],unread:0};
      const rows = [...local.rows,...visual.rows];
      const unread = local.unread + visual.unread;
      if (rows.length > MAX_ROWS) throw new Error(`This statement has more than ${MAX_ROWS} rows. Split it into smaller files to review them.`);
      if (!rows.length) throw new Error('No transactions found in this layout. Try a CSV or TSV export with dates and amounts.');
      const dates = rows.map(row => row.date).sort();
      const existing = await findExisting(dates[0], dates.at(-1));
      if (current !== version || signal.aborted || !dialog.open) return;
      const seen = new Set(existing.map(lineKey));
      const grouped = new Map();
      rows.forEach((row, index) => {
        row.position = index;
        if (!grouped.has(row.classification)) grouped.set(row.classification, []);
        grouped.get(row.classification).push(row);
      });
      const counts = [...grouped].map(([label, matches]) => label + ' ' + matches.length);
      summary.textContent = counts.join(' · ') + (unread ? ` · ${unread} dated or tabular rows couldn’t be read` : '');
      const fragment = document.createDocumentFragment();
      for (const [label, matches] of [...grouped].sort(([left], [right]) => (right === 'Expense') - (left === 'Expense'))) {
        const heading = document.createElement('h3');
        heading.textContent = label;
        fragment.append(heading);
        for (const row of matches) fragment.append(buildRow(row, label === 'Expense' && seen.has(lineKey(row))));
      }
      list.append(fragment);
      updateSelection();
      if (!suggestCategories || !choices.length || scanned) return;
      const selected = choices.slice();
      const descriptions = selected.map(item => item.row.merchant
        .replace(/\b[\w.+-]+@[\w.-]+\b/g, '[redacted]')
        .replace(/\b(?:[A-Z]{4}0[A-Z0-9]{6}|[A-Z0-9]*\d{6,}[A-Z0-9]*)\b/gi, '[redacted]')
        .replace(/(?:[+]?\d[ -]?){8,}/g, '[redacted]')
        .slice(0, 180));
      const cacheKey = JSON.stringify(descriptions);
      if (!suggestionCache.has(cacheKey)) suggestionCache.set(cacheKey, suggestCategories(descriptions).catch(() => []));
      const suggestions = await suggestionCache.get(cacheKey);
      if (current !== version || signal.aborted || !dialog.open || saving) return;
      for (const {i,category} of suggestions) {
        const choice = selected[i];
        if (!choice || choice.category.dataset.changed || !categories.includes(category)) continue;
        choice.category.value = category;
      }
    } catch (error) {
      if (current === version && dialog.open) summary.textContent = error.message;
    }
  }

  async function batchKey(items) {
    const material = new TextEncoder().encode(JSON.stringify([user.id, fileId, items.map(item => [item.row.position, lineKey(item.row)])]));
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', material)).subarray(0, 16);
    bytes[6] = (bytes[6] & 15) | 128;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
  }

  document.body.append(dialog);
  dialog.showModal();
  return new Promise(resolve => {
    function finish() {
      signal.removeEventListener('abort', finish);
      dialog.close();
      dialog.remove();
      resolve(countSaved || null);
    }
    close.onclick = () => { if (!saving) finish(); };
    signal.addEventListener('abort', finish, { once: true });
    dialog.addEventListener('cancel', event => { event.preventDefault(); close.click(); });
    form.elements.dates.onchange = form.elements.sign.onchange = refresh;
    list.onchange = payer.onchange = updateSelection;
    form.onsubmit = async event => {
      event.preventDefault();
      if (saving || submit.disabled) return;
      saving = true;
      close.disabled = true;
      submit.disabled = true;
      try {
        if (!remaining) {
          const selected = choices.filter(item => item.include.checked);
          const paidBy = payer.value;
          const batches = [];
          for (let index = 0; index < selected.length; index += 30) {
            const chunk = selected.slice(index, index + 30);
            const items = chunk.map(({ row, category }) => ({
              merchant: row.merchant, amount_minor: row.amountMinor, currency: 'INR',
              category: category.value, expense_date: row.date, payer_user_id: paidBy, payment_source: 'member',
            }));
            batches.push({ key: await batchKey(chunk), items });
          }
          remaining = batches;
          for (const control of form.querySelectorAll('select,input')) control.disabled = true;
        }
        while (remaining.length && !signal.aborted) {
          result.textContent = `Saving expenses… ${countSaved} confirmed so far.`;
          const batch = remaining[0];
          const count = await saveBatch(batch.key, batch.items);
          countSaved += count;
          remaining.shift();
        }
        if (!signal.aborted) finish();
      } catch {
        if (!dialog.open) return;
        result.textContent = `${countSaved} expenses confirmed. Retry will resume the same selection.`;
        submit.textContent = 'Retry save';
        submit.disabled = false;
        close.disabled = false;
      } finally {
        saving = false;
      }
    };
    void refresh();
  });
}
