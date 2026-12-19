(() => {
  const titles = {
    total: 'Spending summary',
    average: 'Daily spending',
    ranking: 'Spending by category',
    comparison: 'Spending comparison',
  };
  const labels = {
    total: 'Total spent', average: 'Average per day', ranking: 'Top category', comparison: 'Selected period',
  };
  const formatDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  function range(start, end) {
    const first = formatDate.format(new Date(start + 'T12:00:00Z'));
    return start === end ? first : first + ' – ' + formatDate.format(new Date(end + 'T12:00:00Z'));
  }
  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function render({ insight, money, filterCategory, showBreakdown, showDaily }) {
    const { scope, previous, breakdown } = insight;
    const average = scope.metric === 'average' || scope.compare_average;
    const ranking = scope.metric === 'ranking';
    const top = breakdown[0];
    const amount = average ? insight.daily_average_minor : ranking && top ? top.amount_minor : insight.total_minor;
    const card = node('section', 'tara-insight');
    const header = node('header', 'tara-insight-header');
    header.append(node('h3', '', titles[scope.metric] || titles.total), node('p', '', range(scope.start_date, scope.end_date)));
    card.append(header);
    const summary = node('div', 'tara-insight-summary');
    summary.append(node('span', '', average ? labels.average : labels[scope.metric] || labels.total));
    summary.append(node('strong', '', money(amount)));
    if (ranking && top) summary.append(node('span', '', top.category));
    card.append(summary);
    const count = insight.expense_count;
    const source = count + ' approved space ' + (count === 1 ? 'expense' : 'expenses') + ' over ' + insight.days + ' ' + (insight.days === 1 ? 'day' : 'days');
    const subline = (average || ranking ? money(insight.total_minor) + ' total · ' : '') + source;
    card.append(node('p', 'tara-insight-meta', subline));

    if (previous && scope.comparison) {
      const comparison = node('div', 'tara-insight-comparison');
      const previousValue = average ? previous.daily_average_minor : previous.total_minor;
      const units = average ? '/day' : '';
      const delta = amount - previousValue;
      const direction = delta > 0 ? 'more' : 'less';
      comparison.append(node('strong', '', delta ? money(Math.abs(delta)) + units + ' ' + direction : average ? 'Same daily average' : 'Same total'));
      comparison.append(node('span', '', 'Compared with ' + money(previousValue) + units + ' · ' + range(scope.comparison.start_date, scope.comparison.end_date)));
      if (!average && insight.days !== previous.days) comparison.append(node('small', '', 'The periods cover different numbers of days.'));
      card.append(comparison);
    }

    if (breakdown.length) {
      const rows = node('ul', 'tara-insight-bars');
      for (const part of breakdown) {
        const row = node('li');
        const label = node('div', 'tara-insight-bar-label');
        if (filterCategory && scope.categories.length !== 1 && scope.metric !== 'comparison') {
          const button = node('button', '', part.category);
          button.type = 'button';
          button.setAttribute('aria-label', 'Show only ' + part.category);
          button.onclick = () => filterCategory(part.category);
          label.append(button);
        } else label.append(node('span', '', part.category));
        label.append(node('strong', '', money(average ? part.daily_average_minor : part.amount_minor)));
        const meter = node('div', 'tara-insight-meter');
        meter.setAttribute('aria-hidden', 'true');
        const fill = node('div');
        fill.style.width = Math.max(0, Math.min(100, 100 * part.amount_minor / (insight.total_minor || 1))) + '%';
        meter.append(fill);
        row.append(label, meter);
        rows.append(row);
      }
      card.append(rows);
    } else if (!count) card.append(node('p', 'tara-insight-empty', 'No approved expenses matched these filters.'));

    if (scope.categories.length || scope.exclusions.length) {
      const filters = node('div', 'tara-insight-filters');
      if (scope.categories.length) filters.append(node('span', '', scope.categories.join(' · ')));
      if (scope.exclusions.length) filters.append(node('span', '', 'Excluded: ' + scope.exclusions.join(', ')));
      card.append(filters);
    }
    if (showBreakdown || showDaily) {
      const actions = node('div', 'tara-insight-actions');
      for (const [label, callback] of [['Daily average', showDaily], ['Category breakdown', showBreakdown]]) {
        if (!callback) continue;
        const button = node('button', '', label);
        button.type = 'button';
        button.onclick = callback;
        actions.append(button);
      }
      card.append(actions);
    }
    return card;
  }
  function renderSaved({ receipt, money, dateLabel }) {
    const card = node('section', 'tara-saved');
    const heading = node('div', 'tara-saved-header');
    heading.append(node('h3', '', receipt.items.length === 1 ? receipt.items[0].merchant : receipt.items.length + ' expenses added'), node('strong', 'tara-saved-total', money(receipt.total)));
    card.append(heading, node('p', 'tara-saved-payer', 'Added to Activity · ' + (receipt.approved ? 'approved' : 'waiting for admin review') + ' · ' + receipt.payer));
    if (receipt.contributions?.length) {
      const payments = node('ul', 'tara-saved-contributions');
      for (const part of receipt.contributions) {
        const row = node('li');
        row.append(node('span', '', part.name), node('strong', '', money(part.amount)));
        payments.append(row);
      }
      card.append(payments);
    }
    const rows = node('ul', 'tara-saved-items');
    for (const item of receipt.items.length === 1 ? [] : receipt.items.slice(0, 6)) {
      const row = node('li');
      const label = node('div');
      label.append(node('strong', '', item.merchant), node('small', '', item.category + ' · ' + dateLabel(item.date)));
      row.append(label, node('b', '', money(item.amount)));
      rows.append(row);
    }
    card.append(rows);
    if (receipt.items.length > 6) card.append(node('p', 'tara-saved-payer', (receipt.items.length - 6) + ' more in Activity'));
    return card;
  }

  function renderPastedReceipt(text) {
    const details = node('details', 'tara-pasted-receipt');
    details.append(node('summary', '', 'Pasted receipt'), node('div', '', text));
    return details;
  }

  function renderDraft({ drafts, money, dateLabel, receiptParts, receipt, duplicate, editing, openDetails, viewSaved }) {
    const card = node('section', 'tara-review');
    const heading = editing ? 'Review correction' : duplicate ? 'Possible duplicate' : receipt ? 'Review receipt' : 'Review expense';
    card.append(node('h3', '', heading));

    const total = drafts.reduce((sum, draft) => sum + Math.round(Number(draft.amount) * 100), 0);
    if (drafts.length > 1) card.append(node('p', 'tara-review-count', drafts.length + ' expenses · ' + money(total) + ' total'));
    if (duplicate) card.append(node('p', 'tara-review-warning', 'Marked entries match a saved expense.'));

    drafts.forEach((draft, index) => {
      const amount = Math.round(Number(draft.amount) * 100);
      const parts = receiptParts(amount, draft.category, { line_items: draft.lineItems });
      const block = node('div', 'tara-review-bill');
      const label = node('div', 'tara-review-label');
      label.append(node('strong', '', draft.merchant));
      if (draft.merchantName && draft.merchantName.toLowerCase() !== draft.merchant.toLowerCase() && !draft.merchant.toLowerCase().includes(draft.merchantName.toLowerCase())) {
        label.append(node('span', '', draft.merchantName));
      }
      const billHeading = node('div', 'tara-review-bill-heading');
      billHeading.append(label, node('b', '', money(amount)));
      const category = parts.length > 1 ? 'Mixed receipt' : draft.category;
      block.append(billHeading, node('p', 'tara-review-meta', [dateLabel(draft.date), category].filter(Boolean).join(' · ')));
      if (draft.duplicateOf && duplicate) {
        const match = node('button', 'tara-review-match', 'View matching expense');
        match.type = 'button';
        match.onclick = () => viewSaved(draft.duplicateOf);
        block.append(match);
      }
      const items = draft.lineItems || [];
      const bill = draft.receipt || {};
      const adjustments = [['subtotal', 'Subtotal'], ['discount', 'Discount'], ['tax', 'Tax'], ['roundOff', 'Rounding']]
        .filter(([key]) => typeof bill[key] === 'number' && bill[key] !== 0 && Number.isFinite(bill[key]));
      const hasMore = items.length || draft.note || bill.number || bill.paymentMethod || adjustments.length || parts.length > 1
        || draft.subcategory && draft.subcategory.toLowerCase() !== (draft.category || '').toLowerCase();
      if (hasMore) {
        const details = node('details', 'tara-review-details');
        details.open = openDetails.has(index);
        details.ontoggle = () => { if (details.open) openDetails.add(index); else openDetails.delete(index); };
        const summary = items.length ? 'Receipt details · ' + items.length + (items.length === 1 ? ' item' : ' items') : receipt ? 'Receipt details' : 'Expense details';
        details.append(node('summary', '', summary));
        if (items.length) {
          const itemList = node('ul', 'tara-review-items');
          for (const item of items) {
            const row = node('li');
            const description = item.quantity > 0 && item.quantity !== 1 ? item.name + ' × ' + item.quantity : item.name;
            row.append(node('span', '', description));
            if (typeof item.amount === 'number' && Number.isFinite(item.amount)) row.append(node('strong', '', money(Math.round(item.amount * 100))));
            itemList.append(row);
          }
          details.append(itemList);
        }
        if (adjustments.length) {
          const totals = node('dl', 'tara-review-adjustments');
          for (const [key, label] of adjustments) totals.append(node('dt', '', label), node('dd', '', money(Math.round(bill[key] * 100))));
          details.append(totals);
        }
        if (parts.length > 1) details.append(node('p', '', parts.map(part => part.category + ' ' + money(part.amount_minor)).join(' · ')));
        if (draft.subcategory && draft.subcategory.toLowerCase() !== (draft.category || '').toLowerCase()) details.append(node('p', '', draft.subcategory));
        if (bill.number) details.append(node('p', '', 'Receipt ' + bill.number));
        if (bill.paymentMethod) details.append(node('p', '', 'Paid via ' + bill.paymentMethod));
        if (draft.note) details.append(node('p', 'tara-review-note', draft.note));
        block.append(details);
      }
      card.append(block);
    });
    return card;
  }

  function renderTransactions({ transactions, money, openExpense }) {
    const { scope, rows } = transactions;
    const card = node('section', 'tara-insight');
    const header = node('header', 'tara-insight-header');
    header.append(node('h3', '', scope.order_by_amount ? 'Largest expenses' : 'Recent expenses'),
      node('p', '', range(scope.start_date, scope.end_date)));
    card.append(header);
    if (!rows.length) card.append(node('p', 'tara-insight-empty', 'No approved expenses matched.'));
    else {
      const list = node('ul', 'tara-transactions');
      for (const row of rows) {
        const item = node('li');
        const button = node('button', '', row.merchant);
        button.type = 'button';
        button.onclick = () => openExpense(row.id);
        const title = node('div');
        title.append(button, node('span', '', row.category + ' · ' + formatDate.format(new Date(row.expense_date + 'T12:00:00Z'))));
        const amount = node('div', 'tara-transaction-amount');
        amount.append(node('strong', '', money(row.matched_minor)));
        if (row.amount_minor !== row.matched_minor) amount.append(node('span', '', money(row.amount_minor) + ' receipt'));
        item.append(title, amount);
        list.append(item);
      }
      card.append(list);
    }
    const filters = [...scope.expense_categories, ...scope.excluded_queries.map(term => 'Excluded: ' + term)];
    if (filters.length) card.append(node('p', 'tara-insight-meta', filters.join(' · ')));
    return card;
  }

  function renderBudget({ budget, money }) {
    const card = node('section', 'tara-insight');
    const header = node('header', 'tara-insight-header');
    const title = { weekly: 'Weekly budget', monthly: 'Monthly budget', lifetime: 'Lifetime budget' };
    header.append(node('h3', '', title[budget.frequency] || 'Space budget'));
    if (budget.start && budget.frequency !== 'lifetime') header.append(node('p', '', 'Period starting ' + formatDate.format(new Date(budget.start + 'T12:00:00Z'))));
    card.append(header);
    const summary = node('div', 'tara-insight-summary');
    summary.append(node('span', '', budget.remaining < 0 ? 'Over budget' : 'Remaining'),
      node('strong', '', money(Math.abs(budget.remaining))));
    card.append(summary, node('p', 'tara-insight-meta', money(budget.spent) + ' approved spending · ' + money(budget.limit) + ' budget'));
    const progress = node('progress', 'tara-budget-progress');
    progress.max = Math.max(1, budget.limit);
    progress.value = Math.min(progress.max, Math.max(0, budget.spent));
    progress.setAttribute('aria-label', 'Budget used');
    card.append(progress);
    return card;
  }

  window.PaisaChatResponses = { renderInsight: render, renderSaved, renderDraft, renderPastedReceipt, renderTransactions, renderBudget };
})();
