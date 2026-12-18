(() => {
  function toMinor(value) {
    const cleaned = value.trim().replace(/^[₹]\s*/, '').replaceAll(',', '');
    if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(cleaned)) return null;
    const [rupees, paise = ''] = cleaned.split('.');
    return Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
  }

  function parseReply(text, people, self) {
    const clauses = text.trim().replace(/[.!?]$/, '').split(/\s+(?:and|&)\s+|[;\n]\s*/i);
    if (clauses.length < 2 || clauses.length > 20) return null;
    const payers = [];
    for (const clause of clauses) {
      const result = clause.trim().match(/^(.+?)\s+(?:paid|contributed|put in)\s+((?:₹|rs\.?|inr)?\s*[\d,.]+(?:\s*k)?)$/i);
      if (!result) return null;
      const who = result[1].trim().toLowerCase();
      const matches = people.filter(person => {
        const name = person.display_name.trim().toLowerCase();
        return name === who || name.split(' ')[0] === who || person.user_id === self && /^(?:i|me|myself)$/.test(who);
      });
      if (matches.length !== 1 || payers.some(payer => payer.user_id === matches[0].user_id)) return null;
      const raw = result[2].replace(/^(?:rs\.?|inr)\s*/i, '');
      const thousands = /k$/i.test(raw);
      const minor = toMinor(raw.replace(/\s*k$/i, ''));
      const amount = minor === null ? null : minor * (thousands ? 1000 : 1);
      if (!Number.isSafeInteger(amount) || amount <= 0) return null;
      payers.push({user_id:matches[0].user_id,amount_minor:amount});
    }
    return payers;
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function open({ description, amount, people, self, initial, money, onSave, editing = false }) {
    const dialog = element('dialog', '', 'space-dialog payer-split-dialog');
    dialog.setAttribute('aria-label', editing ? 'Edit contributions' : 'Multiple payers');
    const form = element('form');
    form.append(element('h2', editing ? 'Edit contributions' : 'Who paid?'));
    const heading = element('p', '', 'payer-split-heading');
    heading.append(element('span', description), element('strong', money(amount)));
    form.append(heading);
    const list = element('div', '', 'payer-split-fields');
    const add = element('button', 'Add another payer', 'reply-action');
    add.type = 'button';
    const status = element('p', '', 'payer-split-remainder');
    status.setAttribute('role', 'status');
    const error = element('p', '', 'payer-split-error');
    error.setAttribute('role', 'alert');
    const actions = element('div', '', 'payer-split-actions');
    const save = element('button', editing ? 'Save contributions' : 'Save expense', 'button');
    save.type = 'submit';
    const close = element('button', 'Cancel', 'setup-back');
    close.type = 'button';
    actions.append(save, close);
    form.append(list, add, status, error, actions);
    dialog.append(form);
    const options = new Map(people.map(person => [person.user_id, person.user_id === self ? 'You' : person.display_name]));
    const rows = [];
    let saving = false;

    function formatValue(amountMinor) {
      return amountMinor == null ? '' : (amountMinor / 100).toFixed(2).replace(/\.00$/, '');
    }
    function refresh() {
      const chosen = rows.map(row => row.person.value).filter(Boolean);
      for (const row of rows) {
        for (const option of row.person.options) option.disabled = option.value !== row.person.value && chosen.includes(option.value);
        row.remove.disabled = saving || rows.length <= 2;
        row.person.disabled = row.input.disabled = saving;
      }
      const total = rows.reduce((sum, row) => sum + (toMinor(row.input.value) || 0), 0);
      const diff = amount - total;
      status.textContent = diff === 0 ? 'Total allocated' : diff > 0 ? money(diff) + ' left to allocate' : money(-diff) + ' over total';
      status.dataset.state = diff === 0 ? 'done' : diff < 0 ? 'over' : 'remaining';
      save.disabled = saving || diff !== 0 || chosen.length !== rows.length
        || new Set(chosen).size !== chosen.length || rows.some(row => !(toMinor(row.input.value) > 0));
      add.hidden = rows.length >= Math.min(options.size, 20);
      add.disabled = close.disabled = saving;
    }
    function addRow(contribution) {
      const fields = element('div', '', 'payer-split-row');
      const person = element('select');
      person.setAttribute('aria-label', 'Payer');
      person.append(new Option('Choose payer', ''));
      for (const [id, label] of options) person.append(new Option(label, id));
      person.value = contribution?.user_id || '';
      const input = element('input');
      input.type = 'text';
      input.inputMode = 'decimal';
      input.placeholder = '0.00';
      input.value = formatValue(contribution?.amount_minor);
      const remove = element('button', '×', 'payer-split-remove');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove payer');
      fields.append(person, input, remove);
      const row = {person,input,remove,fields};
      rows.push(row);
      list.append(fields);
      function label() { input.setAttribute('aria-label', 'Amount paid by ' + (options.get(person.value) || 'selected payer')); }
      person.onchange = () => { label(); refresh(); };
      input.oninput = () => {
        if (rows.length === 2) {
          const value = toMinor(input.value);
          const other = rows.find(candidate => candidate !== row);
          if (value !== null && value <= amount) other.input.value = formatValue(amount-value);
          else other.input.value = '';
        }
        refresh();
      };
      remove.onclick = () => { rows.splice(rows.indexOf(row),1); fields.remove(); refresh(); };
      label();
      return row;
    }
    if (initial?.length) initial.forEach(addRow);
    else {
      addRow({user_id:self});
      const other = options.size === 2 ? people.find(person => person.user_id !== self)?.user_id : '';
      addRow({user_id:other});
    }
    add.onclick = () => { const row = addRow(); refresh(); row.person.focus(); };
    close.onclick = () => dialog.close();
    dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    form.onsubmit = async event => {
      event.preventDefault();
      if (save.disabled) return;
      saving = true;
      error.textContent = '';
      refresh();
      try {
        await onSave(rows.map(row => ({user_id:row.person.value,amount_minor:toMinor(row.input.value)})));
        dialog.close();
      } catch (problem) {
        error.textContent = problem.message;
      } finally {
        saving = false;
        refresh();
      }
    };
    document.body.append(dialog);
    refresh();
    dialog.showModal();
    rows[0].input.focus();
  }

  window.PaisaContributions = { open, parseReply };
})();
