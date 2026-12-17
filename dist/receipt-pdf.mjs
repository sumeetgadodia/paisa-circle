function ask({ title, description, label, type, value, max, action }, signal) {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'voice-permission-dialog receipt-pdf-dialog';
    dialog.setAttribute('aria-labelledby', 'receipt-pdf-title');
    dialog.innerHTML = `<h2 id="receipt-pdf-title"></h2><p></p>
      <form><label for="receipt-pdf-input"></label>
        <input id="receipt-pdf-input" required autofocus>
        <div class="receipt-pdf-actions"><button type="button" class="setup-back">Cancel</button>
        <button type="submit" class="button"></button></div>
      </form>`;
    const input = dialog.querySelector('input');
    dialog.querySelector('h2').textContent = title;
    dialog.querySelector('p').textContent = description;
    dialog.querySelector('label').textContent = label;
    dialog.querySelector('[type=submit]').textContent = action;
    input.type = type;
    input.autocomplete = 'off';
    if (type === 'number') {
      input.min = '1';
      input.max = String(max);
      input.step = '1';
      input.value = String(value);
    }
    function finish(result) {
      signal.removeEventListener('abort', cancel);
      input.value = '';
      dialog.close();
      dialog.remove();
      resolve(result);
    }
    function cancel() { finish(null); }
    signal.addEventListener('abort', cancel, { once: true });
    dialog.addEventListener('cancel', event => { event.preventDefault(); cancel(); });
    dialog.querySelector('[type=button]').onclick = cancel;
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      finish(input.value);
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}

async function withPdf(file, signal, read, kind) {
  const root = new URL('./vendor/pdfjs/', import.meta.url);
  const pdfjs = await import(new URL('pdf.min.mjs', root));
  if (signal.aborted) return null;
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', root).href;
  const data = new Uint8Array(await file.arrayBuffer());
  if (signal.aborted) return null;
  const task = pdfjs.getDocument({
    data,
    cMapUrl: new URL('cmaps/', root).href,
    standardFontDataUrl: new URL('standard_fonts/', root).href,
    iccUrl: new URL('iccs/', root).href,
    wasmUrl: new URL('wasm/', root).href,
    enableXfa: false,
  });
  let cancelled = false;
  function abort() { void task.destroy().catch(() => {}); }
  signal.addEventListener('abort', abort, { once: true });
  try {
    task.onPassword = (update, reason) => {
      void ask({
        title: `Unlock ${kind} PDF`,
        description: reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD
          ? 'That password didn’t work. Try again. PaisaPulse never saves or sends your password.'
          : 'Enter the password to unlock this PDF on your device. PaisaPulse never saves or sends your password.',
        label: 'PDF password',
        type: 'password',
        action: 'Unlock',
      }, signal).then(password => {
        if (password === null) {
          cancelled = true;
          update(new Error('PDF unlock cancelled.'));
        } else {
          update(password);
        }
      }).catch(update);
    };
    let pdf;
    try {
      pdf = await task.promise;
    } catch (error) {
      if (signal.aborted || cancelled) return null;
      throw error;
    }
    return await read(pdf);
  } catch {
    if (signal.aborted) return null;
    if (kind === 'statement') throw new Error('This statement PDF couldn’t be opened. Try a CSV or TSV export.');
    throw new Error('This PDF couldn’t be opened. Try a different PDF or attach a photo.');
  } finally {
    signal.removeEventListener('abort', abort);
    await task.destroy().catch(() => {});
  }
}

async function scanPage(page) {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(2, 1700 / Math.max(base.width, base.height)) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  try {
    await page.render({ canvas, viewport, background: '#fff' }).promise;
    return canvas.toDataURL('image/jpeg', 0.78).split(',')[1];
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export function readPdfDocument(file, signal, onProgress = () => {}, includeScans = true) {
  return withPdf(file, signal, async pdf => {
    if (pdf.numPages > 100) return { tooManyPages: true };
    const lines = [];
    const pages = [];
    const scans = [];
    let columns;
    for (let number = 1; number <= pdf.numPages && !signal.aborted; number++) {
      const page = await pdf.getPage(number);
      const { items } = await page.getTextContent();
      const rows = [];
      for (const item of items) {
        if (!item.str?.trim()) continue;
        const [,,,, x, y] = item.transform;
        let row = rows.find(candidate => Math.abs(candidate.y - y) <= 2);
        if (!row) rows.push(row = { y, cells: [] });
        row.cells.push({ x, center: x + item.width / 2, text: item.str.trim() });
      }
      rows.sort((a, b) => b.y - a.y);
      const pageLines = [];
      for (const row of rows) {
        row.cells.sort((a, b) => a.x - b.x);
        const { cells } = row;
        const text = cells.map(cell => cell.text).join(' ');
        pageLines.push(text);
        const debit = cells.find(cell => /^(?:debit(?: amount)?|withdrawals?(?: amount)?)$/i.test(cell.text));
        const credit = cells.find(cell => /^(?:credit(?: amount)?|deposits?(?: amount)?)$/i.test(cell.text));
        const balance = cells.find(cell => /^(?:(?:running|closing) )?balance$/i.test(cell.text));
        if (debit && credit && balance && /\bdate\b/i.test(text)) {
          columns = [{ name: 'debit', ...debit }, { name: 'credit', ...credit }, { name: 'balance', ...balance }].sort((a, b) => a.center - b.center);
          continue;
        }
        if (!columns || columns.at(-1).name !== 'balance') {
          lines.push(text);
          continue;
        }
        const start = columns[0].x - Math.min(24, (columns[1].center - columns[0].center) / 3);
        const values = { text: cells.filter(cell => cell.center < start).map(cell => cell.text).join(' ') };
        for (const cell of cells.filter(cell => cell.center >= start)) {
          const nearest = columns.reduce((left, right) => Math.abs(left.center - cell.center) < Math.abs(right.center - cell.center) ? left : right);
          values[nearest.name] = [values[nearest.name], cell.text].filter(Boolean).join(' ');
        }
        lines.push(values);
      }
      const text = pageLines.join('\n');
      pages.push(text);
      scans.push(includeScans && text.replace(/\s/g, '').length < 32 ? await scanPage(page) : null);
      onProgress(number, pdf.numPages);
      page.cleanup();
    }
    return { pages, lines, scans };
  }, 'document');
}

export async function pdfStatementRows(file, signal) {
  const document = await readPdfDocument(file, signal, undefined, false);
  return document?.tooManyPages ? [] : document?.lines ?? null;
}
