import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
const base='http://127.0.0.1:55321',apikey='sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
let token;
async function call(path,body){const r=await fetch(base+path,{method:'POST',headers:{apikey,...(token?{Authorization:'Bearer '+token}:{}),'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});const data=await r.json();if(!r.ok)throw Error(data.error||data.message||data.msg);return data}
const session=await call('/auth/v1/signup',{phone:'+1557'+String(Date.now()).slice(-8),password:randomUUID(),data:{display_name:'Synthetic voice test'}});token=session.access_token;
const entityId=await call('/rest/v1/rpc/create_space_setup',{space_name:'Voice test '+Date.now(),space_kind:'personal',space_goal:'Verify voice → transcript → expense',invite_phones:[]});
const bytes=await readFile(process.argv[2]||'/private/tmp/paisacircle-voice-test.wav');
const started=performance.now();const voice=await call('/functions/v1/expense-intake',{entityId,audioMimeType:'audio/wav',audioBase64:bytes.toString('base64')});
assert.equal(typeof voice.transcript,'string');assert.match(voice.transcript,/grocer/i);assert.match(voice.transcript,/850|eight hundred and fifty/i);console.log('PASS synthetic audio transcribed in '+Math.round(performance.now()-started)+'ms');
const parsed=await call('/functions/v1/expense-intake',{entityId,today:'2026-12-06',message:voice.transcript});assert(parsed.expenses.some(e=>e.amount===850&&e.expenseDate==='2026-12-05'));console.log('PASS reviewed transcript extracts amount and past date');
const e=parsed.expenses.find(e=>e.amount===850);const saved=await call('/rest/v1/rpc/submit_with_receipt',{target_entity:entityId,batch_key:randomUUID(),items:[{merchant:e.merchant,amount_minor:85000,currency:'INR',category:e.category,expense_date:e.expenseDate,payer_user_id:session.user.id}]});assert.equal(saved[0].status,'approved');console.log('PASS voice → reviewed transcript → extraction → database');
await assert.rejects(()=>call('/functions/v1/expense-intake',{entityId:randomUUID(),audioMimeType:'audio/wav',audioBase64:bytes.toString('base64')}));console.log('PASS voice transcription requires space access');
await assert.rejects(()=>call('/functions/v1/expense-intake',{entityId,audioMimeType:'text/plain',audioBase64:'eA=='}));console.log('PASS invalid audio is rejected');
