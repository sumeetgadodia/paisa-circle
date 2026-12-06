(()=>{
const base=window.PAISA_CONFIG.supabaseUrl,key=window.PAISA_CONFIG.publishableKey;
let session=null,phone='';try{session=JSON.parse(localStorage.getItem('pcSession')||'null');if(!session?.access_token||!session?.user?.id)session=null}catch{localStorage.removeItem('pcSession')}
const esc=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let refreshing=null;
async function refreshSession(){if(!session?.refresh_token)return; if(!refreshing)refreshing=(async()=>{const r=await fetch(base+'/auth/v1/token?grant_type=refresh_token',{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:session.refresh_token}),signal:AbortSignal.timeout(15000)});const data=await r.json();if(!r.ok){session=null;localStorage.removeItem('pcSession');throw Error('Your session expired. Please sign in again.')}session=data;localStorage.setItem('pcSession',JSON.stringify(data))})().finally(()=>refreshing=null);return refreshing}
async function api(path,body,method='POST',retry=true){
 if(session&& !path.startsWith('/auth/')){const expiry=JSON.parse(atob(session.access_token.split('.')[1].replaceAll('-','+').replaceAll('_','/'))).exp;if(expiry*1000<Date.now()+60000)await refreshSession()}
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
 try{const r=await fetch(base+path,{method,signal:controller.signal,headers:{apikey:key,'Content-Type':'application/json',Authorization:'Bearer '+(session?.access_token||key),Prefer:path.includes('chat_sessions')?'return=representation,resolution=merge-duplicates':'return=representation'},...(body?{body:JSON.stringify(body)}:{})});const text=await r.text();const data=text?JSON.parse(text):null;if(r.status===401&&session&&retry&&!path.startsWith('/auth/')){await refreshSession();return originalApi(path,body,method,false)}if(!r.ok)throw Error(data?.msg||data?.message||data?.error_description||data?.error||'Request failed');return data}
 catch(e){if(e.name==='AbortError')throw Error('This is taking too long. Your message is still here — please retry.');throw e}finally{clearTimeout(timer)}
}
function page(title,content){document.querySelector('#app').innerHTML=`<section class="auth"><div class="brand">PaisaCircle</div><h1>${title}</h1><p>Every expense, in one clear place.</p><form id="account-form" class="auth-card">${content}<p id="account-error" role="alert" style="color:#bd4a43"></p></form></section>`;document.querySelector('#account-form').onsubmit=async e=>{e.preventDefault();const b=e.target.querySelector('button[type=submit]');if(b)b.disabled=true;try{await action(new FormData(e.target))}catch(err){document.querySelector('#account-error').textContent=err.message}finally{if(b)b.disabled=false}}}
async function signout(){
 const button=document.querySelector('#account-signout');
 if(button){button.disabled=true;button.textContent='Signing out…'}
 try{await fetch(base+'/auth/v1/logout',{method:'POST',headers:{apikey:key,Authorization:'Bearer '+session.access_token}})}catch{/* Clear this device even when the local server is unreachable. */}
 localStorage.removeItem('pcSession');
 localStorage.removeItem('pcOnboarded');
 session=null;phone='';signin();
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
function signin(){page('Track spending.<br>Build better habits.',`<label>Mobile number</label><input name="phone" type="tel" placeholder="+91 9876543210" required><button class="button" type="submit">Continue</button>`);action=async f=>{phone=f.get('phone').replace(/\s/g,'');if(!/^\+[1-9]\d{7,14}$/.test(phone))throw Error('Include your country code, for example +91.');password()}}
function password(){page('Your account',`<p>${esc(phone)}</p><label>Password</label><input name="password" type="password" minlength="8" autocomplete="current-password" required><label><input style="width:auto" name="signup" type="checkbox"> I’m new — create my account</label><button type="submit" class="button">Continue</button>`);action=async f=>{const signup=f.has('signup');const data=await api(signup?'/auth/v1/signup':'/auth/v1/token?grant_type=password',{phone,password:f.get('password')});if(!data.access_token)throw Error('Account needs phone verification before sign-in.');session=data;localStorage.setItem('pcSession',JSON.stringify(data));await landing()}}
let landing;
let onboarding;
let onboardingDraft={name:'',space:'',kind:'personal',goal:'Understand where money goes',invites:''};
onboarding=function(step=1){
 const d=onboardingDraft;
 const titles=['Let’s start with you.','What are you tracking?','Name your space.','What’s your main goal?','Bring your people.'];
 const subtitles=['A name makes your space feel like yours.','Choose the type of spending you want to track.','Pick a name you’ll easily recognize.','Choose what matters most to you.','Invite people to share this space. You can also do this later.'];
 const options=(values,selected)=>values.map(([v,label])=>`<option value="${v}" ${v===selected?'selected':''}>${label}</option>`).join('');
 const fields=step===1?`<label for="setup-name">Your name</label><input id="setup-name" name="name" autocomplete="name" value="${esc(d.name)}" placeholder="What should we call you?" required maxlength="80">`:step===2?`<label for="setup-kind">Tracking space</label><select id="setup-kind" name="kind">${options([['personal','Personal expenses'],['household','Household & family'],['company','Company expenses'],['team','Team, trip or project']],d.kind)}</select>`:step===3?`<label for="setup-space">Space name</label><input id="setup-space" name="space" value="${esc(d.space)}" placeholder="e.g. My expenses or Home" required maxlength="120">`:step===4?`<label for="setup-goal">Your main goal</label><select id="setup-goal" name="goal">${options(['Understand where money goes','Stay within a budget','Track shared spending','Manage business expenses'].map(x=>[x,x]),d.goal)}</select>`:`<label for="setup-invites">Mobile numbers <span style="font-weight:400;color:var(--muted)">(optional)</span></label><input id="setup-invites" name="invites" type="text" value="${esc(d.invites)}" placeholder="+91 9876543210"><p class="setup-hint">Include country codes. Separate multiple numbers with commas. Invitations appear when they sign in with that number.</p><div class="setup-summary"><b>${esc(d.space)}</b><br>${esc(d.goal)}</div>`;
 page(titles[step-1],`<div class="setup-progress" aria-label="Step ${step} of 5">${[1,2,3,4,5].map(n=>`<span class="${n<=step?'done':''}"></span>`).join('')}</div><p class="setup-step">STEP ${step} OF 5</p>${fields}<button class="button" type="submit">${step===5?'Create my space':'Continue →'}</button>${step>1?'<button id="setup-back" type="button" class="setup-back">← Back</button>':''}`);
 document.querySelector('.auth > p').textContent=subtitles[step-1];
 document.querySelector('.auth').classList.add('setup-flow');
 if(step===1)document.querySelector('.auth > p').textContent='Let’s get your first expense recorded.';
 if(step===2&&!d.space)d.space={personal:'My expenses',household:'Home expenses',company:'Company expenses',team:'Team expenses'}[d.kind];
 if(step===3&&!document.querySelector('#setup-space').value)document.querySelector('#setup-space').value=d.space;
 if(step===5){document.querySelector('.auth > p').textContent='Optional. You can invite people after your first expense.';document.querySelector('button[type=submit]').textContent='Create space & add an expense →'}
 const progress=document.querySelector('.setup-progress');const shownStep=step===5?6:step;
 if(progress){progress.setAttribute('aria-label',`Step ${shownStep} of 6`);progress.innerHTML=[1,2,3,4,5,6].map(n=>`<span class="${n<=shownStep?'done':''}"></span>`).join('');document.querySelector('.setup-step').textContent=`STEP ${shownStep} OF 6`}
 if(step===5){const skip=document.createElement('button');skip.type='button';skip.className='setup-back';skip.textContent='Skip for now';skip.onclick=()=>{document.querySelector('#setup-invites').value='';document.querySelector('#account-form').requestSubmit()};document.querySelector('#account-form button[type=submit]').after(skip)}
 if(step===2||step===4){
  for(const select of document.querySelectorAll('#account-form select')){
   const group=document.createElement('div');group.className='setup-choices';group.setAttribute('role','group');group.setAttribute('aria-label',select.name==='kind'?'Tracking space':'Your main goal');
   const icons={personal:'◉',household:'⌂',company:'▦',team:'♧'};
   for(const option of select.options){
    const button=document.createElement('button');button.type='button';button.className='setup-choice';button.setAttribute('aria-pressed',String(option.selected));
    button.textContent=(select.name==='kind'?icons[option.value]+'  ':'')+option.textContent;
    button.onclick=()=>{select.value=option.value;if(select.name==='kind'&&(!d.space||['My expenses','Home expenses','Company expenses','Team expenses'].includes(d.space)))d.space={personal:'My expenses',household:'Home expenses',company:'Company expenses',team:'Team expenses'}[option.value];for(const sibling of group.children)sibling.setAttribute('aria-pressed',String(sibling===button));};group.append(button);
   }
   select.hidden=true;select.after(group);
  }
 }
 const save=()=>{for(const [k,v] of new FormData(document.querySelector('#account-form')))d[k]=v.trim()};
 document.querySelector('.setup-step').textContent+= ' · '+(['About you','Your tracking','Space name','Your goal','Invite people'][step-1]);
 document.querySelector('h1').tabIndex=-1;document.querySelector('h1').focus({preventScroll:true});
 if(step===5)document.querySelector('#setup-back').textContent='← Back to budget';
 if(step>1)document.querySelector('#setup-back').onclick=()=>{save();onboarding(step===5?5:step-1)};
 action=async()=>{save();if(step<5)return onboarding(step+1);const phones=d.invites.split(',').map(x=>x.replace(/\s/g,'')).filter(Boolean);if(phones.some(x=>!/^\+[1-9]\d{7,14}$/.test(x)))throw Error('Use a country code for each mobile number, for example +919876543210.');await api('/rest/v1/profiles?id=eq.'+session.user.id,{display_name:d.name},'PATCH');await api('/rest/v1/rpc/onboard_space',{space_name:d.space,space_kind:d.kind,space_goal:d.goal,invite_phones:phones});await landing()};
};
const baseOnboarding=onboarding;
let budgetDraft={frequency:'monthly',amount:''};
onboarding=function(step=1){
 if(step!==5)return baseOnboarding(step);
 page('Set your budget.',`<p class="setup-step">BUDGET · OPTIONAL</p><label>Budget period</label><div class="setup-choices"><button type="button" class="setup-choice" id="budget-weekly" aria-pressed="${budgetDraft.frequency==='weekly'}">Weekly<br>Monday–Sunday</button><button type="button" class="setup-choice" id="budget-monthly" aria-pressed="${budgetDraft.frequency==='monthly'}">Monthly<br>1st–last day</button></div><label>Budget amount (₹)</label><input name="budget" type="number" min="1" step="1" value="${budgetDraft.amount}" placeholder="e.g. 50000"><button class="button" type="submit">Continue →</button><button class="setup-back" type="button" id="budget-skip">Skip for now</button><button class="setup-back" type="button" id="budget-back">← Back</button>`);
 document.querySelector('.auth').classList.add('setup-flow');document.querySelector('.auth > p').textContent='Give your spending a limit. You can change it later.';
 document.querySelector('.setup-step').textContent='STEP 5 OF 6 · Optional budget';
 const progress=document.createElement('div');progress.className='setup-progress';progress.setAttribute('aria-label','Step 5 of 6');progress.innerHTML=[1,2,3,4,5,6].map(n=>`<span class="${n<=5?'done':''}"></span>`).join('');document.querySelector('.setup-step').before(progress);
 for(const frequency of ['weekly','monthly'])document.querySelector('#budget-'+frequency).onclick=()=>{budgetDraft.frequency=frequency;for(const f of ['weekly','monthly'])document.querySelector('#budget-'+f).setAttribute('aria-pressed',String(f===frequency))};
 action=async f=>{budgetDraft.amount=f.get('budget');baseOnboarding(5)};
 document.querySelector('#budget-skip').onclick=()=>{budgetDraft.amount='';baseOnboarding(5)};
 document.querySelector('#budget-back').onclick=()=>baseOnboarding(4);
};
const originalApi=api;
api=async function(path,body,method='POST'){
 if(path==='/rest/v1/rpc/onboard_space'){const result=await originalApi('/rest/v1/rpc/create_space_setup',{...body,budget_amount_minor:Number(budgetDraft.amount)>0?Math.round(Number(budgetDraft.amount)*100):null,budget_frequency:budgetDraft.frequency});localStorage.setItem('pcActiveSpace',result);return result}
 const result=await originalApi(path,body,method);
 return result;
};
function expenseDate(line){const date=new Date();const iso=line.match(/\b(\d{4}-\d{2}-\d{2})\b/);if(iso){const parsed=new Date(iso[1]+'T12:00:00');if(Number.isNaN(parsed.getTime())||parsed.toISOString().slice(0,10)!==iso[1])throw Error('Invalid expense date. Use YYYY-MM-DD.');return iso[1]}const ago=line.match(/\b(\d+) days? ago\b/i);if(/day before yesterday/i.test(line))date.setDate(date.getDate()-2);else if(/yesterday/i.test(line))date.setDate(date.getDate()-1);else if(ago)date.setDate(date.getDate()-Number(ago[1]));return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')}
landing=async function(){
 const spaces=await api('/rest/v1/entities?select=*',null,'GET');
 const myInvites=await api('/rest/v1/rpc/my_invitations',{});
 if(!spaces.length&&myInvites.length){page('You’re invited.',myInvites.map(i=>`<div class="invite-option"><b>${esc(i.space_name)}</b><p>Join as ${esc(i.role)}</p><button type="button" class="chip" data-invite="${i.id}" data-accept="true">Join space</button> <button type="button" class="chip" data-invite="${i.id}" data-accept="false">Decline</button></div>`).join('')+'<button type="submit" class="button">Create my own space</button>');action=async()=>onboarding();document.querySelectorAll('[data-invite]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{const id=await api('/rest/v1/rpc/respond_invitation',{invitation_id:b.dataset.invite,accept:b.dataset.accept==='true'});if(b.dataset.accept==='true')localStorage.setItem('pcActiveSpace',id);await landing()}catch(e){document.querySelector('#account-error').textContent=e.message;b.disabled=false}});return}
 if(!spaces.length)return onboarding();
 const space=spaces.find(x=>x.id===localStorage.getItem('pcActiveSpace'))||spaces[0];
 localStorage.setItem('pcActiveSpace',space.id);
 const [people,snapshot]=await Promise.all([api('/rest/v1/rpc/space_people',{target_entity:space.id}),api('/rest/v1/rpc/space_snapshot',{target_entity:space.id})]);
 const fundBalance=Number(snapshot.fund_balance_minor);
 const invites=await api('/rest/v1/entity_invites?entity_id=eq.'+space.id+'&select=phone_e164,accepted_at',null,'GET').catch(()=>[]);
 const expenses=await api('/rest/v1/expenses?entity_id=eq.'+space.id+'&select=*&order=created_at.desc&limit=100',null,'GET');
 page(`Welcome${onboardingDraft.name?', '+esc(onboardingDraft.name):''}.`,`<div class="welcome-space"><span>${esc(space.kind)}</span><h2>${esc(space.name)}</h2><p>${esc(space.goal)}</p></div><label for="first-expenses">What have you spent recently?</label><div class="expense-composer"><textarea id="first-expenses" name="message" placeholder="Groceries ₹850 yesterday\nTaxi ₹240 today" required></textarea><button type="submit" class="button">Review expenses →</button></div><p class="setup-hint">Add one expense per line. You’ll confirm the amount, date and payer before saving.</p><h3>Invitations</h3>${invites.length?invites.map(i=>`<div class="welcome-row"><span>${esc(i.phone_e164)}</span><small>${i.accepted_at?'Joined':'Awaiting acceptance'}</small></div>`).join(''):'<p class="setup-hint">No invitations for this space yet.</p>'}<h3>Recent expenses</h3>${expenses.length?expenses.map(e=>`<div class="welcome-row"><span>${esc(e.merchant||e.category)}<small>${esc(e.expense_date)} · ${esc(e.status)}</small></span><b>₹${(e.amount_minor/100).toLocaleString('en-IN')}</b></div>`).join(''):'<p class="setup-hint">Your first expenses will appear here.</p>'}<button type="button" class="setup-back" id="new-space">+ Create another space</button>`);
 document.querySelector('.auth > p').textContent='Your space is ready. Start with a few recent expenses.';
 const currentBudget=snapshot.budget;const budgets=currentBudget?[currentBudget]:[];
 const today=new Date();const todayKey=[today.getFullYear(),String(today.getMonth()+1).padStart(2,'0'),String(today.getDate()).padStart(2,'0')].join('-');
 const budget=budgets.find(b=>{const end=new Date(b.month+'T12:00:00');if(b.frequency==='weekly')end.setDate(end.getDate()+7);else end.setMonth(end.getMonth()+1);return b.month<=todayKey&&today<end});
 const card=document.createElement('section');card.className='welcome-budget';card.setAttribute('aria-label','Current budget');
 if(budget){
  const end=new Date(budget.month+'T12:00:00');if(budget.frequency==='weekly')end.setDate(end.getDate()+6);else{end.setMonth(end.getMonth()+1);end.setDate(0)}
  const endKey=[end.getFullYear(),String(end.getMonth()+1).padStart(2,'0'),String(end.getDate()).padStart(2,'0')].join('-');
  const spent=Number(snapshot.spent_minor),limit=Number(budget.amount_minor),remaining=limit-spent;
  const format=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:budget.currency,maximumFractionDigits:0}).format(n/100);
  const displayDate=value=>new Date(value+'T12:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'});
  card.innerHTML=`<div class="budget-label">${budget.frequency==='weekly'?'Weekly':'Monthly'} budget <span>${budget.frequency==='weekly'?'Monday–Sunday':'Calendar month'}</span></div><strong>${format(limit)}</strong><p>${displayDate(budget.month)} – ${displayDate(endKey)}</p><div class="progress"><i style="width:${limit?Math.min(100,spent/limit*100):0}%"></i></div><div class="budget-totals"><span>${format(spent)} spent</span><span>${format(Math.abs(remaining))} ${remaining<0?'over budget':'remaining'}</span></div><small>Approved shared expenses only. Pending entries are excluded.</small>`;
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
 const createSpace=()=>{onboardingDraft={name:profile?.[0]?.display_name||'',space:'',kind:'personal',goal:'Understand where money goes',invites:''};budgetDraft={frequency:'monthly',amount:''};onboarding(2)};
 document.querySelector('#new-space').onclick=()=>createSpace();
 document.querySelector('#workspace-nav')?.remove();
 const profile=await api('/rest/v1/profiles?id=eq.'+session.user.id+'&select=display_name',null,'GET');
 const displayName=profile[0]?.display_name||'there';
 document.querySelector('#space-switcher')?.remove();
 const switcher=document.createElement('button');switcher.type='button';switcher.id='space-switcher';switcher.textContent=space.name+' ⌄';switcher.setAttribute('aria-label','Switch space: '+space.name);document.querySelector('.auth>.brand').after(switcher);
 switcher.onclick=()=>{
  const dialog=document.createElement('dialog');dialog.className='space-dialog';dialog.innerHTML='<div class="space-dialog-head"><h2>Your spaces</h2><button type="button" aria-label="Close">×</button></div><p>Each space has its own budget, people and expenses.</p><div class="space-options"></div><button type="button" class="button" id="create-space-choice">+ Create a space</button><button type="button" class="setup-back" id="join-space-choice">Check my invitations</button><p role="status" id="space-status"></p>';
  for(const entry of spaces){const button=document.createElement('button');button.type='button';button.className='space-option';button.setAttribute('aria-pressed',String(entry.id===space.id));button.innerHTML=`<span><b>${esc(entry.name)}</b><small>${esc(entry.kind)}</small></span><span>${entry.id===space.id?'✓':'→'}</span>`;button.onclick=async()=>{localStorage.setItem('pcActiveSpace',entry.id);dialog.close();dialog.remove();try{await landing()}catch(e){alert(e.message)}};dialog.querySelector('.space-options').append(button)}
  dialog.querySelector('[aria-label=Close]').onclick=()=>{dialog.close();dialog.remove()};dialog.querySelector('#create-space-choice').onclick=()=>{dialog.close();dialog.remove();document.querySelector('#workspace-nav')?.remove();createSpace()};
  dialog.querySelector('#join-space-choice').onclick=async e=>{e.target.disabled=true;try{const count=await api('/rest/v1/rpc/accept_my_invites',{});if(count){dialog.close();dialog.remove();await landing()}else dialog.querySelector('#space-status').textContent='No pending invitations for your mobile number.'}catch(error){dialog.querySelector('#space-status').textContent=error.message}finally{e.target.disabled=false}};
  document.body.append(dialog);dialog.showModal();dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 };
 const overview=document.createElement('section');overview.className='restored-overview';
 const pending=expenses.filter(e=>e.status==='pending');
 pending.length=Number(snapshot.pending_count);
 const formatMoney=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}).format(n/100);
 overview.innerHTML=`<div class="hero"><div class="eyebrow">${esc(today.toLocaleDateString('en-IN',{month:'long'}))} · ${esc(space.name)}</div><h1>Hello, ${esc(displayName.split(' ')[0])}.</h1><p>Your spending, budget and shared expenses — in one place.</p></div><div class="overview-budget"></div><div class="quick-actions"><button type="button" data-open="chat"><span>✦</span>Add by chat</button><button type="button" data-open="approvals"><span>✓</span>Review ${pending.length}</button><button type="button" data-open="people"><span>♙</span>Your people</button></div><div class="section-header"><h2>Recent spending</h2><button type="button" class="overview-link" data-open="activity">View all</button></div><div class="list-card">${expenses.length?expenses.slice(0,5).map(e=>`<div class="expense-row"><div class="icon-circle">${e.category==='Travel'?'🚕':e.category==='Groceries'?'🛒':'🧾'}</div><div><div class="expense-name">${esc(e.merchant||e.category)}</div><div class="expense-meta">${esc(e.category)} · ${esc(e.expense_date)}</div></div><div class="amount">${formatMoney(e.amount_minor)}<small>${esc(e.status)}</small></div></div>`).join(''):'<p class="empty-note">Add your first expense to start tracking.</p>'}</div><div class="section-header" style="margin-top:24px"><h2>Settle up</h2></div><div class="settlement"><b>No settlement recorded yet</b><p>Your shared payments will appear here.</p></div>`;
 const budgetClone=card.cloneNode(true);budgetClone.classList.add('month-card');overview.querySelector('.overview-budget').append(budgetClone);
 const fundPanel=document.createElement('section');fundPanel.className='shared-fund-panel';fundPanel.innerHTML=`<div><b>Shared fund</b><small>Money available to spend</small></div><strong>${formatMoney(fundBalance)}</strong>`;
 if(people.some(p=>p.user_id===session.user.id&&['owner','admin'].includes(p.role))){const add=document.createElement('button');add.type='button';add.className='overview-link';add.textContent='Record funds';add.onclick=()=>{const dialog=document.createElement('dialog');dialog.className='space-dialog';dialog.innerHTML='<form><h2>Record shared funds</h2><p>Record money already added to this space. This does not transfer money.</p><label>Amount (₹)</label><input name="amount" type="number" min="0.01" step="0.01" required><label>Note</label><input name="note" placeholder="e.g. December household fund" required><p role="alert"></p><button type="submit" class="button">Record funds</button><button type="button" class="setup-back">Cancel</button></form>';dialog.querySelector('[type=button]').onclick=()=>{dialog.close();dialog.remove()};dialog.querySelector('form').onsubmit=async e=>{e.preventDefault();const b=dialog.querySelector('[type=submit]');b.disabled=true;try{const data=new FormData(e.target);await api('/rest/v1/rpc/add_shared_funds',{target_entity:space.id,amount_minor:Math.round(Number(data.get('amount'))*100),note:data.get('note')});dialog.close();dialog.remove();await landing()}catch(err){dialog.querySelector('[role=alert]').textContent=err.message;b.disabled=false}};document.body.append(dialog);dialog.showModal()};fundPanel.append(add)}
 overview.querySelector('.quick-actions').after(fundPanel);
 const memberList=document.createElement('section');memberList.className='space-members';memberList.innerHTML='<h3>Members</h3>'+people.map(p=>`<div class="welcome-row"><b>${esc(p.display_name)}${p.user_id===session.user.id?' (you)':''}</b><small>${esc(p.role)}</small></div>`).join('');form.append(memberList);
 form.before(overview);
 const navigation=document.createElement('nav');navigation.id='workspace-nav';navigation.setAttribute('aria-label','Main navigation');navigation.innerHTML='<button type="button" data-view="home"><span>⌂</span>Home</button><button type="button" data-view="activity"><span>◴</span>Activity</button><button type="button" data-view="chat" class="nav-add" aria-label="Add expense"><span>＋</span></button><button type="button" data-view="approvals"><span>✓</span>Approvals</button><button type="button" data-view="people"><span>♙</span>People</button>';
 document.querySelector('#app').append(navigation);
 const setView=view=>{const surface=document.querySelector('.auth');surface.classList.toggle('chat-active',view==='chat');surface.classList.toggle('dashboard-view',view!=='chat');surface.classList.toggle('activity-view',view==='activity');surface.querySelector('h1').textContent=view==='chat'?'Expense assistant':view==='activity'?'Your activity':'Your money, at a glance.';surface.querySelector(':scope > p').textContent=view==='chat'?'Tell me what you spent.':space.name;for(const b of navigation.children)b.setAttribute('aria-current',b.dataset.view===view?'page':'false');if(view==='chat')document.querySelector('#first-expenses').focus();else if(view==='activity')document.querySelector('.welcome-row')?.scrollIntoView({behavior:'smooth'});else window.scrollTo({top:0,behavior:'smooth'})};
 const workflows=window.PaisaWorkflows.mount({api,space,people,user:session.user,refresh:landing,overview,card,esc,money:formatMoney,base});
 const baseSetView=setView;
 const openView=view=>{baseSetView(view);const surface=document.querySelector('.auth');surface.dataset.view=view;overview.hidden=view!=='home';if(view==='home'){surface.querySelector('h1').textContent='';surface.querySelector(':scope > p').textContent=''}if(view==='approvals'){surface.querySelector('h1').textContent='Review expenses';surface.querySelector(':scope > p').textContent='Pending expenses awaiting approval.'}if(view==='people'){surface.querySelector('h1').textContent='Your people';surface.querySelector(':scope > p').textContent=space.name}workflows.show(view);window.scrollTo({top:0})};
 navigation.querySelectorAll('button').forEach(button=>button.onclick=()=>openView(button.dataset.view));overview.querySelectorAll('[data-open]').forEach(button=>button.onclick=()=>openView(button.dataset.open));window.pcHome=()=>openView('home');
 openView(expenses.length?'home':'chat');
 if(expenses.length)setView('home');
 if(expenses.length){
  const heading=document.querySelector('.auth h1');heading.textContent='Your spending, together.';
  const quick=document.createElement('div');quick.className='quick-actions restored-actions';quick.innerHTML='<button type="button" data-action="chat"><span>✦</span>Add by chat</button><button type="button" data-action="activity"><span>◴</span>View activity</button><button type="button" data-action="people"><span>♙</span>Your people</button>';
  card.after(quick);
  quick.querySelector('[data-action=chat]').onclick=()=>setView('chat');quick.querySelector('[data-action=activity]').onclick=()=>setView('activity');quick.querySelector('[data-action=people]').onclick=()=>{const headings=[...document.querySelectorAll('h3')];headings.find(h=>h.textContent==='Invitations')?.scrollIntoView({behavior:'smooth'})};
 }
 const storedChats=await api('/rest/v1/chat_sessions?entity_id=eq.'+space.id+'&user_id=eq.'+session.user.id,null,'GET');
 const storedChat=storedChats[0]||{messages:[],drafts:[],metadata:{}};
 let chatMessages=storedChat.messages||[],chatDrafts=storedChat.drafts||[],batchKey=storedChat.metadata?.batchKey||crypto.randomUUID(),receiptId=storedChat.metadata?.receiptId||null,resumeRequested=false;
 let saveQueue=Promise.resolve();
 const persistChat=()=>{const snapshot={entity_id:space.id,user_id:session.user.id,messages:chatMessages.slice(-80),drafts:chatDrafts,metadata:{batchKey,receiptId},updated_at:new Date().toISOString()};saveQueue=saveQueue.catch(()=>{}).then(()=>api('/rest/v1/chat_sessions?on_conflict=entity_id,user_id',snapshot)).catch(e=>{const sync=document.querySelector('#chat-sync');if(sync)sync.textContent='Draft not synced: '+e.message});return saveQueue};
 const thread=document.createElement('div');thread.className='conversation';thread.setAttribute('aria-live','polite');composer.before(thread);
 const chatHeader=document.createElement('header');chatHeader.className='restored-chat-head';chatHeader.innerHTML='<button type="button" class="back" aria-label="Back to home">‹</button><div><h2>Expense assistant</h2><small>Text & receipt intake</small></div>';document.querySelector('.auth').prepend(chatHeader);chatHeader.querySelector('button').onclick=()=>window.pcHome?.();
 const sync=document.createElement('small');sync.id='chat-sync';sync.textContent='Conversation saved to this space';chatHeader.append(sync);
 const say=(text,role='assistant',remember=true)=>{const bubble=document.createElement('div');bubble.className='conversation-message '+role;bubble.textContent=text;thread.append(bubble);if(remember&&!/^(Understanding your|Saving your)/.test(text)){chatMessages.push({role,text:String(text).slice(0,2000)});persistChat()}requestAnimationFrame(()=>{if(document.querySelector('.auth')?.classList.contains('chat-active'))bubble.scrollIntoView({behavior:'smooth',block:'end'})});return bubble};
 document.querySelector('#first-expenses').placeholder='Tell me what you spent…';
 const sendButton=document.querySelector('.expense-composer button');sendButton.textContent='↑';sendButton.setAttribute('aria-label','Send message');
 const attach=document.createElement('button');attach.type='button';attach.className='chat-attach';attach.setAttribute('aria-label','Attach receipt');attach.innerHTML='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7"><path d="m8 12 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9"/><path d="m7 14 7-7"/></svg>';composer.prepend(attach);
 let receipt=null;
 attach.onclick=()=>document.querySelector('#receipt-input').click();
 document.querySelector('#receipt-input').onchange=async e=>{const file=e.target.files[0];if(!file)return;if(file.size>5*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type)){say('Choose a JPG, PNG or WebP image smaller than 5 MB.');return}attach.disabled=true;try{const path=space.id+'/'+session.user.id+'/'+crypto.randomUUID();const uploaded=await fetch(base+'/storage/v1/object/receipts/'+path,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+session.access_token,'content-type':file.type},body:file,signal:AbortSignal.timeout(20000)});if(!uploaded.ok)throw Error('Receipt upload failed. Please retry.');const assets=await api('/rest/v1/receipt_assets',{entity_id:space.id,storage_path:path,content_type:file.type,byte_size:file.size,created_by:session.user.id});receiptId=assets[0].id;receipt=await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve({imageBase64:String(reader.result).split(',')[1],mimeType:file.type});reader.readAsDataURL(file)});say('Receipt attached: '+file.name,'user');document.querySelector('#first-expenses').required=false;attach.classList.add('has-receipt');await persistChat()}catch(error){say(error.message)}finally{attach.disabled=false}};
 if(chatMessages.length){for(const message of [...chatMessages].slice(-40))say(message.text,message.role,false)}else say('Hi '+displayName.split(' ')[0]+' — what did you spend? Send a note or attach a receipt.');
 if(chatDrafts.length){const resume=say('You have an unfinished expense. Continue where you left off?');const b=document.createElement('button');b.type='button';b.className='chip';b.textContent='Continue draft';b.onclick=()=>{resumeRequested=true;document.querySelector('#first-expenses').required=false;form.requestSubmit();b.disabled=true};resume.append(b)}
 const starters=document.createElement('div');starters.className='conversation-choices starter-choices';
 for(const text of ['Groceries','Internet bill','Taxi']){const b=document.createElement('button');b.type='button';b.className='chip';b.textContent=text;b.onclick=()=>{document.querySelector('#first-expenses').value=text;form.requestSubmit()};starters.append(b)}thread.append(starters);
 action=async f=>{
  const lines=f.get('message').split('\n').map(x=>x.trim()).filter(Boolean);
  let drafts;
  starters.hidden=true;if(!resumeRequested)say(f.get('message'),'user');
  document.querySelector('.auth').classList.add('chat-active');
  thread.after(composer);
  const thinking=say('Understanding your expenses…');
 const slowNotice=setTimeout(()=>{thinking.textContent='Still working on the details. Your message is safe here.'},8000);
  const submit=document.querySelector('#account-form button[type=submit]');submit.textContent='…';
  try{if(resumeRequested){drafts=chatDrafts;resumeRequested=false}else{const extracted=await api('/functions/v1/expense-intake',{entityId:space.id,message:f.get('message'),drafts:chatDrafts,...receipt,today:expenseDate(''),existingNames:[...new Set(expenses.map(e=>e.merchant).filter(Boolean))]});if(!Array.isArray(extracted.expenses)||!extracted.expenses.length)throw Error(extracted.nextQuestion||'Please describe an expense.');drafts=extracted.expenses.map(e=>({merchant:e.merchant||e.category||'Expense',category:e.category||'Other',amount:e.amount||'',date:e.expenseDate||expenseDate(''),duplicateOf:e.duplicateOf,recurrence:e.recurrence,reason:e.reason}));}receipt=null;attach.classList.remove('has-receipt');}
  catch(error){clearTimeout(slowNotice);thinking.textContent='I couldn’t process that yet. '+error.message;submit.textContent='Retry ↑';return}
  clearTimeout(slowNotice);thinking.remove();submit.textContent='↑';document.querySelector('#first-expenses').value='';
  chatDrafts=drafts;await persistChat();
  thread.querySelectorAll('.chat-controls button,.conversation-choices button').forEach(b=>b.disabled=true);
  thread.querySelectorAll('.chat-controls').forEach(c=>{c.hidden=true});
  const incomplete=drafts.find(d=>!Number.isFinite(Number(d.amount))||Number(d.amount)<=0);
  if(incomplete){say(`How much did you spend on ${incomplete.merchant.toLowerCase()}? You can just type the amount, like 850.`);document.querySelector('#first-expenses').placeholder='Enter the amount…';document.querySelector('#first-expenses').focus();return}
  document.querySelector('#first-expenses').placeholder='Add another expense or correct these details…';
  const response=say(`Got it — ${drafts.length===1?'here’s what you spent':'you spent'}:`);
  const cards=document.createElement('div');cards.className='chat-expenses';response.append(cards);
  drafts.forEach((d,i)=>{const item=document.createElement('div');item.className='chat-expense';item.innerHTML=`<b>${esc(d.merchant)}</b><span>₹${esc(d.amount)} · ${esc(d.date)}</span>${d.recurrence?`<small>Suggested ${esc(d.recurrence)} pattern — awaiting approval</small>`:''}${d.duplicateOf?'<small>Possible duplicate. Excluded from this batch.</small>':''}<details><summary>Edit details</summary><label>Description</label><input data-field="merchant" value="${esc(d.merchant)}"><label>Amount</label><input data-field="amount" type="number" min="0.01" step="0.01" value="${esc(d.amount)}"><label>Date</label><input data-field="date" type="date" value="${esc(d.date)}"></details>`;item.querySelectorAll('input').forEach(input=>input.onchange=()=>{d[input.dataset.field]=input.value});cards.append(item)});
  drafts.forEach((d,i)=>{
   if(d.duplicateOf){const item=cards.children[i];const choice=document.createElement('button');choice.type='button';choice.className='chip';choice.textContent='It’s a separate expense';choice.onclick=()=>{d.duplicateOf=null;item.querySelector('small').textContent='You confirmed this is a separate expense.';choice.disabled=true;say('Keep this as a separate expense.','user')};item.append(choice)}
   if(!d.recurrence||d.duplicateOf||d.recurrenceConfirmed)return;
   const frequency=d.recurrence;d.recurrence=null;
   cards.children[i].querySelector('small')?.remove();
   const question=say(`${d.merchant} may repeat ${frequency}. Should I mark it that way? Only this bill will be recorded; future bills won’t be scheduled.`);
   const choices=document.createElement('div');choices.className='conversation-choices';
   for(const [label,value] of [[`Mark as ${frequency}`,frequency],['One-off',null]]){const choice=document.createElement('button');choice.type='button';choice.className='chip';choice.textContent=label;choice.onclick=()=>{d.recurrence=value;d.recurrenceConfirmed=!!value;d.reason=value?`User confirmed ${value} recurrence`:'User marked this as a one-off';persistChat();say(value?`${d.merchant} repeats ${frequency}.`:`${d.merchant} is a one-off.`,'user');choices.querySelectorAll('button').forEach(b=>b.disabled=true);say(value?'I’ll save a recurring reminder with this expense. Future bills still need confirmation.':'Understood — I’ll record just this expense.')};choices.append(choice)}
   question.append(choices);
  });
  const advances=await api('/rest/v1/member_advance_entries?entity_id=eq.'+space.id+'&select=user_id,amount_minor',null,'GET');
  const controls=document.createElement('div');controls.className='chat-controls';controls.innerHTML='<p>Who paid?</p><div class="payer-choices">'+people.map(p=>{const available=advances.filter(a=>a.user_id===p.user_id).reduce((n,a)=>n+Number(a.amount_minor),0);return `<button type="button" class="chip" data-allocation="family_budget" data-payer="${p.user_id}" data-source="${available>0?'advance':'member'}">${p.user_id===session.user.id?'Me':esc(p.display_name)}${available>0?' · advance '+formatMoney(available):''}</button>`}).join('')+`<button type="button" class="chip" data-allocation="family_budget" data-payer="${session.user.id}" data-source="shared_fund">Shared fund · ${formatMoney(fundBalance)}</button></div>`;response.append(controls);
  const cancel=document.createElement('button');cancel.type='button';cancel.className='chip';cancel.textContent='Discard this draft';cancel.onclick=()=>{chatDrafts=[];receiptId=null;batchKey=crypto.randomUUID();persistChat();response.querySelectorAll('button,input').forEach(e=>e.disabled=true);thread.querySelectorAll('.conversation-choices button').forEach(e=>e.disabled=true);say('Discarded — nothing was saved. What would you like to add instead?');document.querySelector('#first-expenses').focus()};controls.append(cancel);
  controls.querySelectorAll('[data-allocation]').forEach(button=>button.onclick=async()=>{
   cards.querySelectorAll('input').forEach(input=>input.disabled=true);
   thread.querySelectorAll('.conversation-choices button').forEach(b=>b.disabled=true);
   controls.querySelectorAll('button').forEach(b=>b.disabled=true);
   say(button.dataset.source==='shared_fund'?'Paid from the shared fund.':button.textContent+' paid.','user');
   const status=say('Saving your expenses…');
   const resetDrafts=()=>{chatDrafts=[];receiptId=null;batchKey=crypto.randomUUID();persistChat();document.querySelector('#first-expenses').placeholder='Tell me what you spent…'};
   try{const rows=drafts.filter(d=>!d.duplicateOf).map(d=>{if(!Number.isFinite(Number(d.amount))||Number(d.amount)<=0||!d.date)throw Error('Please enter a positive amount and date.');return {merchant:d.merchant,amount_minor:Math.round(Number(d.amount)*100),currency:'INR',category:d.category||'Other',expense_date:d.date,payer_user_id:button.dataset.payer,payment_source:button.dataset.source,intake_suggestions:{recurrence:d.recurrence||null,recurrence_confirmed:!!d.recurrenceConfirmed,reason:d.reason||null}}});const saved=rows.length?await api('/rest/v1/rpc/submit_with_receipt',{target_entity:space.id,batch_key:batchKey,items:rows,receipt_id:receiptId}):[];chatMessages.push({role:'assistant',text:saved.map(e=>`${e.merchant}: ${formatMoney(e.amount_minor)} · ${e.expense_date} · ${e.status}`).join('\n')});resetDrafts();status.textContent=rows.length?`Saved ${rows.length} expense${rows.length===1?'':'s'}${saved.every(e=>e.status==='approved')?' — automatically approved.':' for approval.'} Add anything else here.`:'These look like duplicates, so I haven’t added them again.';chatMessages.push({role:'assistant',text:status.textContent});await persistChat();if(rows.length)window.pcHome=()=>landing().catch(e=>say(e.message));}catch(e){status.textContent='Couldn’t save: '+e.message;cards.querySelectorAll('input').forEach(input=>input.disabled=false);controls.querySelectorAll('button').forEach(b=>b.disabled=false)}
  });
  return;
 };
};
session?landing().catch(error=>{page('Let’s reconnect.',`<p>${esc(error.message)}</p><button type="submit" class="button">Try again</button><button type="button" class="setup-back" id="retry-signin">Back to sign in</button>`);action=landing;document.querySelector('#retry-signin').onclick=signout}):signin();
})();
