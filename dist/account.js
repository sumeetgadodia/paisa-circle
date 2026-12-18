(()=>{
const base=window.PAISA_CONFIG.supabaseUrl,key=window.PAISA_CONFIG.publishableKey;
const notifications=window.PaisaNotifications;
let signingOut=false;
let session=null,phone='';try{session=JSON.parse(localStorage.getItem('pcSession')||'null');if(!session?.access_token||!session?.user?.id)session=null}catch{localStorage.removeItem('pcSession')}
const esc=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const glyph=name=>{const paths={bell:'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0',close:'m6 6 12 12M18 6 6 18',house:'m3 10 9-7 9 7v10H3V10Zm6 10v-7h6v7',company:'M4 7h16v14H4V7Zm4 0V3h8v4M4 12h16M10 11v3h4v-3',person:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2',team:'M16 21v-2a5 5 0 0 0-10 0v2M15 4a4 4 0 0 1 0 8M20 21v-2a5 5 0 0 0-3-4M13 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',chevron:'m8 10 4 4 4-4',arrow:'m9 5 7 7-7 7',plus:'M12 5v14M5 12h14',check:'m5 12 4 4L19 6',receipt:'M5 3h14v18l-3-2-4 2-4-2-3 2V3Zm4 5h6M9 12h6',bag:'M4 7h16l-2 14H6L4 7Zm4 0V6a4 4 0 0 1 8 0v1',travel:'m3 12 18-8-8 18-2-9-8-1Z',clock:'M12 8v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z'};return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]||paths.receipt}"/></svg>`};
const spaceKind=kind=>({household:'Family',company:'Company',team:'Team',personal:'Personal'}[kind]||'Space');
const spaceIcon=kind=>glyph({household:'house',company:'company',team:'team',personal:'person'}[kind]||'house');
let refreshing=null;
async function refreshSession(){if(!session?.refresh_token)return; if(!refreshing)refreshing=(async()=>{const r=await fetch(base+'/auth/v1/token?grant_type=refresh_token',{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:session.refresh_token}),signal:AbortSignal.timeout(15000)});const data=await r.json();if(!r.ok){session=null;localStorage.removeItem('pcSession');throw Error('Your session expired. Please sign in again.')}session=data;localStorage.setItem('pcSession',JSON.stringify(data))})().finally(()=>refreshing=null);return refreshing}
async function api(path,body,method='POST',retry=true){
 if(session&& !path.startsWith('/auth/')){const expiry=JSON.parse(atob(session.access_token.split('.')[1].replaceAll('-','+').replaceAll('_','/'))).exp;if(expiry*1000<Date.now()+60000)await refreshSession()}
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
 try{const r=await fetch(base+path,{method,signal:controller.signal,headers:{apikey:key,'Content-Type':'application/json',Authorization:'Bearer '+(session?.access_token||key),Prefer:path.includes('chat_sessions')?'return=representation,resolution=merge-duplicates':'return=representation'},...(body?{body:JSON.stringify(body)}:{})});const text=await r.text();const data=text?JSON.parse(text):null;if(r.status===401&&session&&retry&&!path.startsWith('/auth/')){await refreshSession();return originalApi(path,body,method,false)}if(!r.ok)throw Error(data?.msg||data?.message||data?.error_description||data?.error||'Request failed');return data}
 catch(e){if(e.name==='AbortError')throw Error('This is taking too long. Your message is still here — please retry.');throw e}finally{clearTimeout(timer)}
}
function page(title,content){window.pcNotificationsDestroy?.();window.pcReceiptShareDestroy?.();window.pcFlowDestroy?.();window.pcHomeVoiceDestroy?.();window.pcChatDestroy?.();window.pcNativeBackDestroy?.();document.querySelector('#app').innerHTML=`<section class="auth"><div class="brand"><img class="paisapulse-logo" src="assets/paisapulse-logo-indigo.png" width="2172" height="724" alt="PaisaPulse"></div><h1>${title}</h1><p>Every expense, in one clear place.</p><form id="account-form" class="auth-card">${content}<p id="account-error" role="alert" style="color:#bd4a43"></p></form></section>`;document.querySelector('#account-form').onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector('button[type=submit]');if(b)b.disabled=true;try{await action(new FormData(e.target))}catch(err){const error=document.querySelector('#account-error');if(error){error.textContent=err.fieldHandled?'':err.message;if(!err.fieldHandled){error.tabIndex=-1;error.focus({preventScroll:true});error.scrollIntoView({block:'nearest'})}}}finally{if(b)b.disabled=false}}}
async function signout(){
 signingOut=true;
 const button=document.querySelector('#account-signout');
 if(button){button.disabled=true;button.textContent='Signing out…'}
 try{await notifications.signout(api)}catch{/* Phone alerts are disabled locally first. */}
 try{await window.pcChatFlush?.();await fetch(base+'/auth/v1/logout',{method:'POST',signal:AbortSignal.timeout(5000),headers:{apikey:key,Authorization:'Bearer '+session.access_token}})}catch{/* Clear this device even when the local server is unreachable. */}
 localStorage.removeItem('pcSession');
 localStorage.removeItem('pcOnboarded');
 session=null;signingOut=false;phone='';onboardingDraft={name:'',space:'',kind:'',purpose:'everyday',goal:'Understand where money goes',startDate:'',endDate:'',invites:[],inviteEntry:''};budgetDraft={frequency:'monthly',amount:''};signin();
}
const originalPage=page;
page=function(title,content){
 originalPage(title,content);
 const legacy=document.querySelector('#logout');
 if(legacy)legacy.hidden=true;
 if(session){
  const header=document.querySelector('.auth > .brand');
  const button=document.createElement('button');
  button.id='account-signout';button.type='button';button.textContent='Sign out';
  button.style.cssText='float:right;border:1px solid var(--line);border-radius:10px;padding:9px 12px;background:white;color:var(--green);font:600 13px system-ui;cursor:pointer';
  button.onclick=signout;header.before(button);
 }
};
let action;
function signin(value=phone){
 page('Expenses, sorted.',`<div class="flow-fields">${window.PaisaPhone.markup({id:'signin',value})}</div><div class="flow-actions"><button class="button" type="submit">Continue</button></div>`);
 document.querySelector('.auth>p').textContent='Chat with Tara to track your spending.';
 const entry=window.PaisaPhone.mount(document.querySelector('[data-phone=signin]'));window.PaisaFlow.mount({focus:'#signin-number'});
 action=async()=>{phone=entry.get();password()};
}
function password(){
 page('Your password.',`<div class="flow-fields"><div class="auth-phone"><span>${esc(phone)}</span><button type="button" id="change-phone">Change</button></div><label for="account-password">Password</label><div class="password-input"><input id="account-password" name="password" type="password" minlength="8" maxlength="128" autocomplete="current-password" required><button type="button" id="show-password" aria-label="Show password">Show</button></div><p class="field-hint">New here? Choose a password with 8+ characters.</p></div><div class="flow-actions"><button type="submit" class="button">Continue</button></div>`);
 document.querySelector('.auth>p').textContent='We’ll take you to your account.';document.querySelector('#change-phone').onclick=()=>signin(phone);
 window.PaisaFlow.mount({back:()=>signin(phone),focus:'#account-password'});
 const input=document.querySelector('#account-password');document.querySelector('#show-password').onclick=e=>{const showing=input.type==='password';input.type=showing?'text':'password';e.target.textContent=showing?'Hide':'Show';e.target.setAttribute('aria-label',showing?'Hide password':'Show password')};
 action=async f=>{const data=await api('/functions/v1/phone-access',{phone,password:f.get('password')});session=data;localStorage.setItem('pcSession',JSON.stringify(data));await landing()};
}
let landing;
let onboarding;
let onboardingDraft={name:'',space:'',kind:'',purpose:'everyday',goal:'Understand where money goes',startDate:'',endDate:'',invites:[],inviteEntry:''};
let budgetDraft={frequency:'monthly',amount:''};
let spaceCreationOnly=false;
onboarding=function(step=1){
 const d=onboardingDraft;if(step===1)spaceCreationOnly=false;
 const titles=['What should we call you?','What are you setting up?','Set up your space.','Invite your people.'];
 const subtitles=['Use the name people know.','Choose the job this space needs to do.','You can change these details later.','Optional. You can add people later.'];
 const kindOptions=[['personal','Just me','person'],['household','Family & home','house'],['company','Company','company'],['team','Team or project','team']];
 const purposeOptions=[['everyday','Everyday spending','home'],['event','Event or celebration','star'],['trip','Trip','travel'],['project','Project or big purchase','tools'],['group','Group or club','team'],['other','Other one-off','plus']];
 const choices=(values,name,selected)=>`<div class="flow-choices" role="group" aria-label="${name==='kind'?'Tracking space':'Main goal'}">${values.map(([value,label,icon])=>`<button type="button" class="flow-choice" data-choice="${name}" data-value="${esc(value)}" aria-pressed="${value===selected}">${icon?glyph(icon):''}<span>${esc(label)}</span><span class="flow-check" aria-hidden="true">${glyph('check')}</span></button>`).join('')}</div>`;
 const steps=spaceCreationOnly?[2,3,4]:[1,2,3,4],displayStep=steps.indexOf(step)+1,total=steps.length;
 const finite=d.purpose!=='everyday';
 if(!d.space)d.space={everyday:'Everyday expenses',event:'Event expenses',trip:'Trip expenses',project:'Project expenses',group:'Group expenses',other:'Other expenses'}[d.purpose];
 if(!Array.isArray(d.invites))d.invites=String(d.invites||'').split(',').filter(Boolean);
 let fields='';
 if(step===1)fields=`<label for="setup-name">Your name</label><input id="setup-name" name="name" autocomplete="given-name" value="${esc(d.name)}" placeholder="e.g. Sumeet" required maxlength="80" enterkeyhint="next">`;
 if(step===2)fields=choices(purposeOptions,'purpose',d.purpose);
 if(step===3)fields=`<label for="setup-space">Space name</label><input id="setup-space" name="space" value="${esc(d.space)}" placeholder="${finite?'e.g. Goa trip':'e.g. Home expenses'}" required maxlength="120" enterkeyhint="next"><label>Who is this space for?</label>${choices(kindOptions,'kind',d.kind)}<div class="budget-frequency" role="group" aria-label="Budget period">${(finite?[['lifetime','Total budget','For this space']]:[['monthly','Monthly','Calendar month'],['weekly','Weekly','Monday–Sunday']]).map(([value,label,detail])=>`<button type="button" data-frequency="${value}" aria-pressed="${budgetDraft.frequency===value}"><b>${label}</b><small>${detail}</small></button>`).join('')}</div><label for="setup-budget">${finite?'Total budget':'Budget amount'} <small>Optional</small></label><div class="currency-input"><span>₹</span><input id="setup-budget" name="budget" type="text" inputmode="decimal" value="${esc(budgetDraft.amount)}" placeholder="${finite?'18,000':'50,000'}" autocomplete="off" enterkeyhint="next"></div>`;
 if(step===4)fields=window.PaisaPhone.markup({id:'setup-invite',value:d.inviteEntry||'',required:false,label:'Mobile number',autocomplete:'off'})+'<button type="button" class="add-invite" id="add-setup-invite">+ Add person</button><div class="invite-chips" aria-live="polite"></div><p class="field-hint">You can add people later.</p>';
 const creatingFirstStep=spaceCreationOnly&&displayStep===1;
 const secondary=step===3?'Skip budget':step===4?'Create without inviting':'';
 page(titles[step-1],`<div class="flow-fields">${fields}</div><div class="flow-actions"><button class="button" type="submit">${step===4?'Create space':'Continue'}</button>${secondary?`<button type="button" class="flow-skip" id="setup-skip">${secondary}</button>`:''}</div>`);
 document.querySelector('.auth>p').textContent=subtitles[step-1];
 if(spaceCreationOnly)document.querySelector('#account-signout')?.remove();
 let inviteInput;
 const capture=()=>{const form=document.querySelector('#account-form');if(step===1)d.name=form.elements.name.value.trim();if(step===3){d.space=form.elements.space.value.trim();budgetDraft.amount=form.elements.budget.value.trim()}if(step===4&&inviteInput)d.inviteEntry=inviteInput.input.value.trim()?inviteInput.draft():''};
 const focus={1:'#setup-name',3:'#setup-space'}[step];
 const back=displayStep>1?()=>{capture();onboarding(steps[displayStep-2])}:creatingFirstStep?async()=>{
  try{await landing('home');spaceCreationOnly=false}
  catch(error){const alert=document.querySelector('#account-error');if(alert)alert.textContent=error.message}
 }:undefined;
 window.PaisaFlow.mount({back,focus,step:displayStep,total});
 if(creatingFirstStep){
  const cancel=document.createElement('button');
  cancel.type='button';cancel.className='flow-skip';cancel.textContent='Back to current space';
  cancel.onclick=back;document.querySelector('.flow-actions').append(cancel);
 }
 for(const button of document.querySelectorAll('[data-choice]'))button.onclick=()=>{const key=button.dataset.choice;d[key]=button.dataset.value;if(key==='purpose'){d.space={everyday:'Everyday expenses',event:'Event expenses',trip:'Trip expenses',project:'Project expenses',group:'Group expenses',other:'Other expenses'}[d.purpose];d.kind='';budgetDraft.frequency=d.purpose==='everyday'?'monthly':'lifetime'}document.querySelectorAll(`[data-choice=${key}]`).forEach(b=>b.setAttribute('aria-pressed',String(b===button)))};
 for(const button of document.querySelectorAll('[data-frequency]'))button.onclick=()=>{budgetDraft.frequency=button.dataset.frequency;document.querySelectorAll('[data-frequency]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)))};
 const addInvite=()=>{if(!inviteInput.input.value.trim())return;const value=inviteInput.get();if(value===session.user.phone||value.replace('+','')===session.user.phone){const error=document.querySelector('.phone-error');error.textContent='You’re already included in this space.';const e=Error(error.textContent);e.fieldHandled=true;throw e}if(!d.invites.includes(value))d.invites.push(value);d.inviteEntry='';inviteInput.clear();renderInvites()};
 const renderInvites=()=>{const list=document.querySelector('.invite-chips');list.replaceChildren();for(const value of d.invites){const row=document.createElement('div');row.className='invite-chip';const label=document.createElement('span');label.textContent=value;const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','Remove '+value);remove.onclick=()=>{d.invites=d.invites.filter(v=>v!==value);renderInvites()};row.append(label,remove);list.append(row)}};
 if(step===4){inviteInput=window.PaisaPhone.mount(document.querySelector('[data-phone=setup-invite]'));renderInvites();const add=document.querySelector('#add-setup-invite');add.disabled=!inviteInput.input.value.trim();inviteInput.input.addEventListener('input',()=>add.disabled=!inviteInput.input.value.trim());const tryAdd=()=>{try{addInvite();add.disabled=true}catch(e){if(!e.fieldHandled)document.querySelector('#account-error').textContent=e.message}};add.onclick=tryAdd;inviteInput.input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();tryAdd()}}}
 let finishing=false;const finish=async()=>{if(finishing)return;finishing=true;const buttons=[...document.querySelectorAll('#account-form button,#account-form input,#account-form select')];buttons.forEach(b=>b.disabled=true);try{await api('/rest/v1/profiles?id=eq.'+session.user.id,{display_name:d.name},'PATCH');await api('/rest/v1/rpc/onboard_space',{space_name:d.space,space_kind:d.kind,space_goal:d.goal,space_purpose:d.purpose,space_start_date:d.startDate||null,space_end_date:d.endDate||null,invite_phones:[...new Set(d.invites)]});await landing()}catch(error){finishing=false;buttons.forEach(b=>b.disabled=false);throw error}};
 action=async()=>{capture();if(step===1&&!d.name)throw Error('Enter your name.');if(step===3&&!d.space)throw Error('Name your space.');if((step===3||step===4)&&!d.kind)throw Error('Choose who this space is for.');if(step===3&&budgetDraft.amount){const amount=Number(budgetDraft.amount.replace(/[₹,\s]/g,''));if(!Number.isFinite(amount)||amount<1)throw Error('Enter a budget of at least ₹1, or skip the budget.');budgetDraft.amount=String(amount)}if(step!==steps.at(-1))return onboarding(steps[displayStep]);if(inviteInput.input.value.trim())addInvite();await finish()};
 if(step>=3)document.querySelector('#setup-skip').onclick=async()=>{if(finishing)return;if(step===3){capture();const error=document.querySelector('#account-error');if(!d.space){error.textContent='Name your space.';return}if(!d.kind){error.textContent='Choose who this space is for.';return}budgetDraft.amount='';onboarding(4);return}d.invites=[];d.inviteEntry='';const b=document.querySelector('#setup-skip');b.disabled=true;try{await finish()}catch(e){document.querySelector('#account-error').textContent=e.message;b.disabled=false}};
};
const originalApi=api;
api=async function(path,body,method='POST'){
 if(path==='/rest/v1/rpc/onboard_space'){const result=await originalApi('/rest/v1/rpc/create_space_setup',{...body,budget_amount_minor:Number(budgetDraft.amount)>0?Math.round(Number(budgetDraft.amount)*100):null,budget_frequency:budgetDraft.frequency});localStorage.setItem('pcActiveSpace',result);return result}
 const result=await originalApi(path,body,method);
 return result;
};
function expenseDate(line){const date=new Date();const iso=line.match(/\b(\d{4}-\d{2}-\d{2})\b/);if(iso){const parsed=new Date(iso[1]+'T12:00:00');if(Number.isNaN(parsed.getTime())||parsed.toISOString().slice(0,10)!==iso[1])throw Error('Invalid expense date. Use YYYY-MM-DD.');return iso[1]}const ago=line.match(/\b(\d+) days? ago\b/i);if(/day before yesterday/i.test(line))date.setDate(date.getDate()-2);else if(/yesterday/i.test(line))date.setDate(date.getDate()-1);else if(ago)date.setDate(date.getDate()-Number(ago[1]));return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')}
const renderLanding=async function(preferredView){
 const [spaces,myInvites,profile]=await Promise.all([api('/rest/v1/entities?select=*',null,'GET'),api('/rest/v1/rpc/my_invitations',{}),api('/rest/v1/profiles?id=eq.'+session.user.id+'&select=display_name',null,'GET')]);
 const target=notifications.pending();
 const targetSpace=target&&spaces.find(entry=>entry.id===target.space);
 if(target&&!targetSpace){
  notifications.clear(target);
  requestAnimationFrame(notifications.unavailable);
 }
 if(!spaces.length&&myInvites.length){
  if(!profile[0]?.display_name?.trim()){
   page('What should we call you?', '<div class="flow-fields"><label for="invite-profile-name">Your name</label><input id="invite-profile-name" name="name" autocomplete="given-name" required maxlength="80" placeholder="e.g. Sumeet" enterkeyhint="next"></div><div class="flow-actions"><button type="submit" class="button">Continue</button></div>');
   document.querySelector('.auth>p').textContent='Help your people recognize you.';window.PaisaFlow.mount({focus:'#invite-profile-name'});
   action=async f=>{const name=f.get('name').trim();if(!name)throw Error('Enter your name.');await api('/rest/v1/profiles?id=eq.'+session.user.id,{display_name:name},'PATCH');await landing()};return;
  }
  page('You’re invited.', '<div class="flow-fields">'+myInvites.map(i=>`<section class="incoming-space"><b>${esc(i.space_name)}</b><small>Join as ${esc(i.role)}</small><div><button type="button" class="chip" data-invite="${i.id}" data-accept="true">Join space</button><button type="button" class="chip" data-invite="${i.id}" data-accept="false">Decline</button></div></section>`).join('')+'</div><div class="flow-actions"><button type="submit" class="button">Create my own space</button></div>');
  document.querySelector('.auth>p').textContent='Choose a space to join.';window.PaisaFlow.mount({});
  action=async()=>{onboardingDraft={name:profile[0].display_name,space:'',kind:'',purpose:'everyday',goal:'Understand where money goes',startDate:'',endDate:'',invites:[]};spaceCreationOnly=true;onboarding(2)};
  document.querySelectorAll('[data-invite]').forEach(button=>button.onclick=async()=>{const buttons=[...document.querySelectorAll('#account-form button')];buttons.forEach(b=>b.disabled=true);try{const id=await api('/rest/v1/rpc/respond_invitation',{invitation_id:button.dataset.invite,accept:button.dataset.accept==='true'});if(button.dataset.accept==='true')localStorage.setItem('pcActiveSpace',id);await landing()}catch(error){document.querySelector('#account-error').textContent=error.message;buttons.forEach(b=>b.disabled=false)}});return;
 }
 if(!spaces.length)return onboarding();
 const space=targetSpace||spaces.find(x=>x.id===localStorage.getItem('pcActiveSpace'))||spaces[0];
 localStorage.setItem('pcActiveSpace',space.id);
 const [people,snapshot]=await Promise.all([api('/rest/v1/rpc/space_people',{target_entity:space.id}),api('/rest/v1/rpc/space_snapshot',{target_entity:space.id})]);
 const fundBalance=Number(snapshot.fund_balance_minor);
 const invites=await api('/rest/v1/entity_invites?entity_id=eq.'+space.id+'&select=phone_e164,accepted_at',null,'GET').catch(()=>[]);
 const expenses=await api('/rest/v1/expenses?entity_id=eq.'+space.id+'&status=in.(approved,pending)&select=*&order=created_at.desc&limit=100',null,'GET');
 page(`Welcome${onboardingDraft.name?', '+esc(onboardingDraft.name):''}.`,`<div class="welcome-space"><span>${esc(space.kind)}</span><h2>${esc(space.name)}</h2><p>${esc(space.goal)}</p></div><label for="first-expenses">What have you spent recently?</label><div class="expense-composer"><textarea id="first-expenses" name="message" placeholder="Groceries ₹850 yesterday\nTaxi ₹240 today" required></textarea><button type="submit" class="button">Review expenses →</button></div><p class="setup-hint">Add one expense per line. You’ll confirm the amount, date and payer before saving.</p><h3>Invitations</h3>${invites.length?invites.map(i=>`<div class="welcome-row"><span>${esc(i.phone_e164)}</span><small>${i.accepted_at?'Joined':'Awaiting acceptance'}</small></div>`).join(''):'<p class="setup-hint">No invitations for this space yet.</p>'}<h3>Recent expenses</h3>${expenses.length?expenses.map(e=>`<div class="welcome-row"><span>${esc(e.merchant||e.category)}<small>${esc(e.expense_date)} · ${esc(e.status)}</small></span><b>₹${(e.amount_minor/100).toLocaleString('en-IN')}</b></div>`).join(''):'<p class="setup-hint">Your first expenses will appear here.</p>'}<button type="button" class="setup-back" id="new-space">+ Create another space</button>`);
 document.querySelector('.auth > p').textContent='Your space is ready. Start with a few recent expenses.';
 const currentBudget=snapshot.budget;const budgets=currentBudget?[currentBudget]:[];
 const today=new Date();const todayKey=[today.getFullYear(),String(today.getMonth()+1).padStart(2,'0'),String(today.getDate()).padStart(2,'0')].join('-');
 const budget=budgets.find(b=>{if(b.frequency==='lifetime')return true;const end=new Date(b.month+'T12:00:00');if(b.frequency==='weekly')end.setDate(end.getDate()+7);else end.setMonth(end.getMonth()+1);return b.month<=todayKey&&today<end});
 const card=document.createElement('section');card.className='welcome-budget';card.setAttribute('aria-label','Current budget');card.dataset.budget=JSON.stringify(budget||{});
 if(budget){
  const end=new Date(budget.month+'T12:00:00');if(budget.frequency==='weekly')end.setDate(end.getDate()+6);else if(budget.frequency==='monthly'){end.setMonth(end.getMonth()+1);end.setDate(0)}
  const endKey=[end.getFullYear(),String(end.getMonth()+1).padStart(2,'0'),String(end.getDate()).padStart(2,'0')].join('-');
  const spent=Number(snapshot.spent_minor),limit=Number(budget.amount_minor),remaining=limit-spent;
  const format=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:budget.currency,minimumFractionDigits:Number(n)%100?2:0,maximumFractionDigits:2}).format(n/100);
  const displayDate=value=>new Date(value+'T12:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'});
  card.innerHTML=`<div class="budget-label">${budget.frequency==='lifetime'?'Total budget':budget.frequency==='weekly'?'Weekly budget':'Monthly budget'} <span>${budget.frequency==='lifetime'?'For this space':budget.frequency==='weekly'?'Monday–Sunday':'Calendar month'}</span></div><strong>${format(limit)}</strong><p>${budget.frequency==='lifetime'?'All approved space expenses':displayDate(budget.month)+' – '+displayDate(endKey)}</p><div class="progress"><i style="width:${limit?Math.min(100,spent/limit*100):0}%"></i></div><div class="budget-totals"><span>${format(spent)} spent</span><span>${format(Math.abs(remaining))} ${remaining<0?'over budget':'remaining'}</span></div><small>Approved shared expenses only. Pending entries are excluded.</small>`;
 }else card.innerHTML='<div class="budget-label">Your budget</div><p>No budget set for the current period.</p>';
 document.querySelector('.welcome-space').after(card);
 const form=document.querySelector('#account-form'),composer=document.querySelector('.expense-composer'),label=document.querySelector('label[for="first-expenses"]'),hint=composer.nextElementSibling;
 label.textContent='Tell me what you spent';form.prepend(label,composer,hint);
 document.querySelector('.auth h1').textContent='What did you spend?';
 document.querySelector('.auth > p').textContent=space.name+' · Add a few recent expenses to get started.';
 document.querySelector('#first-expenses').placeholder='Spent 850 on groceries yesterday and 240 on a cab today…';
 hint.textContent='Write naturally. Add several expenses at once, then review before saving.';
 const suggestions=document.createElement('div');suggestions.className='expense-examples';
 for(const example of ['Coffee 120 today','Groceries 850 yesterday','Lunch 300 and cab 240']){const b=document.createElement('button');b.type='button';b.textContent=example;b.onclick=()=>{document.querySelector('#first-expenses').value=example;document.querySelector('#first-expenses').focus()};suggestions.append(b)}hint.after(suggestions);
 const createSpace=()=>{spaceCreationOnly=true;onboardingDraft={name:profile?.[0]?.display_name||'',space:'',kind:'',purpose:'everyday',goal:'Understand where money goes',startDate:'',endDate:'',invites:[]};budgetDraft={frequency:'monthly',amount:''};onboarding(2)};
 document.querySelector('#new-space').onclick=()=>createSpace();
 document.querySelector('#workspace-nav')?.remove();
 const displayName=profile[0]?.display_name||'there';
 document.querySelector('#space-switcher')?.remove();
 const switcher=document.createElement('button');switcher.type='button';switcher.id='space-switcher';switcher.innerHTML=`<span class="space-emblem">${spaceIcon(space.kind)}</span><span class="space-context"><small><img class="paisapulse-logo" src="assets/paisapulse-logo-indigo.png" width="2172" height="724" alt="PaisaPulse"></small><span>${esc(space.name)}</span></span>${glyph('chevron')}`;switcher.setAttribute('aria-label','Switch space: '+space.name);switcher.setAttribute('aria-haspopup','dialog');document.querySelector('.auth>.brand').after(switcher);
 switcher.onclick=()=>{
  const dialog=document.createElement('dialog');dialog.className='space-dialog space-sheet';dialog.setAttribute('aria-labelledby','space-sheet-title');dialog.innerHTML=`<div class="sheet-handle" aria-hidden="true"></div><div class="space-dialog-head"><h2 id="space-sheet-title">Your spaces</h2><button type="button" aria-label="Close">×</button></div><p>Choose where you’re tracking expenses.</p><div class="space-options"></div><div class="space-sheet-actions"><button type="button" id="manage-space-choice">${spaceIcon(space.kind)}<span>Manage this space</span>${glyph('arrow')}</button><button type="button" id="create-space-choice">${glyph('plus')}<span>Create a space</span>${glyph('arrow')}</button><button type="button" id="join-space-choice">${glyph('team')}<span>Invitations</span><small>${myInvites.length||''}</small>${glyph('chevron')}</button></div><section class="space-invitations" hidden aria-label="Pending invitations"></section><p role="status" id="space-status"></p>`;
  for(const entry of spaces){const selected=entry.id===space.id,button=document.createElement('button');button.type='button';button.className='space-option';if(selected)button.setAttribute('aria-current','true');button.innerHTML=`<span class="space-emblem">${spaceIcon(entry.kind)}</span><span class="space-option-copy"><b>${esc(entry.name)}</b><small>${esc(entry.purpose||spaceKind(entry.kind))}${selected?' · Current space':''}</small></span><span class="space-selection">${selected?glyph('check'):''}</span>`;button.onclick=async()=>{dialog.close();if(selected)return;localStorage.setItem('pcActiveSpace',entry.id);try{await landing()}catch(e){alert(e.message)}};dialog.querySelector('.space-options').append(button)}
  dialog.querySelector('[aria-label=Close]').onclick=()=>{dialog.close();dialog.remove()};dialog.querySelector('#create-space-choice').onclick=()=>{dialog.close();dialog.remove();document.querySelector('#workspace-nav')?.remove();createSpace()};
  dialog.querySelector('#manage-space-choice').onclick=()=>{dialog.close();workflows.spaceSettings()};
  const invitationList=dialog.querySelector('.space-invitations');
  invitationList.innerHTML=myInvites.length?myInvites.map(i=>`<div class="space-invitation"><b>${esc(i.space_name)}</b><small>Invited as ${esc(i.role)}</small><div><button type="button" class="chip" data-invite="${i.id}" data-accept="true">Join</button><button type="button" class="chip" data-invite="${i.id}" data-accept="false">Decline</button></div></div>`).join(''):'<p>No pending invitations for your mobile number.</p>';
  const inviteToggle=dialog.querySelector('#join-space-choice');inviteToggle.setAttribute('aria-expanded','false');inviteToggle.onclick=()=>{invitationList.hidden=!invitationList.hidden;inviteToggle.setAttribute('aria-expanded',String(!invitationList.hidden))};
  invitationList.querySelectorAll('[data-invite]').forEach(button=>button.onclick=async()=>{button.disabled=true;try{const id=await api('/rest/v1/rpc/respond_invitation',{invitation_id:button.dataset.invite,accept:button.dataset.accept==='true'});if(button.dataset.accept==='true')localStorage.setItem('pcActiveSpace',id);dialog.close();await landing()}catch(error){dialog.querySelector('#space-status').textContent=error.message;button.disabled=false}});
  document.body.append(dialog);dialog.showModal();dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.addEventListener('click',event=>{if(event.target!==dialog)return;const bounds=dialog.getBoundingClientRect();if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom)dialog.close()});
 };
 const overview=document.createElement('section');overview.className='restored-overview';
 const pending=expenses.filter(e=>e.status==='pending');
 pending.length=Number(snapshot.pending_count);
 const formatMoney=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:Number(n)%100?2:0,maximumFractionDigits:2}).format(n/100);
 overview.innerHTML=`<form class="home-ai-composer" aria-label="Message Tara"><div class="home-assistant"><img src="assets/tara-avatar.jpg" width="40" height="40" alt="Tara, your AI assistant"><div><span>Tara · PaisaPulse AI</span><label for="home-ai-message">Hi ${esc(displayName.split(' ')[0])}, what did you spend?</label></div></div><textarea id="home-ai-message" rows="2" maxlength="4000" aria-label="Message Tara" placeholder="Type here… e.g. groceries 850"></textarea><div class="home-ai-toolbar"><button type="button" class="home-receipt">${glyph('receipt')}<span>Add receipt</span></button><button type="submit" class="home-ai-send" data-open="chat" aria-label="Send to Tara" disabled>${glyph('arrow')}</button></div></form><div class="overview-budget"></div>${pending.length?`<div class="quick-actions"><button type="button" data-open="approvals">${pending.length} expense${pending.length===1?'':'s'} to review ${glyph('arrow')}</button></div>`:''}<div class="section-header"><h2>Recent spending</h2><button type="button" class="overview-link" data-open="activity">View all</button></div><div class="list-card">${expenses.length?expenses.slice(0,3).map(e=>`<div class="expense-row"><div class="icon-circle">${glyph(e.category==='Travel'?'travel':e.category==='Groceries'?'bag':'receipt')}</div><div><div class="expense-name">${esc(e.merchant||e.category)}</div><div class="expense-meta">${esc(e.category)} · ${esc(new Date(e.expense_date+'T12:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short'}))}</div></div><div class="amount">${formatMoney(e.amount_minor)}<small>${esc(e.status)}</small></div></div>`).join(''):'<p class="empty-note">Add your first expense to start tracking.</p>'}</div><div class="section-header" style="margin-top:24px"><h2>Settle up</h2></div><div class="settlement"><b>No settlement recorded yet</b><p>Your shared payments will appear here.</p></div>`;
 const budgetClone=card.cloneNode(true);budgetClone.classList.add('month-card');overview.querySelector('.overview-budget').append(budgetClone);if(budget){budgetClone.querySelector('.budget-label').firstChild.textContent=budget.frequency==='weekly'?'This week’s spending':'This month’s spending';budgetClone.querySelector('strong').textContent=formatMoney(Number(snapshot.spent_minor));budgetClone.querySelector('.budget-totals>span').textContent='Budget '+formatMoney(Number(budget.amount_minor))}
 const fundPanel=document.createElement('section');fundPanel.className='shared-fund-panel';fundPanel.innerHTML=`<div><b>Shared fund</b><small>Money available to spend</small></div><strong>${formatMoney(fundBalance)}</strong>`;
 if(people.some(p=>p.user_id===session.user.id&&['owner','admin'].includes(p.role))){const add=document.createElement('button');add.type='button';add.className='overview-link';add.textContent='Record funds';add.onclick=()=>{const requestKey=crypto.randomUUID();const dialog=document.createElement('dialog');dialog.className='space-dialog';dialog.innerHTML='<form><h2>Record shared funds</h2><p>Record money already added to this space. This does not transfer money.</p><label>Amount (₹)</label><input name="amount" type="number" min="0.01" step="0.01" required><label>Note</label><input name="note" placeholder="e.g. December household fund" required><p role="alert"></p><button type="submit" class="button">Record funds</button><button type="button" class="setup-back">Cancel</button></form>';dialog.querySelector('[type=button]').onclick=()=>{dialog.close();dialog.remove()};dialog.querySelector('form').onsubmit=async e=>{e.preventDefault();const b=dialog.querySelector('[type=submit]');b.disabled=true;try{const data=new FormData(e.target);await api('/rest/v1/rpc/record_money_once',{target_entity:space.id,batch_key:requestKey,action:'record_funds',target_user:null,amount_minor:Math.round(Number(data.get('amount'))*100),note:data.get('note')});dialog.close();dialog.remove();await landing()}catch(err){dialog.querySelector('[role=alert]').textContent=err.message;b.disabled=false}};document.body.append(dialog);dialog.showModal()};fundPanel.append(add)}
 overview.querySelector('.list-card').after(fundPanel);
 const memberList=document.createElement('section');memberList.className='space-members';memberList.innerHTML='<h3>Members</h3>'+people.map(p=>`<div class="welcome-row"><b>${esc(p.display_name)}${p.user_id===session.user.id?' (you)':''}</b><small>${esc(p.role)}</small></div>`).join('');form.append(memberList);
 form.before(overview);
 const navigation=document.createElement('nav');navigation.id='workspace-nav';navigation.setAttribute('aria-label','Main navigation');navigation.innerHTML=`<button type="button" data-view="home"><span>${glyph('house')}</span>Home</button><button type="button" data-view="activity"><span>${glyph('clock')}</span>Activity</button><button type="button" data-view="chat" class="nav-add" aria-label="Chat with Tara"><span>✦</span><small>Tara AI</small></button><button type="button" data-view="approvals"><span>${glyph('check')}</span>Approvals</button><button type="button" data-view="people"><span>${glyph('team')}</span>People</button>`;
 document.querySelector('#app').append(navigation);
 const setView=view=>{const surface=document.querySelector('.auth');surface.classList.toggle('chat-active',view==='chat');surface.classList.toggle('dashboard-view',view!=='chat');surface.classList.toggle('activity-view',view==='activity');surface.querySelector('h1').textContent=view==='chat'?'Expense assistant':view==='activity'?'Your activity':'Your money, at a glance.';surface.querySelector(':scope > p').textContent=view==='chat'?'Tell me what you spent.':space.name;for(const b of navigation.children)b.setAttribute('aria-current',b.dataset.view===view?'page':'false');if(view==='chat')document.querySelector('#first-expenses').focus();else if(view==='activity')document.querySelector('.welcome-row')?.scrollIntoView({behavior:'smooth'});else window.scrollTo({top:0,behavior:'smooth'})};
 const workflows=window.PaisaWorkflows.mount({api,space,people,user:session.user,refresh:landing,overview,card,esc,money:formatMoney,base});
 const topbar=document.createElement('header');topbar.className='workspace-topbar';const brand=document.querySelector('.auth>.brand');brand.before(topbar);brand.remove();
 const accountMenu=document.createElement('details');accountMenu.className='account-menu';accountMenu.innerHTML=`<summary aria-label="Your account"><span class="profile-initials">${esc(displayName.split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join('').toUpperCase())}</span>${glyph('chevron')}</summary><div class="account-menu-panel"><p>${esc(displayName)}</p></div>`;
 const accountButton=document.querySelector('.account-link'),signoutButton=document.querySelector('#account-signout');accountButton.setAttribute('aria-label','Account settings');signoutButton.setAttribute('aria-label','Sign out');accountMenu.querySelector('div').append(accountButton,signoutButton);for(const button of [accountButton,signoutButton])button.addEventListener('click',()=>accountMenu.open=false);topbar.append(switcher,accountMenu);
 accountMenu.addEventListener('focusout',()=>{requestAnimationFrame(()=>{if(!accountMenu.contains(document.activeElement))accountMenu.open=false})});
 const baseSetView=setView;
 const openView=view=>{if(view!=='home')window.pcHomeVoiceDestroy?.();if(view==='home'&&window.pcRefreshNeeded){window.pcRefreshNeeded=false;landing('home').catch(e=>alert(e.message));return}baseSetView(view);const surface=document.querySelector('.auth');surface.dataset.view=view;overview.hidden=view!=='home';if(view==='home'){surface.querySelector('h1').textContent='';surface.querySelector(':scope > p').textContent=''}if(view==='approvals'){surface.querySelector('h1').textContent='Review expenses';surface.querySelector(':scope > p').textContent='Pending expenses awaiting approval.'}if(view==='people'){surface.querySelector('h1').textContent='Your people';surface.querySelector(':scope > p').textContent=space.name}workflows.show(view);window.scrollTo({top:0})};
 window.pcNativeBackDestroy?.();
 const nativeBack=event=>{const view=document.querySelector('.auth')?.dataset.view;if(view&&view!=='home'&&view!=='chat'){event.preventDefault();openView('home')}};
 window.addEventListener('paisa-back',nativeBack);
 window.pcNativeBackDestroy=()=>window.removeEventListener('paisa-back',nativeBack);
 navigation.querySelectorAll('button').forEach(button=>button.onclick=()=>openView(button.dataset.view));overview.querySelectorAll('[data-open]').forEach(button=>button.onclick=()=>openView(button.dataset.open));window.pcHome=()=>openView('home');
 const viewer=people.some(p=>p.user_id===session.user.id&&p.role==='viewer');
 if(viewer)overview.querySelector('[data-open=chat]').disabled=true;
 openView(preferredView||(expenses.length||viewer?'home':'chat'));
 if(expenses.length)setView('home');
 if(expenses.length){
  const heading=document.querySelector('.auth h1');heading.textContent='Your spending, together.';
  const quick=document.createElement('div');quick.className='quick-actions restored-actions';quick.innerHTML='<button type="button" data-action="chat"><span>✦</span>Add by chat</button><button type="button" data-action="activity"><span>◴</span>View activity</button><button type="button" data-action="people"><span>♙</span>Your people</button>';
  card.after(quick);
  quick.querySelector('[data-action=chat]').onclick=()=>setView('chat');quick.querySelector('[data-action=activity]').onclick=()=>setView('activity');quick.querySelector('[data-action=people]').onclick=()=>{const headings=[...document.querySelectorAll('h3')];headings.find(h=>h.textContent==='Invitations')?.scrollIntoView({behavior:'smooth'})};
 }
 const chatUserId=session.user.id;
 const chat=await window.PaisaChat.mount({api,base,key,space,people,user:session.user,form,composer,money:formatMoney,openExpense:workflows.expenseDetail,home:()=>window.pcHome(),getAccessToken:()=>session?.access_token,isCurrentUser:()=>session?.user?.id===chatUserId});
 window.pcChatFlush=chat.flush;window.pcChatDestroy=chat.destroy;window.pcChatReveal=chat.reveal;
 navigation.querySelector('[data-view=chat]').onclick=()=>{openView('chat');chat.reveal()};
 const homeInput=overview.querySelector('#home-ai-message'),homeSend=overview.querySelector('.home-ai-send'),homeReceipt=overview.querySelector('.home-receipt');
 homeInput.disabled=viewer;homeReceipt.disabled=viewer;homeSend.onclick=null;
 overview.querySelector('.home-ai-composer').addEventListener('click',event=>{if(!viewer&&!event.target.closest('button,textarea'))homeInput.focus()});
 let homeVoiceBusy=false;homeInput.oninput=()=>{homeSend.disabled=viewer||homeVoiceBusy||!homeInput.value.trim();homeInput.style.height='auto';homeInput.style.height=Math.min(100,Math.max(64,homeInput.scrollHeight))+'px'};
 homeInput.onkeydown=event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();if(!homeSend.disabled)homeInput.form.requestSubmit()}};
 overview.querySelector('.home-ai-composer').onsubmit=event=>{event.preventDefault();const text=homeInput.value.trim();if(viewer||homeVoiceBusy||!text)return;homeInput.value='';homeSend.disabled=true;openView('chat');chat.reveal();chat.submitText(text)};
 homeReceipt.onclick=()=>{if(viewer)return;openView('chat');chat.reveal();document.querySelector('#receipt-input').click()};
 const homeMic=document.createElement('button');homeMic.type='button';homeMic.className='home-voice';homeMic.disabled=viewer;homeSend.before(homeMic);
 const homeInline=document.createElement('div');homeInline.className='home-inline-input';homeInput.before(homeInline);homeInline.append(homeReceipt,homeInput,homeMic,homeSend);overview.querySelector('.home-ai-toolbar').remove();homeReceipt.setAttribute('aria-label','Attach a receipt');homeReceipt.innerHTML=window.PaisaIcons.attach;homeSend.innerHTML=window.PaisaIcons.send;homeInput.placeholder='Message Tara · shared with this space';
 const homeVoiceStatus=document.createElement('p');homeVoiceStatus.className='voice-status';overview.querySelector('.home-ai-composer').append(homeVoiceStatus);
 const homeVoice=window.PaisaVoice.mount({button:homeMic,input:homeInput,status:homeVoiceStatus,transcribe:audio=>api('/functions/v1/expense-intake',{entityId:space.id,...audio}),isCurrent:()=>session?.user?.id===chatUserId&&document.body.contains(homeInput)&&document.querySelector('.auth')?.dataset.view==='home',onBusy:value=>{homeVoiceBusy=value;homeSend.disabled=viewer||value||!homeInput.value.trim();homeReceipt.disabled=viewer||value}});window.pcHomeVoiceDestroy=homeVoice.destroy;

 window.pcRefreshNeeded=false;
 window.pcHome=()=>landing('home').catch(error=>alert(error.message));
 navigation.querySelector('[data-view=home]').onclick=window.pcHome;
 action=chat.submit;
 window.pcNotificationsDestroy=notifications.mount({topbar,api,space,glyph,account:chatUserId,open:openPendingNotification,
  isCurrent:()=>!signingOut&&session?.user?.id===chatUserId&&topbar.isConnected
 });
 window.pcReceiptShareDestroy=window.PaisaReceiptShare?.mount({
  userId:chatUserId,
  spaceId:space.id,
  async writableSpaces(){
   const membership=await api('/rest/v1/entity_members?select=entity_id,role&user_id=eq.'+encodeURIComponent(chatUserId),null,'GET');
   const ids=new Set(membership.filter(entry=>entry.role!=='viewer').map(entry=>entry.entity_id));
   return spaces.filter(entry=>ids.has(entry.id));
  },
  async switchSpace(id){
   if(session?.user?.id!==chatUserId)throw Error('Sign in again to continue.');
   const previous=localStorage.getItem('pcActiveSpace');
   localStorage.setItem('pcActiveSpace',id);
   try{await landing('chat')}
   catch(error){if(previous)localStorage.setItem('pcActiveSpace',previous);throw error}
  },
  openChat:()=>{openView('chat');chat.reveal()},
  attach:file=>chat.attachReceipt(file,{shared:true})
 });
 if(targetSpace&&notifications.isPending(target)&&session?.user?.id===chatUserId){
  try{
   const resolved=await api('/rest/v1/rpc/resolve_space_notification_target',{
    space_id:space.id,target_kind:target.kind,item_id:target.id
   });
   if(!notifications.isPending(target)||session?.user?.id!==chatUserId||signingOut)return;
   notifications.clear(target);
   if(!resolved){notifications.unavailable();return}
   if(target.notice)api('/rest/v1/rpc/read_space_notification',{notification:target.notice}).catch(()=>{});
   if(target.kind==='message'){
    openView('chat');
    await chat.openLinkedPost(target.id);
   }else{
    openView(target.kind==='approval'&&resolved==='pending'?'approvals':'activity');
    const opened=await workflows.expenseDetail(target.id);
    if(!opened)notifications.unavailable();
   }
  }catch{
   notifications.clear(target);
   notifications.unavailable();
  }
 }
};
let landingRequest=null;
landing=function(preferredView){if(landingRequest)return landingRequest;const root=document.querySelector('#app');root.classList.add('is-hydrating');root.setAttribute('aria-busy','true');landingRequest=renderLanding(preferredView).finally(()=>{root.classList.remove('is-hydrating');root.removeAttribute('aria-busy');landingRequest=null;requestAnimationFrame(()=>root.querySelector('.chat-active #first-expenses')?.focus({preventScroll:true}))});return landingRequest};
async function openPendingNotification(){
 if(!session||signingOut)return;
 try{
  await landingRequest;
  if(session&&!signingOut&&notifications.pending())await landing();
 }catch{notifications.unavailable()}
}
notifications.bindNative(openPendingNotification);
session?landing().catch(error=>{page('Let’s reconnect.',`<p>${esc(error.message)}</p><button type="submit" class="button">Try again</button><button type="button" class="setup-back" id="retry-signin">Back to sign in</button>`);action=landing;document.querySelector('#retry-signin').onclick=signout}):signin();
})();
