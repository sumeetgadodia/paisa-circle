// Verifies only the isolated local account used during the browser review.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
const base='http://127.0.0.1:55321',apikey='sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
const phone='+919000061206',password='LocalFlow!2026';let token;
async function api(path,body){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{apikey,...(token?{Authorization:'Bearer '+token}:{}),'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const data=await r.json();if(!r.ok)throw Error(data.error||data.message);return data}
const session=await api('/functions/v1/phone-access',{phone,password});token=session.access_token;
const [profile]=await api('/rest/v1/profiles?id=eq.'+session.user.id);assert.equal(profile.display_name,'Setup Review');
const spaces=await api('/rest/v1/entities?name=eq.Review%20family');assert.equal(spaces.length,1);const space=spaces[0];assert.equal(space.kind,'household');assert.equal(space.goal,'Stay within a budget');
const budget=await api('/rest/v1/rpc/current_budget',{target_entity:space.id});assert.equal(budget.frequency,'monthly');assert.equal(Number(budget.amount_minor),5000000);
const invitations=await api('/rest/v1/entity_invites?entity_id=eq.'+space.id);assert.deepEqual(invitations.map(i=>i.phone_e164).sort(),['+15557701206','+919000061207'].sort());
const people=await api('/rest/v1/rpc/space_people',{target_entity:space.id});assert(people.some(p=>p.user_id===session.user.id&&p.role==='owner'));
const [weeklySpace]=await api('/rest/v1/entities?name=eq.Weekly%20review');assert(weeklySpace);const weekly=await api('/rest/v1/rpc/current_budget',{target_entity:weeklySpace.id});assert.equal(weekly.frequency,'weekly');assert.equal(Number(weekly.amount_minor),1000000);assert.equal((await api('/rest/v1/entity_invites?entity_id=eq.'+weeklySpace.id)).length,0);
const snapshot=await api('/rest/v1/rpc/space_snapshot',{target_entity:weeklySpace.id});assert.equal(Number(snapshot.spent_minor),35000);
await writeFile(new URL('../backups/onboarding-review.json',import.meta.url),JSON.stringify({phone,password,user:session.user.id,space:space.id},null,2),{mode:0o600});
console.log('PASS browser-created profile, family space, goal, monthly ₹50,000 budget, two country-normalized invitations, and owner role are saved in the local DB.');
console.log('PASS second space saves the weekly ₹10,000 budget and skips invitations.');
console.log('PASS first browser-entered owner expense is included in approved spending.');
