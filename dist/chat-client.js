(()=>{
const clone=value=>JSON.parse(JSON.stringify(value));
const expenseContext=d=>({merchant_name:d.merchantName||null,subcategory:d.subcategory||null,note:d.note||null,receipt:d.receipt||null,line_items:d.lineItems||[]});
async function receiptPayload(blob){
 let source=blob;
 if(blob.size>300000)try{const bitmap=await createImageBitmap(blob),scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();const smaller=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.88));if(smaller&&smaller.size<blob.size)source=smaller}catch{/* Use the original on browsers without image decoding support. */}
 const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(source)});
 return {imageBase64:String(data).split(',')[1],mimeType:source.type||'image/jpeg'};
}
const icon=(path)=>`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
window.PaisaChat={async mount({api,base,key,space,people,user,form,composer,money,openExpense,home,isCurrentUser,getAccessToken}){
 const rpc=(name,args)=>api('/rest/v1/rpc/'+name,args);
 const remote=(await api(`/rest/v1/chat_sessions?entity_id=eq.${space.id}&user_id=eq.${user.id}`,null,'GET'))[0];
 const cacheKey='pc-chat:'+space.id+':'+user.id;let local=null;try{local=JSON.parse(sessionStorage.getItem(cacheKey)||'null')}catch{}
 const saved=local&&(!remote||local.updated_at>remote.updated_at)?local:remote;
 const state={messages:saved?.messages||[],drafts:saved?.drafts||[],metadata:saved?.metadata||{}};
 state.messages=state.messages.filter(m=>!(m.role==='assistant'&&!m.kind&&/^Hi .+ — what did you spend\? Send a note or attach a receipt\.$/.test(m.text)));
 state.metadata.batchKey||=crypto.randomUUID();
 let active=true,busy=false,queue=Promise.resolve(),timer,rawReceipt=null,lastRetry=null,voiceControl,voiceBusy=false,scrollFrame,followLatest=true;
 const canWrite=people.some(p=>p.user_id===user.id&&p.role!=='viewer');
 const admin=people.some(p=>p.user_id===user.id&&['owner','admin'].includes(p.role));
 const surface=document.querySelector('.auth');
 surface.querySelector('.restored-chat-head')?.remove();
 const header=document.createElement('header');header.className='restored-chat-head modern-chat-head';
 header.innerHTML='<button type="button" class="chat-back" aria-label="Back to home">'+icon('m15 18-6-6 6-6')+'</button><span class="tara-avatar"><img src="assets/tara-avatar.jpg" width="32" height="32" alt="Tara, your AI assistant"></span><div><h2>Tara <span class="assistant-label">PaisaPulse AI</span></h2><small></small></div><span class="chat-save-state" role="status"></span>';
 header.querySelector('button').onclick=()=>{input.blur();home()};header.querySelector('small').textContent='Private chat · '+space.name;surface.prepend(header);
 const sync=header.querySelector('.chat-save-state');
 const thread=document.createElement('div');thread.className='conversation modern-conversation';thread.setAttribute('role','log');thread.setAttribute('aria-label','Expense conversation');thread.setAttribute('aria-live','polite');
 composer.className='expense-composer modern-composer';composer.innerHTML='<textarea id="first-expenses" name="message" rows="1" maxlength="4000" spellcheck="true" autocapitalize="sentences" aria-label="Message Tara" placeholder="Tell Tara what you spent…"></textarea><div class="composer-toolbar"><div class="composer-tools"></div><small class="composer-context"></small><button type="submit" class="chat-send" aria-label="Send message">'+icon('m12 19 0-14m-5 5 5-5 5 5')+'</button></div>';
 const input=composer.querySelector('textarea'),sendButton=composer.querySelector('[type=submit]'),tools=composer.querySelector('.composer-tools'),context=composer.querySelector('.composer-context');sendButton.innerHTML=window.PaisaIcons.send;
 const viewport=window.visualViewport,app=surface.closest('#app');let viewportFrame;
 const syncViewport=()=>{if(!active)return;app.style.setProperty('--pc-chat-height',(viewport?.height||window.innerHeight)+'px');cancelAnimationFrame(viewportFrame);if(followLatest)viewportFrame=requestAnimationFrame(()=>{if(active)thread.scrollTop=thread.scrollHeight})};
 viewport?.addEventListener('resize',syncViewport);window.addEventListener('resize',syncViewport);syncViewport();
 const attachment=document.createElement('div');attachment.className='chat-attachment';attachment.hidden=true;
 composer.prepend(attachment);
 const attach=document.createElement('button');attach.type='button';attach.className='composer-tool';attach.setAttribute('aria-label','Attach a receipt');attach.innerHTML=window.PaisaIcons.attach;tools.append(attach);
 const newReply=document.createElement('button');newReply.type='button';newReply.className='new-reply';newReply.textContent='New reply ↓';newReply.hidden=true;
 const footer=document.createElement('div');footer.className='chat-footnote';footer.textContent='Shared with your space only after you confirm payment.';
 form.replaceChildren(thread,newReply,composer,footer);
 const dateLabel=value=>{if(!value)return'Today';const today=new Date().toLocaleDateString('en-CA');if(value===today)return'Today';return new Date(value+'T12:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short'})};
 const person=id=>people.find(p=>p.user_id===id);
 const nativeBack=event=>{if(!active)return;event.preventDefault();input.blur();home()};window.addEventListener('paisa-back',nativeBack);
 const validPayer=value=>value&&person(value.userId)&&['member','advance','shared_fund'].includes(value.source);
 const preferredPayer=()=>{if(validPayer(state.metadata.defaultPayer))return state.metadata.defaultPayer;if(space.kind==='personal')return{userId:user.id,source:'member'};return null};
 function saveState(){clearTimeout(timer);if(!isCurrentUser())return Promise.resolve();const snapshot={entity_id:space.id,user_id:user.id,messages:clone(state.messages.slice(-80)),drafts:clone(state.drafts),metadata:clone(state.metadata),updated_at:new Date().toISOString()};try{sessionStorage.setItem(cacheKey,JSON.stringify(snapshot))}catch{}sync.textContent='Saving chat';queue=queue.catch(()=>{}).then(async()=>{if(!isCurrentUser())return;await api('/rest/v1/chat_sessions?on_conflict=entity_id,user_id',snapshot);if(active)sync.textContent='Chat saved'}).catch(error=>{if(active){sync.textContent='Not synced';sync.title=error.message}});return queue}
 function message(text,kind='text',extra={}){const entry={id:crypto.randomUUID(),role:'assistant',kind,text,...extra};state.messages.push(entry);state.messages=state.messages.slice(-80);render();saveState();return entry}
 function userMessage(text){followLatest=true;return message(text,'text',{role:'user'})}
 function actionButton(label,fn,style='reply-action'){const button=document.createElement('button');button.type='button';button.className=style;button.textContent=label;button.disabled=busy||voiceBusy;button.onclick=async()=>{if(busy||voiceBusy)return;try{await fn()}catch(error){message(error.message,'error')}};return button}
 function appendChoices(node,options){const choices=document.createElement('div');choices.className='conversation-choices';for(const [label,fn]of options)choices.append(actionButton(label,fn));node.append(choices)}
 function render(){
  if(!active)return;const nearBottom=followLatest||thread.scrollHeight-thread.clientHeight-thread.scrollTop<100;const previous=thread.scrollTop;
  thread.replaceChildren();
  if(!state.messages.length){const intro=document.createElement('section');intro.className='chat-empty';intro.innerHTML='<img class="tara-welcome-avatar" src="assets/tara-avatar.jpg" width="72" height="72" alt="Tara, your AI assistant"><h3>Hi, I’m Tara.</h3><p>Tell me what you spent, say it out loud, or send a receipt.</p>';appendChoices(intro,['Groceries','Internet bill','Taxi'].map(text=>[text,()=>send(text)]));thread.append(intro)}
  for(const entry of state.messages){const row=document.createElement('article');row.className='conversation-message '+(entry.role==='user'?'user':'assistant')+' message-'+(entry.kind||'text');row.dataset.messageId=entry.id;const text=document.createElement('div');text.className='message-copy';text.textContent=entry.text;row.append(text);
   if(entry.kind==='draft'&&entry.id===state.metadata.activePrompt&&state.drafts.length){
    if(state.metadata.editingId){appendChoices(row,[['Confirm correction',correctSaved],['Keep original',()=>discard('Kept the saved expense unchanged.')]]);}
    else{
     const payer=document.createElement('div');payer.className='conversation-choices payer-choices';
     const preferred=preferredPayer();if(preferred){const label=preferred.source==='shared_fund'?'Save · Shared fund':'Save · '+(preferred.userId===user.id?'Me':person(preferred.userId)?.display_name||'Member');payer.append(actionButton(label,()=>saveExpenses(preferred)))}
     for(const p of people){const balance=Number(state.metadata.advances?.[p.user_id]||0),candidate={userId:p.user_id,source:balance>0?'advance':'member'};if(preferred&&preferred.userId===candidate.userId&&preferred.source===candidate.source)continue;const label=(p.user_id===user.id?'Me':p.display_name)+(balance>0?' · advance':'');payer.append(actionButton(label,()=>saveExpenses(candidate)))}
     payer.append(actionButton('Shared fund',()=>saveExpenses({userId:user.id,source:'shared_fund'})));row.append(payer);
     const edit=document.createElement('div');edit.className='draft-tools';edit.append(actionButton('Change details',()=>{message('Tell me what to change — for example, “actually 900” or “yesterday”.');input.focus()}),actionButton('Discard',discard));row.append(edit);
    }
   }
   if(entry.kind==='duplicate'&&entry.id===state.metadata.activePrompt){appendChoices(row,[['Keep separate',()=>{state.drafts.forEach(d=>d.duplicateOf=null);presentDraft()}],['Skip duplicates',()=>{state.drafts=state.drafts.filter(d=>!d.duplicateOf);if(state.drafts.length)presentDraft();else discard('Skipped the duplicates. Nothing was added.')}]]);}
   if(entry.kind==='saved'){const ids=entry.expenseIds||[];const choices=[['View expense',()=>openExpense(ids[0])]];if(ids.some(id=>state.metadata.lastSavedIds?.includes(id)))choices.push(['Undo',askUndo]);appendChoices(row,choices)}
   if(entry.kind==='undo'&&entry.id===state.metadata.activePrompt)appendChoices(row,[['Undo entry',undo],['Keep it',()=>{state.metadata.activePrompt=null;message('Kept your expense.')}]]);
   if(entry.kind==='recurrence'&&!entry.resolved)appendChoices(row,[[`Mark ${entry.frequency}`,()=>setRecurrence(entry,true)],['One-off',()=>setRecurrence(entry,false)]]);
   if(entry.kind==='resume'&&entry.id===state.metadata.activePrompt)appendChoices(row,[['Continue draft',presentDraft],['Discard',discard]]);
   if(entry.kind==='money_person'&&!entry.resolved)appendChoices(row,people.map(p=>[p.display_name,()=>{entry.resolved=true;stageMoney({...entry.command,targetUser:p.user_id})}]));
   if(entry.kind==='money_confirm'&&!entry.resolved)appendChoices(row,[['Confirm record',()=>recordMoney(entry)],['Cancel',()=>{entry.resolved=true;state.metadata.moneyDraft=null;message('Cancelled. No money record was changed.')}]]);
   if(entry.kind==='error'&&entry.id===state.messages.at(-1)?.id&&lastRetry)appendChoices(row,[['Try again',()=>lastRetry()],['Edit message',()=>input.focus()]]);
   thread.append(row);
  }
  if(busy){const thinking=document.createElement('div');thinking.className='assistant-thinking';thinking.setAttribute('role','status');thinking.innerHTML='<span></span><span></span><span></span><small>Working on it</small>';thread.append(thinking)}
  sendButton.disabled=busy||voiceBusy||!canWrite||(!input.value.trim()&&!state.metadata.receiptId);if(voiceControl&&!voiceBusy)voiceButton.disabled=busy||!canWrite;attach.disabled=busy||voiceBusy||!canWrite;input.disabled=!canWrite;
  if(!canWrite)context.textContent='Read-only access';else if(busy)context.textContent='Understanding your message…';else if(state.metadata.editingId)context.textContent='Confirm the correction above';else if(state.drafts.some(d=>!Number(d.amount)))context.textContent='Waiting for amount';else if(state.drafts.length)context.textContent='Type who paid, or choose above';else context.textContent='Enter to send · Shift + Enter for a new line';
  input.placeholder=state.metadata.editingId?'Anything else to change?':state.drafts.some(d=>!Number(d.amount))?'How much was it?':state.drafts.length?'Who paid?':'Message Tara…';
  cancelAnimationFrame(scrollFrame);
  if(nearBottom){followLatest=true;scrollFrame=requestAnimationFrame(()=>{if(active)thread.scrollTop=thread.scrollHeight});newReply.hidden=true}else{thread.scrollTop=previous;newReply.hidden=false}
  const receiptName=state.metadata.receiptName;attachment.hidden=!state.metadata.receiptId;if(!attachment.hidden){attachment.replaceChildren();const label=document.createElement('span');label.textContent=receiptName||'Receipt attached';attachment.append(label,actionButton('×',()=>{rawReceipt=null;delete state.metadata.receiptId;delete state.metadata.receiptName;delete state.metadata.reviewSharedReceipt;render();saveState()},'remove-attachment'))}
 }
 thread.onscroll=()=>{followLatest=thread.scrollHeight-thread.clientHeight-thread.scrollTop<100;if(followLatest)newReply.hidden=true};newReply.onclick=()=>{followLatest=true;thread.scrollTop=thread.scrollHeight;newReply.hidden=true};
 input.value=state.metadata.composer||'';input.oninput=()=>{input.style.height='auto';input.style.height=Math.min(124,Math.max(44,input.scrollHeight))+'px';state.metadata.composer=input.value;sendButton.disabled=busy||voiceBusy||!canWrite||(!input.value.trim()&&!state.metadata.receiptId);clearTimeout(timer);timer=setTimeout(saveState,500)};
 input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit()}};
 function setBusy(value){busy=value;render()}
 function discard(text='Discarded. What would you like to add instead?'){state.drafts=[];state.metadata.batchKey=crypto.randomUUID();for(const key of ['activePrompt','editingId','payer','receiptId','receiptName','reviewSharedReceipt','moneyDraft'])delete state.metadata[key];for(const e of state.messages)if(['money_confirm','money_person'].includes(e.kind))e.resolved=true;message(typeof text==='string'?text:'Discarded. Nothing was saved.');input.focus()}
 async function presentDraft(){
  state.metadata.activePrompt=null;
  const missing=state.drafts.find(d=>!Number(d.amount));
  if(missing){state.metadata.activePrompt=null;message(`How much did you spend on ${missing.merchant}?`);return}
  if(state.drafts.some(d=>d.currency&&d.currency!=='INR')){message('This space records INR. Tell me the converted amount in INR before I save it.');return}
  const advanceRows=await rpc('member_advance_balances',{target_entity:space.id});state.metadata.advances={};advanceRows.forEach(e=>state.metadata.advances[e.user_id]=Number(e.balance_minor));
  let detail=state.drafts.map(d=>{const parts=window.PaisaReceiptParts(Math.round(Number(d.amount)*100),d.category,{line_items:d.lineItems});let text=`${money(Math.round(Number(d.amount)*100))} for ${d.merchant} · ${parts.length>1?'Mixed receipt':d.category}${d.subcategory&&d.subcategory.toLowerCase()!==d.category.toLowerCase()?' / '+d.subcategory:''} · ${dateLabel(d.date)}`;if(parts.length>1)text+='\n'+parts.map(p=>p.category+' '+money(p.amount_minor)).join(' · ');if(d.lineItems?.length>1)text+='\n'+d.lineItems.slice(0,6).map(item=>`${item.name}${item.amount!==null?' '+money(Math.round(item.amount*100)):''}${item.category?' ('+item.category+')':''}`).join(' · ')+(d.lineItems.length>6?` · +${d.lineItems.length-6} more items`:'');if(parts.length>1&&d.lineItems.reduce((sum,i)=>sum+Math.round(Number(i.amount)*100),0)!==Math.round(Number(d.amount)*100))text+='\nBill adjustments shared proportionally across categories.';if(d.note)text+='\n'+d.note;return text}).join('\n');
  if(state.metadata.editingId&&state.metadata.editingPayment){const p=state.metadata.editingPayment;detail+='\nPaid by '+(p.userId===user.id?'you':person(p.userId)?.display_name||'member')+' · '+({member:'out of pocket',shared_fund:'shared funds',advance:'member advance'}[p.source]||p.source)}
  const duplicate=state.drafts.some(d=>d.duplicateOf)&&!state.metadata.editingId;
  const preferred=preferredPayer();const payerText=preferred?(preferred.source==='shared_fund'?'Paid from shared funds.':`Paid by ${preferred.userId===user.id?'you':person(preferred.userId)?.display_name||'a member'}.`):'Who paid?';
  const prompt=message(duplicate?`This looks like something already recorded:\n${detail}\nShould I keep it as a separate expense?`:state.metadata.editingId?`Change the saved expense to:\n${detail}`:`${detail}\n${payerText}`,duplicate?'duplicate':'draft');state.metadata.activePrompt=prompt.id;render();saveState();
 }
 async function setRecurrence(entry,yes){if(!isCurrentUser())return;setBusy(true);try{await rpc('confirm_expense_recurrence',{expense_id:entry.expenseId,frequency:yes?entry.frequency:null});entry.resolved=true;message(yes?`Marked ${entry.frequency}. I’ll show a reminder when it’s due; future expenses still need confirmation.`:'Marked as a one-off.')}catch(e){message(e.message,'error')}finally{setBusy(false)}}
 function stageMoney(command){
  for(const entry of state.messages)if(['money_confirm','money_person'].includes(entry.kind))entry.resolved=true;
  state.metadata.moneyDraft=command;
  if(!Number(command.amount)){message('What amount should I record?');return}
  if(command.action!=='record_funds'&&!command.targetUser){message('Which member is this advance for?','money_person',{command});return}
  const value=money(Math.round(command.amount*100));const text=command.action==='record_funds'?`Record ${value} already added to shared funds?`:command.action==='give_advance'?`Record ${value} moved from shared funds to ${person(command.targetUser)?.display_name}’s advance?`:`Record ${value} returned from ${person(command.targetUser)?.display_name}’s advance to shared funds?`;
  message(text+' This records the movement; it won’t transfer money between bank accounts.','money_confirm',{command});
 }
 function moneyCommand(text){
  let command=state.metadata.moneyDraft;
  if(command&&/^₹?\s*\d[\d,]*(?:\.\d{1,2})?$/.test(text)){stageMoney({...command,amount:Number(text.replace(/[₹,\s]/g,''))});return true}
  const funds=/^(?:i )?(?:add|added|top up|deposit)\s+(?:₹?[\d,.]+\s+)?(?:to (?:the )?)?shared funds?\b/i.test(text)||/^record (?:shared )?funds?(?:\s+\d|$)/i.test(text);
  const advance=/^(?:i )?(?:give|gave|return|returned|record (?:an? )?advance)\b/i.test(text)&&/\badvance\b/i.test(text);
  if(!funds&&!advance)return false;
  if(!admin){message('Only a space admin can record funds or advances.');return true}
  if(/-\s*\d/.test(text)){message('Please use a positive amount.');return true}
  const amount=text.match(/(?:₹|rs\.?\s*)?(\d[\d,]*(?:\.\d{1,2})?)/i);
  const p=people.find(p=>text.toLowerCase().includes(p.display_name.toLowerCase()));
  stageMoney({action:funds?'record_funds':/return/i.test(text)?'return_advance':'give_advance',targetUser:p?.user_id||null,amount:amount?Number(amount[1].replaceAll(',','')):null,note:text,batchKey:crypto.randomUUID()});return true;
 }
 async function recordMoney(entry){if(entry.resolved)return;setBusy(true);lastRetry=()=>recordMoney(entry);try{const c=entry.command;await rpc('record_money_once',{target_entity:space.id,batch_key:c.batchKey,action:c.action,target_user:c.targetUser||null,amount_minor:Math.round(c.amount*100),note:c.note});entry.resolved=true;state.metadata.moneyDraft=null;window.pcRefreshNeeded=true;lastRetry=null;message('Recorded '+money(Math.round(c.amount*100))+'. The fund and advance balances are updated.');if(state.drafts.length)await presentDraft()}catch(e){message(e.message,'error')}finally{setBusy(false)}}
 function askUndo(){if(!state.metadata.lastSavedIds?.length){message('There isn’t a recent expense to undo.');return}const entry=message('Undo the last saved entry? It will stay in the audit history and be excluded from spending.','undo');state.metadata.activePrompt=entry.id;render();saveState()}
 async function undo(){setBusy(true);try{await rpc('undo_expense_batch',{expense_ids:state.metadata.lastSavedIds});window.pcRefreshNeeded=true;if(state.metadata.editingId){state.drafts=[];state.metadata.editingId=null;}state.metadata.lastSavedIds=[];state.metadata.activePrompt=null;message('Undone. Your spending and any fund balance have been updated.');}catch(e){message(e.message,'error')}finally{setBusy(false)}}
 async function correctSaved(){if(!state.drafts[0])return;setBusy(true);lastRetry=correctSaved;try{const d=state.drafts[0];const id=await rpc('correct_expense_context',{expense_id:state.metadata.editingId,batch_key:state.metadata.batchKey,description:d.merchant,amount_minor:Math.round(Number(d.amount)*100),expense_date:d.date,category:d.category||'Other',payer_user:state.metadata.editingPayment?.userId||user.id,payment_source:state.metadata.editingPayment?.source||'member',details:expenseContext(d)});window.pcRefreshNeeded=true;state.metadata.lastSavedIds=[id];state.drafts=[];state.metadata.editingId=null;state.metadata.activePrompt=null;state.metadata.batchKey=crypto.randomUUID();lastRetry=null;message('Corrected. The original remains in history and your totals are updated.','saved',{expenseIds:[id]});}catch(e){message(e.message,'error')}finally{setBusy(false)}}
 async function saveExpenses(payer){
  if(!active||!isCurrentUser()||busy)return;setBusy(true);lastRetry=()=>saveExpenses(payer);state.metadata.payer=payer;
  try{const rows=state.drafts.filter(d=>!d.duplicateOf).map(d=>{if(!Number.isFinite(Number(d.amount))||Number(d.amount)<=0)throw Error('Please enter a positive amount.');return{merchant:d.merchant,amount_minor:Math.round(Number(d.amount)*100),currency:d.currency||'INR',category:d.category||'Other',expense_date:d.date,payer_user_id:payer.userId,payment_source:payer.source,intake_suggestions:expenseContext(d)}});
   if(!rows.length){discard('Those expenses were already recorded, so I haven’t added them again.');return}
   const result=await rpc('submit_with_receipt',{target_entity:space.id,batch_key:state.metadata.batchKey,items:rows,receipt_id:state.metadata.receiptId||null});
   const suggestions=state.drafts.filter(d=>d.recurrence&&!d.duplicateOf);window.pcRefreshNeeded=true;state.metadata.lastSavedIds=result.map(e=>e.id);state.drafts=[];state.metadata.activePrompt=null;state.metadata.payer=null;if(payer.source!=='shared_fund')state.metadata.defaultPayer={userId:payer.userId,source:payer.source};state.metadata.batchKey=crypto.randomUUID();delete state.metadata.receiptId;delete state.metadata.receiptName;delete state.metadata.reviewSharedReceipt;rawReceipt=null;lastRetry=null;
   const total=result.reduce((n,e)=>n+Number(e.amount_minor),0),payerName=payer.userId===user.id?'You':person(payer.userId)?.display_name||'Member';
   message(`Saved ${money(total)}${result.length>1?' across '+result.length+' expenses':''}. ${payer.source==='shared_fund'?'Paid from shared funds.':payer.source==='advance'?payerName+' paid from their advance.':payerName+' paid.'}\n${result.every(e=>e.status==='approved')?'Approved and included in your spending.':'Sent to an admin for approval.'}`,'saved',{expenseIds:result.map(e=>e.id)});
   for(const d of suggestions){const expense=result.find(e=>e.merchant===d.merchant);if(expense)message(`${d.merchant} may repeat ${d.recurrence}. Save a reminder?`,'recurrence',{expenseId:expense.id,frequency:d.recurrence})}
   saveState();
  }catch(e){const hint=/advance balance/i.test(e.message)?' Say “'+(payer.userId===user.id?'I paid out of pocket':person(payer.userId)?.display_name+' paid out of pocket')+'” to use personal money, or record an advance top-up.':/shared funds/i.test(e.message)?' An admin can add funds here by typing “add 1000 to shared fund”.':'';message(e.message+hint+' Your draft is still here.','error')}finally{setBusy(false)}
 }
 function payerFromText(text){const normalized=text.trim().toLowerCase().replace(/[.!]$/,'');if(/^(shared funds?|from (?:the )?shared funds?|paid from (?:the )?shared funds?)$/.test(normalized))return{userId:user.id,source:'shared_fund'};let p;if(/^(me|i paid|i did|my money|paid by me)$/.test(normalized))p=person(user.id);else p=people.find(p=>[p.display_name.toLowerCase(),p.display_name.toLowerCase()+' paid','paid by '+p.display_name.toLowerCase()].includes(normalized));if(!p)return null;return{userId:p.user_id,source:Number(state.metadata.advances?.[p.user_id]||0)>0?'advance':'member'}}
 async function send(text=input.value){
  text=String(text||'').trim();if(!active||busy||voiceBusy||!isCurrentUser()||(!text&&!state.metadata.receiptId))return;
  if(!canWrite){message('Your role is view-only. Ask an admin if you need to add expenses.');return}
  voiceStatus.textContent='';input.focus({preventScroll:true});input.value='';input.style.height='';state.metadata.composer='';userMessage(text||'Receipt attached');
  if(/^cancel$/i.test(text)&&state.metadata.moneyDraft){state.metadata.moneyDraft=null;for(const e of state.messages)if(['money_confirm','money_person'].includes(e.kind))e.resolved=true;message('Cancelled the money record. Your expense draft is unchanged.');if(state.drafts.length)await presentDraft();return}
  if(/^(cancel|discard|start over)$/i.test(text)){discard();return}
  if(/^(undo|undo last|undo last expense|undo that)$/i.test(text)){askUndo();return}
  if(/^(hi|hello|hey|thanks|thank you|okay|ok)[!.]?$/i.test(text)){message(state.drafts.length?'Your draft is still here. Tell me the missing detail, or say “discard”.':'You can add another expense, ask about spending, or attach a receipt.');return}
  if(moneyCommand(text))return;
  if(state.drafts.length&&!state.drafts.some(d=>!Number(d.amount))&&!state.metadata.editingId){const payer=payerFromText(text);if(payer){await saveExpenses(payer);return}}
  setBusy(true);lastRetry=()=>send(text);
  try{
   if(!state.drafts.length&&state.metadata.lastSavedIds?.length&&/^(actually|correct|change|update|it was|make (?:it|that))\b/i.test(text)){
    if(state.metadata.lastSavedIds.length!==1){message('There are several expenses in that entry. Open the one you want to correct from Activity.');return}
    const id=state.metadata.lastSavedIds[0];const rows=await api('/rest/v1/expenses?id=eq.'+id,null,'GET');const row=rows[0];if(!row)throw Error('That expense is no longer available.');if(!admin&&row.status!=='pending')throw Error('An admin needs to correct an approved expense. You can open it from Activity.');
    state.metadata.editingId=id;state.metadata.editingPayment={userId:row.payer_user_id,source:row.payment_source};state.metadata.batchKey=crypto.randomUUID();state.drafts=[{merchant:row.merchant,amount:row.amount_minor/100,currency:row.currency,date:row.expense_date,category:row.category,merchantName:row.intake_suggestions?.merchant_name,subcategory:row.intake_suggestions?.subcategory,note:row.intake_suggestions?.note,receipt:row.intake_suggestions?.receipt,lineItems:row.intake_suggestions?.line_items||[]}];
   }
   let image=rawReceipt;
   if(state.metadata.receiptId&&!image&&!state.drafts.length){const assets=await api('/rest/v1/receipt_assets?id=eq.'+state.metadata.receiptId,null,'GET');if(assets[0]){const signed=await api('/storage/v1/object/sign/receipts/'+assets[0].storage_path,{expiresIn:60});const r=await fetch(base+'/storage/v1'+(signed.signedURL||signed.signedUrl));const blob=await r.blob();image=await receiptPayload(blob)}}
   const result=await api('/functions/v1/expense-intake',{entityId:space.id,today:new Date().toLocaleDateString('en-CA'),message:text,drafts:state.drafts,analysis:state.metadata.analysis||null,...image});
   if(!active||!isCurrentUser())return;
   if(result.analysis)state.metadata.analysis=result.analysis;
   if(result.reply&&!result.expenses?.length){message(result.reply);saveState();lastRetry=null;return}
   if(!result.expenses?.length){message(result.nextQuestion||'What did you spend on? You can start with “groceries” or attach a receipt.');lastRetry=null;return}
   if(result.draftAction==='replace'&&!state.metadata.editingId){state.metadata.payer=null;state.metadata.batchKey=crypto.randomUUID()}
   state.drafts=result.expenses.map(e=>({merchant:e.merchant||e.category||'Expense',merchantName:e.merchantName||null,subcategory:e.subcategory||null,note:e.note||null,receipt:e.receipt||null,lineItems:e.lineItems||[],amount:e.amount,currency:e.currency||'INR',date:e.expenseDate||e.date||new Date().toLocaleDateString('en-CA'),category:e.category||'Other',duplicateOf:state.metadata.editingId?null:e.duplicateOf,recurrence:e.recurrence}));
   if(result.payerUserId){let source=result.paymentSource;if(!source){const entries=await rpc('member_advance_balances',{target_entity:space.id});source=Number(entries.find(e=>e.user_id===result.payerUserId)?.balance_minor||0)>0?'advance':'member'}const payer={userId:result.payerUserId,source};if(state.metadata.editingId)state.metadata.editingPayment=payer;else state.metadata.payer=payer}
   if(!state.metadata.payer&&!state.metadata.editingId&&space.kind==='personal')state.metadata.payer=preferredPayer();
   rawReceipt=null;lastRetry=null;saveState();
   const complete=state.drafts.every(d=>Number(d.amount)>0&&!d.duplicateOf&&d.currency==='INR');
   if(complete&&state.metadata.payer&&!state.metadata.editingId&&!state.metadata.reviewSharedReceipt){const payer=state.metadata.payer;setBusy(false);await saveExpenses(payer)}else await presentDraft();
  }catch(e){message(e.message,'error')}finally{setBusy(false)}
 }
 composer.addEventListener('click',event=>{if(canWrite&&!event.target.closest('button,textarea'))input.focus()});
 form.onsubmit=e=>{e.preventDefault();send()};
 attach.onclick=()=>document.querySelector('#receipt-input').click();
 async function attachReceipt(file,{shared=false}={}){
  if(!active||!isCurrentUser()||!canWrite||busy||voiceBusy)throw Error('Tara is busy or you cannot add expenses to this Space.');
  if(shared&&(state.drafts.length||state.metadata.receiptId||state.metadata.moneyDraft||input.value.trim())){
   throw Error('This Space already has an unfinished draft. Cancel this picker and finish your draft, then share the photo again.');
  }
  if(!file.size||file.size>5*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type)){
   throw Error('Choose a JPG, PNG or WebP receipt smaller than 5 MB.');
  }
  setBusy(true);
  try{
   const image=await receiptPayload(file);
   if(!active||!isCurrentUser())throw Error('This chat changed. Choose a Space again.');
   const path=space.id+'/'+user.id+'/'+crypto.randomUUID();
   const response=await fetch(base+'/storage/v1/object/receipts/'+path,{
    method:'POST',headers:{apikey:key,Authorization:'Bearer '+getAccessToken(),'content-type':file.type},
    body:file,signal:AbortSignal.timeout(20000)
   });
   if(!response.ok)throw Error('Receipt upload failed. Please try again.');
   const assets=await api('/rest/v1/receipt_assets',{entity_id:space.id,storage_path:path,content_type:file.type,byte_size:file.size,created_by:user.id});
   if(!active||!isCurrentUser())throw Error('This chat changed. Choose a Space again.');
   state.metadata.receiptId=assets[0].id;
   state.metadata.receiptName=file.name;
   state.metadata.reviewSharedReceipt=shared;
   rawReceipt=image;
   if(shared)message('Receipt attached. Tap Send to read it, then review the expense before saving.');
   saveState();
  }finally{setBusy(false)}
 }
 document.querySelector('#receipt-input').onchange=async event=>{
  const file=event.target.files[0];
  event.target.value='';
  if(!file)return;
  try{await attachReceipt(file)}catch(error){message(error.message,'error')}
 };
 const voiceButton=document.createElement('button');voiceButton.type='button';voiceButton.className='composer-tool chat-voice';voiceButton.disabled=!canWrite;tools.append(voiceButton);
 const voiceStatus=document.createElement('p');voiceStatus.className='voice-status';composer.append(voiceStatus);
 voiceControl=window.PaisaVoice.mount({button:voiceButton,input,status:voiceStatus,transcribe:audio=>api('/functions/v1/expense-intake',{entityId:space.id,...audio}),isCurrent:()=>active&&isCurrentUser(),onBusy:value=>{voiceBusy=value;render()}});
 composer.insertBefore(attach,input);composer.append(voiceButton,sendButton,voiceStatus);composer.querySelector('.composer-toolbar').remove();input.placeholder='Message Tara…';
 if(state.drafts.length){const entry={id:crypto.randomUUID(),kind:'resume',role:'assistant',text:'Your unfinished expense is saved. Pick up where you left off.'};state.messages.push(entry);state.metadata.activePrompt=entry.id}
 else if(state.messages.at(-1)?.role==='user'){const previous=state.messages.at(-1).text;lastRetry=()=>send(previous);state.messages.push({id:crypto.randomUUID(),kind:'error',role:'assistant',text:'Your last message wasn’t finished. You can retry it without starting over.'})}
 else if(state.messages.at(-1)?.kind==='error'){const previous=[...state.messages].reverse().find(m=>m.role==='user');if(previous)lastRetry=()=>send(previous.text)}
 render();
 return{attachReceipt,submit:()=>send(),submitText:text=>send(text),flush:saveState,reveal:()=>{followLatest=true;syncViewport();render()},destroy:()=>{active=false;clearTimeout(timer);cancelAnimationFrame(scrollFrame);cancelAnimationFrame(viewportFrame);viewport?.removeEventListener('resize',syncViewport);window.removeEventListener('resize',syncViewport);window.removeEventListener('paisa-back',nativeBack);voiceControl?.destroy()}};
}};
})();
