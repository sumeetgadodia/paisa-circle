// Runs the actual intake builder, provider and normalizer. Outputs remain private/ignored.
import {readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {selectIntakePrompt} from '../supabase/functions/expense-intake/prompt.ts';
import {intakeParts,intakeModelRequest,normalizeIntake} from '../supabase/functions/expense-intake/core.ts';
const root=new URL('../',import.meta.url),folder=new URL('backups/prompt-tuning/',root);
const cap=Number(process.env.CAP_INR);if(process.env.PAID_EVAL_APPROVED!=='1'||!Number.isFinite(cap)||cap<=0||cap>100)throw Error('This evaluation requires the approved cap, at most ₹100.');
const env={};for(const line of (await readFile(new URL('.env',root),'utf8')).split(/\r?\n/)){const m=line.match(/^([A-Z_]+)=(.*)$/);if(m)env[m[1]]=m[2].replace(/^['"]|['"]$/g,'')}
globalThis.Deno={env:{get:key=>env[key]}};
const {generateContent}=await import('../supabase/functions/expense-intake/gemini.ts');
const scenarios=Object.freeze([
 {id:'hinglish-short',message:'kal sabzi pe 250 rupaye kharch kiye',expected:[{amount:250,category:'Groceries',date:'2026-12-06'}]},
 {id:'purpose-versus-seller',message:'Return gifts from Meesho Rs1150. Also bought a bracelet from my child’s schoolteacher for good luck, Rs1350.',expected:[{amount:1150,category:'Gifts',title:/gift/i},{amount:1350,category:'Shopping',title:/bracelet/i}]},
 {id:'budget-deposit-context',message:'I have already paid advance of Rs2000 so Rs16000 is remaining',conversation:[{role:'user',text:'My budget for the birthday event is 18000'}],expected:[{amount:2000,title:/birthday|event|advance/i}]},
 {id:'goods-versus-future-use',message:'Cabin luggage bag 1200',expected:[{amount:1200,category:'Shopping',title:/luggage/i}]},
 {id:'mixed-receipt-long',message:'Corner Market receipt 00042, 5 December 2026. Milk qty2 rate60 amount120; rice qty1 rate300 amount300; T-shirt qty1 rate800 amount800; shampoo qty1 rate200 amount200; laundry detergent qty1 rate150 amount150; USB charging cable qty1 rate300 amount300. Subtotal1870. Bill discount70. FINAL PAID INR1800. Cash tendered2000, change200. This is one bill.',expected:[{amount:1800,date:'2026-12-05'}],items:[[/milk|rice/i,'Groceries'],[/shirt|cable/i,'Shopping'],[/shampoo/i,'Personal care'],[/detergent/i,'Home']]}
]);
await mkdir(folder,{recursive:true});const lock=new URL('run.lock/',folder);await mkdir(lock);
const ledgerFile=new URL('cost-ledger.json',folder);let ledger;
try{ledger=JSON.parse(await readFile(ledgerFile,'utf8'))}catch{ledger={capInr:cap,upperBoundInr:0,observedTokenEstimateInr:0,attempts:0}};
if(ledger.capInr!==cap)throw Error('Existing cap differs; reconcile the ledger before changing it.');
const originalFetch=globalThis.fetch;let trace=[],pendingMetrics=[],requestReserve=0;
globalThis.fetch=async(url,options)=>{
 const model=String(url).match(/\/models\/([^:]+):/)?.[1];if(!['gemini-3.1-flash-lite','gemini-3.5-flash-lite'].includes(model))throw Error('Unpriced model blocked');
 if(ledger.upperBoundInr+requestReserve>cap)throw Error('COST_CAP_REACHED');
 ledger.upperBoundInr+=requestReserve;ledger.attempts++;await writeFile(ledgerFile,JSON.stringify(ledger,null,2),{mode:0o600});
 const item={model,reservedInr:requestReserve,estimateInr:null,status:null};trace.push(item);
 try{const response=await originalFetch(url,options);item.status=response.status;
  if(response.ok)pendingMetrics.push(response.clone().json().then(data=>{
   const usage=data.usageMetadata;if(!usage||!Number.isFinite(usage.promptTokenCount)||!Number.isFinite(usage.totalTokenCount))return;
   const input=usage.promptTokenCount,output=Math.max(usage.totalTokenCount-input,(usage.candidatesTokenCount||0)+(usage.thoughtsTokenCount||0));
   item.inputTokens=input;item.outputTokens=output;item.estimateInr=(input*0.30+output*2.50)/1e6*110;
  }).catch(()=>{}));return response;
 }catch(error){item.error=error.name;throw error}
};
const context=s=>({today:'2026-12-07',space:{name:'Synthetic evaluation',kind:'household',goal:'Record actual expenses'},conversation:s.conversation||[],history:[],drafts:[],message:s.message});
function score(s,result){const failures=[];if(result.expenses.length!==s.expected.length)failures.push('expense-count');for(const exp of s.expected){const actual=result.expenses.find(e=>e.amount===exp.amount);if(!actual){failures.push('paid-amount:'+exp.amount);continue}if(exp.category&&actual.category!==exp.category)failures.push('category:'+exp.amount);if(exp.date&&actual.expenseDate!==exp.date)failures.push('date:'+exp.amount);if(exp.title&&!exp.title.test(actual.merchant))failures.push('purchase-purpose:'+exp.amount)}
 if(s.items){const e=result.expenses[0];if(!e||e.lineItems.length!==6)failures.push('item-count');for(const[pattern,category]of s.items){const matches=e?.lineItems.filter(i=>pattern.test(i.name))||[];if(!matches.length||matches.some(i=>i.category!==category))failures.push('item-category:'+category)}if(e?.categoryBreakdown.reduce((n,p)=>n+p.amount_minor,0)!==180000)failures.push('category-reconciliation')}
 return {pass:failures.length===0,failures,applicationRepairs:failures.length?1:0};}
const rows=process.env.EVAL_MODE?JSON.parse(await readFile(new URL('results.json',folder),'utf8')).rows:[];const hashes={fixtures:createHash('sha256').update(JSON.stringify(scenarios,(_,v)=>v instanceof RegExp?String(v):v)).digest('hex')};
async function round(version,label,runs=2){for(let run=1;run<=runs;run++)for(const s of scenarios){
 const prompt=selectIntakePrompt(version),payload=intakeModelRequest(prompt.instruction,intakeParts(context(s)));requestReserve=(Buffer.byteLength(JSON.stringify(payload))+1024)*0.30/1e6*110+4096*2.50/1e6*110;
 if(ledger.upperBoundInr+requestReserve*3>cap)throw Error('COST_CAP_REACHED');trace=[];pendingMetrics=[];const started=performance.now();let row={label,version,run,scenario:s.id,promptHash:createHash('sha256').update(prompt.instruction).digest('hex')};
 try{const response=await generateContent(payload,18000);const raw=await response.json();row.raw=raw;if(!response.ok)throw Error('PROVIDER_'+response.status);const parsed=JSON.parse(raw.candidates?.[0]?.content?.parts?.[0]?.text||'{}');const normalized=normalizeIntake(parsed,{today:'2026-12-07',version});row.output=normalized;Object.assign(row,score(s,normalized));}catch(error){row.error=error.message;row.pass=false;row.applicationRepairs=null}
 await Promise.allSettled(pendingMetrics);for(const attempt of trace)if(attempt.estimateInr!==null){if(attempt.estimateInr>attempt.reservedInr)throw Error('Usage exceeded cost reservation');ledger.upperBoundInr-=attempt.reservedInr-attempt.estimateInr;ledger.observedTokenEstimateInr+=attempt.estimateInr}
 row.totalMs=Math.round(performance.now()-started);row.providerRetries=Math.max(0,trace.length-1);row.providerAttempts=trace;rows.push(row);await writeFile(ledgerFile,JSON.stringify(ledger,null,2),{mode:0o600});await writeFile(new URL('results.json',folder),JSON.stringify({hashes,ledger,rows},null,2),{mode:0o600});console.log(`${label} ${run} ${s.id}: ${row.error|| (row.pass?'PASS':row.failures.join(','))} ${row.totalMs}ms`);
 await new Promise(resolve=>setTimeout(resolve,1800));
}}
try{
 if(process.env.EVAL_MODE==='independence'){
  await round('v4-independent-purchases','independent-purchases');await round('v1','final-baseline',1);await round('v4-independent-purchases','final-candidate',1);
  console.log('Independence comparison complete; review raw outputs.');
 }else if(process.env.EVAL_MODE==='purchase-over-use'){
  await round('v1','baseline');await round('v5-purchase-over-use','purchase-over-use');
  await round('v1','final-baseline',1);await round('v5-purchase-over-use','final-candidate',1);
  console.log('Purchase-over-use comparison complete; review raw outputs.');
 }else{
 await round('v1','baseline');await round('v2-items-first','items-first');await round('v3-description','description');
 const ranking=['v1','v2-items-first','v3-description'].map(version=>{const r=rows.filter(row=>row.version===version);return {version,pass:r.filter(row=>row.pass).length,errors:r.filter(row=>row.error).length,repairs:r.reduce((n,row)=>n+(row.applicationRepairs||0),0)}}).sort((a,b)=>b.pass-a.pass||a.errors-b.errors||a.repairs-b.repairs);
 const winner=ranking[0].version;await round('v1','confirmation-baseline',1);if(winner!=='v1')await round(winner,'confirmation-candidate',1);
 await writeFile(new URL('summary.json',folder),JSON.stringify({ranking,provisionalWinner:winner,ledger,requiresExpertReview:true},null,2),{mode:0o600});console.log('Comparison complete; review raw outputs before choosing a default.');
 }
}finally{globalThis.fetch=originalFetch;await rm(lock,{recursive:true,force:true})}
