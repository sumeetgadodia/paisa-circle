import assert from 'node:assert/strict';
const base='http://127.0.0.1:55321',apikey='sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
const phone='+1558'+String(Date.now()).slice(-8),password='LocalAccess!2026';
async function call(path,body){const response=await fetch(base+path,{method:'POST',headers:{apikey,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});return{status:response.status,data:await response.json()}}
const access=credentials=>call('/functions/v1/phone-access',credentials||{phone,password});
const created=await access();assert.equal(created.status,200,JSON.stringify(created.data));assert(created.data.access_token);const id=created.data.user.id;console.log('PASS Continue creates a new account');
const signedIn=await access();assert.equal(signedIn.status,200);assert.equal(signedIn.data.user.id,id);assert(!('registered' in signedIn.data));console.log('PASS Continue signs into the same existing account');
assert.equal((await access({phone,password:'WrongPassword!2026'})).status,401);const preserved=await access();assert.equal(preserved.data.user.id,id);console.log('PASS wrong password cannot replace an existing password');
assert.equal((await access({phone,password:'short'})).status,400);assert.equal((await access({phone:'123',password})).status,400);console.log('PASS invalid credentials are rejected before authentication');
const lookup=await call('/rest/v1/rpc/phone_access_route',{phone_e164:phone,client_address:'test'});assert(lookup.status>=400);console.log('PASS account-existence lookup is server-only');
assert.equal((await access()).status,200);assert.equal((await access()).status,429);console.log('PASS repeated attempts are rate-limited');
