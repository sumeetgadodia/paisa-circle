import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

const base='http://127.0.0.1:55321',apikey='sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
let token;
async function call(path,body,method='POST'){
 const response=await fetch(base+path,{method,headers:{apikey,...(token?{Authorization:'Bearer '+token}:{}),'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 const data=await response.json();if(!response.ok)throw Error(`${response.status}: ${data.error||data.message||data.msg}`);return data;
}
async function signup(){token=null;const session=await call('/auth/v1/signup',{phone:'+1558'+String(Date.now()).slice(-8),password:randomUUID(),data:{display_name:'Analysis test'}});token=session.access_token;return session;}
const owner=await signup();
const space=await call('/rest/v1/rpc/create_space_setup',{space_name:'Synthetic analysis '+Date.now(),space_kind:'personal',space_goal:'Verify deterministic averages',invite_phones:[]});
const items=[
 ['Noodles at lunch',7000,'Dining','2026-12-05'],['Bike parking',4000,'Travel','2026-12-06'],
 ['Office party',120000,'Events','2026-12-05'],['Electronics purchase',200000,'Shopping','2026-12-06'],
].map(([merchant,amount_minor,category,expense_date])=>({merchant,amount_minor,currency:'INR',category,expense_date,payer_user_id:owner.user.id}));
await call('/rest/v1/rpc/submit_with_receipt',{target_entity:space,batch_key:randomUUID(),items});
const average=await call('/functions/v1/expense-intake',{entityId:space,today:'2026-12-07',message:'Whats my daily avg spend on travel and eating this month'});
assert.deepEqual([...average.analysis.categories].sort(),['Dining','Travel']);assert.equal(average.analysis.exclusions.length,0);assert.match(average.reply,/₹15\.71\/day/);assert.match(average.reply,/Dining ₹10\/day/);assert.match(average.reply,/Travel ₹5\.71\/day/);
const excluded=await call('/functions/v1/expense-intake',{entityId:space,today:'2026-12-07',message:'Exclude noodles',analysis:average.analysis});
assert.match(excluded.reply,/₹5\.71\/day/);assert.match(excluded.reply,/Excluding noodles/i);
const corrected=await call('/functions/v1/expense-intake',{entityId:space,today:'2026-12-08',message:'Exlude office party and electronics purchase',analysis:average.analysis});
assert.deepEqual(corrected.analysis,{...average.analysis,exclusions:['office party','electronics purchase']});
assert.deepEqual(corrected.expenses,[]);
const concise=await call('/functions/v1/expense-intake',{entityId:space,today:'2026-12-08',message:'Just give avg',analysis:corrected.analysis});
assert.deepEqual(concise.analysis,corrected.analysis);
assert.match(concise.reply,/₹15\.71\/day/);
assert.match(concise.reply,/2026-12-01 to 2026-12-07/);
const dispute=await call('/functions/v1/expense-intake',{entityId:space,today:'2026-12-08',message:'I spent atleast 30 for breakfast and 30 for badam shake and tea also',analysis:concise.analysis});
assert.deepEqual(dispute.expenses,[]);
assert.deepEqual(dispute.analysis,concise.analysis);
const review=await call('/functions/v1/expense-intake',{entityId:space,today:'2026-12-08',message:'Remove duplicate ask me one by one',analysis:concise.analysis});
assert.deepEqual(review.expenses,[]);
assert.match(review.reply,/saved expense in Activity/);
const total=await call('/rest/v1/rpc/spending_analysis',{target_entity:space,start_date:'2026-12-01',end_date:'2026-12-07',expense_categories:['Dining','Travel'],excluded_queries:['noodles']});
assert.equal(total.total_minor,4000);assert.equal(total.days,7);assert.equal(total.daily_average_minor,571);assert.equal(total.expense_count,1);
const outsider=await signup();await assert.rejects(()=>call('/rest/v1/rpc/spending_analysis',{target_entity:space,start_date:'2026-12-01',end_date:'2026-12-07'}),/access denied/i);
console.log('PASS deterministic analysis: aliases, exclusions, exact daily math, and tenant isolation');
