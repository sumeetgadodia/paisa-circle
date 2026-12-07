import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {receiptParts} from '../supabase/functions/_shared/receipt-parts.mjs';
const base='http://127.0.0.1:55321',apikey='sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';let token;
async function rpc(name,body){const r=await fetch(base+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey,Authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.message);return d}
const auth=await fetch(base+'/auth/v1/signup',{method:'POST',headers:{apikey,'content-type':'application/json'},body:JSON.stringify({phone:'+1557'+String(Date.now()).slice(-8),password:randomUUID()})});const user=await auth.json();token=user.access_token;assert(token);
const item=(category,amount)=>({name:category,category,amount});
const cases=[
 [66800,'Groceries',[item('Home',27),item('Groceries',578.4),item('Home',63)],[{category:'Groceries',amount_minor:57805},{category:'Home',amount_minor:8995}]],
 [84000,'Groceries',[item('Groceries',770),item('Personal care',80)],[{category:'Groceries',amount_minor:76094},{category:'Personal care',amount_minor:7906}]],
 [1,'Groceries',[item('Groceries',1),item('Home',1)],[{category:'Groceries',amount_minor:1}]],
 [50000,'Shopping',[],[{category:'Shopping',amount_minor:50000}]],
 [10000,'Groceries',[item('Groceries',null),item('Home',90)],[{category:'Other',amount_minor:10000}]],
 [70000,'Groceries',[item('Home',90),item('Groceries',578.4)],null]
];
for(const [amount,primary,items,expected]of cases){const details={line_items:items};const js=receiptParts(amount,primary,details),sql=await rpc('receipt_category_parts',{target_amount:amount,primary_category:primary,details});assert.deepEqual(sql,js);if(expected)assert.deepEqual(js,expected);assert.equal(js.reduce((sum,p)=>sum+p.amount_minor,0),amount)}
console.log('PASS six JS/SQL category allocation cases, including exact rounding, discounts, missing values and corrections');
const space=await rpc('create_space_setup',{space_name:'Mixed receipt category totals',space_kind:'household',space_goal:'Verify food and household reporting',invite_phones:[]});
const details={line_items:cases[0][2]};const [saved]=await rpc('submit_with_receipt',{target_entity:space,batch_key:randomUUID(),items:[{merchant:'Mixed supermarket bill',amount_minor:66800,category:'Groceries',expense_date:'2026-11-06',payer_user_id:user.user.id,intake_suggestions:details}]});assert.equal(saved.status,'approved');
for(const [category,expected]of [['Groceries',57805],['Home',8995],[null,66800]]){const total=await rpc('expense_context_total',{target_entity:space,start_date:'2026-11-01',end_date:'2026-11-30',expense_category:category});assert.equal(total.amount_minor,expected);assert.equal(total.count,1)}
console.log('PASS category reports count one receipt once and sum exactly to the paid total');
