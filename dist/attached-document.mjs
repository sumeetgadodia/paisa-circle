import { documentKind } from './document-kind.mjs';

export async function prepareDocument(file, signal, progress) {
  if (!file.size || file.size > 20 * 1024 * 1024) throw new Error('Choose a PDF, CSV or TSV up to 20 MB.');
  if (/\.(?:csv|tsv|tab)$/i.test(file.name) && file.type !== 'application/pdf') {
    return { file, kind: 'statement', source: await file.text(), label: 'Spreadsheet export' };
  }
  const { readPdfDocument } = await import('./receipt-pdf.mjs');
  const parsed = await readPdfDocument(file, signal, progress);
  if (!parsed || signal.aborted) return null;
  if (parsed.tooManyPages) throw new Error('Choose a PDF with up to 100 pages.');
  const { pages, lines, scans } = parsed;
  const kind = documentKind(pages, lines);
  const label = pages.length + (pages.length === 1 ? ' page' : ' pages');
  if (kind === 'statement' && !scans.some(Boolean)) return { file, kind, source: lines, label };
  if (kind === 'statement') {
    const scanPages = scans.filter(Boolean).map((jpeg,index) => ({ number: index+1, jpeg }));
    if (scanPages.reduce((sum,page) => sum+page.jpeg.length,0)>7_000_000) throw new Error('This PDF is too detailed to read in one upload. Try a compressed copy.');
    return {file,kind,source:lines,scanPages,label};
  }
  const input = pages.map((text, index) => ({
    number: index + 1,
    text: text.split('\n').filter(line => !/\b(?:account|card|customer)\s*(?:number|no\.?|id)\b/i.test(line)).join('\n'),
    ...(scans[index] ? { jpeg: scans[index] } : {}),
  }));
  const size = input.reduce((sum, page) => sum + page.text.length + (page.jpeg?.length || 0), 0);
  if (size > 7_000_000 || pages.some(text => text.length > 25000)) throw new Error('This PDF is too detailed to read in one upload. Try a compressed copy.');
  return { file, kind, source: lines, input, label };
}
