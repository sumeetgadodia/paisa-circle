import { readFile,writeFile } from 'node:fs/promises';
import {receiptParts} from '../supabase/functions/_shared/receipt-parts.mjs';

// Vercel exposes these at build time. The fallback keeps local Supabase usable
// without putting a production key in the repository.
const supabaseUrl = process.env.PAISA_SUPABASE_URL || 'http://127.0.0.1:55321';
const publishableKey = process.env.PAISA_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';

if ((process.env.PAISA_SUPABASE_URL && !process.env.PAISA_SUPABASE_PUBLISHABLE_KEY) ||
    (!process.env.PAISA_SUPABASE_URL && process.env.PAISA_SUPABASE_PUBLISHABLE_KEY)) {
  throw new Error('Set both PAISA_SUPABASE_URL and PAISA_SUPABASE_PUBLISHABLE_KEY, or neither.');
}

const categories=Object.keys(JSON.parse(await readFile(new URL('../supabase/functions/_shared/expense-categories.json',import.meta.url),'utf8')));
const config = `// Generated at build time. Supabase publishable keys are safe for browser use; never add service-role or Gemini keys here.\nwindow.PAISA_CONFIG=${JSON.stringify({ supabaseUrl, publishableKey })};\nwindow.PAISA_CATEGORIES=${JSON.stringify(categories)};\n`;
await writeFile(new URL('../dist/config.js', import.meta.url), config, 'utf8');
await writeFile(new URL('../dist/receipt-parts.js',import.meta.url),'// Generated from the shared receipt allocation function.\nwindow.PaisaReceiptParts='+receiptParts.toString()+';\n','utf8');
