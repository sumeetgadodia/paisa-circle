import { cp, mkdir } from 'node:fs/promises';

const source = new URL('../node_modules/pdfjs-dist/', import.meta.url);
const destination = new URL('../dist/vendor/pdfjs/', import.meta.url);
await mkdir(destination, { recursive: true });
for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
  await cp(new URL('legacy/build/' + name, source), new URL(name, destination));
}
for (const name of ['LICENSE', 'cmaps', 'iccs', 'standard_fonts', 'wasm']) {
  await cp(new URL(name, source), new URL(name, destination), { recursive: true });
}
