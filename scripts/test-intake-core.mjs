import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {stripTypeScriptTypes} from 'node:module';
import {readFile} from 'node:fs/promises';
import {normalizeIntake,intakeParts,intakeModelRequest} from '../supabase/functions/expense-intake/core.ts';
import {intakeInstruction,selectIntakePrompt,categories} from '../supabase/functions/expense-intake/prompt.ts';
import {receiptParts} from '../supabase/functions/_shared/receipt-parts.mjs';
const released='94978c2';
const originalPrompt=execFileSync('git',['show',released+':supabase/functions/expense-intake/prompt.ts'],{encoding:'utf8'});
const rules=JSON.parse(await readFile(new URL('../supabase/functions/_shared/expense-categories.json',import.meta.url),'utf8'));
const originalModule=await import('data:text/javascript;base64,'+Buffer.from(originalPrompt.replace(/^import .*\n/,`const categoryRules=${JSON.stringify(rules)};\n`)).toString('base64'));
assert.equal(intakeInstruction,originalModule.intakeInstruction);assert.equal(selectIntakePrompt().version,'v1');assert.equal(selectIntakePrompt('v1').instruction,intakeInstruction);
const purchaseOverUse=selectIntakePrompt('v5-purchase-over-use');assert.equal(purchaseOverUse.version,'v5-purchase-over-use');assert.match(purchaseOverUse.instruction,/do not infer an unstated use or intent/);assert.match(purchaseOverUse.instruction,/conventional spelling for ordinary words/);
const source=execFileSync('git',['show',released+':supabase/functions/expense-intake/index.ts'],{encoding:'utf8'});
const helper=source.slice(source.indexOf('const withBreakdown='),source.indexOf('\nDeno.serve('));
const legacyHelper=new Function('receiptParts',stripTypeScriptTypes(helper)+';return withBreakdown;')(receiptParts);
const start=source.indexOf('   if(!Array.isArray(parsed.expenses)'),end=source.indexOf('\n  }catch{return reply',start);
const legacy=new Function('parsed','pending','history','body','categories','withBreakdown','reply','payerUserId','paymentSource',stripTypeScriptTypes('function run(){'+source.slice(start,end)+'}')+';return run();');
const samples=[{expenses:[]},{expenses:[{merchant:'Return gifts from Meesho',description:'Ignored in v1',amount:1150,category:'Gifts',currency:'INR'}]},{draftAction:'append',expenses:[{merchant:'Milk',amount:64,category:'Groceries'}]},{expenses:[{merchant:'Receipt',amount:668,category:'Groceries',receipt:{subtotal:668.4,roundOff:0.4},lineItems:[{name:'Food',category:'Groceries',amount:578.4},{name:'Hooks',category:'Home',amount:90}]}]}];
try{const saved=JSON.parse(await readFile(new URL('../backups/input-matrix-review.json',import.meta.url),'utf8'));for(const row of saved)if(row.output?.expenses)samples.push(row.output)}catch{}
for(const sample of samples){const expected=legacy(structuredClone(sample),[],[],{today:'2026-12-07'},categories,legacyHelper,x=>x,null,null);delete expected.payerUserId;delete expected.paymentSource;assert.deepEqual(normalizeIntake(structuredClone(sample),{today:'2026-12-07'}),expected)}
const pending={merchant:'Milk',amount:64,currency:'INR',category:'Groceries',date:'2026-12-07'};
assert.equal(normalizeIntake({draftAction:'append',expenses:[{description:'Milk',amount:64,category:'Groceries'}]},{today:'2026-12-07',pending:[pending],version:'v3-description'}).expenses.length,1);
for(const sample of [{expenses:null},{expenses:Array.from({length:31},()=>({}))}])assert.throws(()=>normalizeIntake(sample,{today:'2026-12-07'}));
assert.throws(()=>selectIntakePrompt('unknown'));
const c={today:'2026-12-07',message:'Milk 64'};assert.deepEqual(intakeParts(c),[{text:JSON.stringify(c)}]);assert.equal(intakeModelRequest(intakeInstruction,intakeParts(c)).generationConfig.maxOutputTokens,4096);
console.log(`PASS released prompt unchanged; ${samples.length} legacy parser comparisons; variant isolation, append preservation and builder invariants`);
