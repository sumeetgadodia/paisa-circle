import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
const base='http://127.0.0.1:55321',apikey='sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
let token;
async function call(path,body){const started=performance.now();const r=await fetch(base+path,{method:'POST',headers:{apikey,...(token?{Authorization:'Bearer '+token}:{}),'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(28000)});const d=await r.json();if(!r.ok)throw Error(d.error||d.message||d.msg||JSON.stringify(d));return{data:d,ms:Math.round(performance.now()-started)}}
const {data:user}=await call('/auth/v1/signup',{phone:'+1556'+String(Date.now()).slice(-8),password:randomUUID(),data:{display_name:'Intake test'}});token=user.access_token;assert(token);
const {data:space}=await call('/rest/v1/rpc/create_space_setup',{space_name:'Intake test '+Date.now(),space_kind:'personal',space_goal:'Verify natural chat and receipts',invite_phones:[]});
const intake=async(message,drafts=[],extra={})=>{const r=await call('/functions/v1/expense-intake',{entityId:space,today:'2026-12-06',message,drafts,...extra});console.log(`Response ${r.ms}ms: ${message||'receipt image'}`);return r.data};
let d=await intake('Groceries');assert.equal(d.expenses[0].amount,null);assert.equal(d.expenses[0].category,'Groceries');
d=await intake('850',d.expenses);assert.equal(d.expenses[0].amount,850);
d=await intake('900',d.expenses);assert.equal(d.expenses[0].amount,900);assert.equal(d.expenses[0].category,'Groceries');console.log('PASS short starter, amount follow-up, correction');
const {data:saved}=await call('/rest/v1/rpc/submit_with_receipt',{target_entity:space,batch_key:randomUUID(),items:[{merchant:d.expenses[0].merchant,amount_minor:90000,payer_user_id:user.user.id,expense_date:'2026-12-06',category:'Groceries',currency:'INR'}]});assert.equal(saved[0].status,'approved');
d=await intake('900',[{merchant:'Groceries',category:'Groceries',amount:null,date:'2026-12-06'}]);assert.equal(d.expenses[0].duplicateOf,saved[0].id);console.log('PASS duplicate includes saved history');
d=await intake('Yesterday I paid 1000 for groceries and 2000 for the monthly internet bill.');assert.equal(d.expenses.length,2);assert.deepEqual(d.expenses.map(x=>x.amount).sort((a,b)=>a-b),[1000,2000]);assert(d.expenses.every(x=>x.expenseDate==='2026-12-05'));console.log('PASS natural multi-expense input and past date');
const image=await readFile(new URL('./fixtures/receipt.png',import.meta.url));d=await intake('',[],{imageBase64:image.toString('base64'),mimeType:'image/png'});assert(d.expenses.some(e=>e.amount===850&&e.expenseDate==='2026-12-05'));console.log('PASS real Gemini receipt extraction');
console.log('Intake suite passed.');
