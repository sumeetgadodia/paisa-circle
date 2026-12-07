import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const base='http://127.0.0.1:55321',apikey='sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
let token;
async function call(path,body,method='POST'){const r=await fetch(base+path,{method,headers:{apikey,...(token?{Authorization:'Bearer '+token}:{}),'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const d=await r.json();if(!r.ok)throw Error(d.message||d.error||d.msg);return d}
async function signup(){token=null;const u=await call('/auth/v1/signup',{phone:'+1559'+String(Date.now()).slice(-8),password:randomUUID()});token=u.access_token;return u}
const owner=await signup();const space=await call('/rest/v1/rpc/create_space_setup',{space_name:'Synthetic context corrections',space_kind:'personal',space_goal:'Verify corrections and meaning',invite_phones:[]});
const item={merchant:'Meesho',amount_minor:115000,currency:'INR',category:'Other',expense_date:'2026-12-07',payer_user_id:owner.user.id};
const [saved]=await call('/rest/v1/rpc/submit_with_receipt',{target_entity:space,batch_key:randomUUID(),items:[item]});
const details={subcategory:'Return gifts',merchant_name:'Meesho',note:'For the event',line_items:[]};
const args={expense_id:saved.id,batch_key:randomUUID(),description:'Return gifts from Meesho',amount_minor:115000,expense_date:'2026-12-07',category:'Gifts',payer_user:owner.user.id,payment_source:'member',details};
const replacement=await call('/rest/v1/rpc/correct_expense_context',args);
let [row]=await call('/rest/v1/expenses?id=eq.'+replacement,null,'GET');assert.equal(row.category,'Gifts');assert.equal(row.intake_suggestions.subcategory,'Return gifts');assert.equal(row.intake_suggestions.merchant_name,'Meesho');assert.equal(row.intake_suggestions.corrects,saved.id);console.log('PASS approved correction saves category, purpose and seller');
const [original]=await call('/rest/v1/expenses?id=eq.'+saved.id,null,'GET');assert.equal(original.status,'voided');assert.equal(original.merchant,'Meesho');assert.equal(original.category,'Other');console.log('PASS original meaning remains in audit history');
assert.equal(await call('/rest/v1/rpc/correct_expense_context',{...args,details:{...details,subcategory:'Tampered retry'}}),replacement);
[row]=await call('/rest/v1/expenses?id=eq.'+replacement,null,'GET');assert.equal(row.intake_suggestions.subcategory,'Return gifts');console.log('PASS retry cannot overwrite the first correction');
const total=await call('/rest/v1/rpc/expense_context_total',{target_entity:space,start_date:'2026-12-01',end_date:'2026-12-31',context_query:'return gifts'});assert.equal(total.amount_minor,115000);assert.equal(total.count,1);console.log('PASS contextual reports count the corrected expense once');
const outsider=await signup();await assert.rejects(()=>call('/rest/v1/rpc/correct_expense_context',{...args,expense_id:replacement,batch_key:randomUUID()}),/access denied/i);console.log('PASS outsider cannot change expense context');
token=owner.access_token;await call('/rest/v1/rpc/invite_person',{target_entity:space,phone:'+'+outsider.user.phone.replace(/^\+/,''),invite_role:'member'});token=outsider.access_token;
const invites=await call('/rest/v1/rpc/my_invitations',{});const invitation=invites.find(i=>i.entity_id===space);assert(invitation);await call('/rest/v1/rpc/respond_invitation',{invitation_id:invitation.id,accept:true});
const [pending]=await call('/rest/v1/rpc/submit_with_receipt',{target_entity:space,batch_key:randomUUID(),items:[{...item,payer_user_id:outsider.user.id}]});assert.equal(pending.status,'pending');
const updated=await call('/rest/v1/rpc/correct_expense_context',{...args,expense_id:pending.id,batch_key:randomUUID(),payer_user:outsider.user.id});assert.equal(updated,pending.id);
[row]=await call('/rest/v1/expenses?id=eq.'+updated,null,'GET');assert.equal(row.status,'pending');assert.equal(row.intake_suggestions.subcategory,'Return gifts');console.log('PASS member can correct their pending meaning without approval');
await assert.rejects(()=>call('/rest/v1/rpc/correct_expense_context',{...args,expense_id:replacement,batch_key:randomUUID()}),/admin/i);console.log('PASS member cannot recategorize an approved expense');
console.log('Expense context checks passed.');
