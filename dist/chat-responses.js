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
    heading.append(node('h3', '', 'Expense recorded'), node('span', 'tara-saved-status', receipt.approved ? 'Approved' : 'Awaiting approval'));
    card.append(heading, node('strong', 'tara-saved-total', money(receipt.total)));
    card.append(node('p', 'tara-saved-payer', receipt.payer));
    const rows = node('ul', 'tara-saved-items');
    for (const item of receipt.items.slice(0, 6)) {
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

  window.PaisaChatResponses = { renderInsight: render, renderSaved };
})();
