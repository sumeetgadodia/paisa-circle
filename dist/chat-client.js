(()=>{
const clone=value=>JSON.parse(JSON.stringify(value));
const expenseWords=value=>value.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const expenseMatches=(merchant,query)=>(' '+expenseWords(merchant)+' ').includes(' '+expenseWords(query)+' ');
const isReceiptText=text=>/\d/.test(text)&&!/^(?:who|what|why|where|when|how|which|explain|translate|tell me|summari[sz]e)\b/i.test(text)&&(text.split(/\r?\n/).filter(line=>line.trim()).length>=3
 || !/\?\s*$/.test(text)&&/\b(?:invoice|receipt|bill total|amount paid|grand total|upi|transaction id)\b/i.test(text));
const draftHasReceipt=d=>d.lineItems?.length>1 || !!d.receipt&&Object.values(d.receipt).some(value=>value!==null&&value!==undefined&&value!=='');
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
 let active=true,syncFailed=false,busy=false,queue=Promise.resolve(),timer,rawReceipt=null,lastRetry=null,voiceControl,voiceBusy=false,scrollFrame,followLatest=true;
 const receiptLifetime=new AbortController();
 let shared;
 const openDraftDetails=new Set();
 let documentAttachment=null;
 const canSplit=people.length>1;
 const canWrite=people.some(p=>p.user_id===user.id&&p.role!=='viewer');
 const admin=people.some(p=>p.user_id===user.id&&['owner','admin'].includes(p.role));
 const surface=document.querySelector('.auth');
 surface.querySelector('.restored-chat-head')?.remove();
 const header=document.createElement('header');header.className='restored-chat-head modern-chat-head';
 header.innerHTML='<button type="button" class="chat-back" aria-label="Back to home">'+icon('m15 18-6-6 6-6')+'</button><span class="tara-avatar"><img src="assets/tara-avatar.jpg" width="32" height="32" alt="Tara, your AI assistant"></span><div><h2>Tara <span class="assistant-label">PaisaPulse AI</span></h2><small></small></div><span class="chat-save-state" role="status"></span>';
 header.querySelector('button').onclick=()=>{input.blur();home()};header.querySelector('small').textContent='Shared with '+space.name;surface.prepend(header);
 const sync=header.querySelector('.chat-save-state');
 const thread=document.createElement('div');thread.className='conversation modern-conversation';thread.setAttribute('role','log');thread.setAttribute('aria-label','Chat with Tara');thread.setAttribute('aria-live','polite');
 composer.className='expense-composer modern-composer';composer.innerHTML='<textarea id="first-expenses" name="message" rows="1" maxlength="4000" spellcheck="true" autocapitalize="sentences" aria-label="Message Tara" placeholder="Tell Tara what you spent…"></textarea><div class="composer-toolbar"><div class="composer-tools"></div><small class="composer-context"></small><button type="submit" class="chat-send" aria-label="Send message">'+icon('m12 19 0-14m-5 5 5-5 5 5')+'</button></div>';
 const input=composer.querySelector('textarea'),sendButton=composer.querySelector('[type=submit]'),tools=composer.querySelector('.composer-tools'),context=composer.querySelector('.composer-context');sendButton.innerHTML=window.PaisaIcons.send;
 const viewport=window.visualViewport,app=surface.closest('#app');let viewportFrame;
 const syncViewport=()=>{if(!active)return;app.style.setProperty('--pc-chat-height',(viewport?.height||window.innerHeight)+'px');cancelAnimationFrame(viewportFrame);if(followLatest)viewportFrame=requestAnimationFrame(()=>{if(active)thread.scrollTop=thread.scrollHeight})};
 viewport?.addEventListener('resize',syncViewport);window.addEventListener('resize',syncViewport);syncViewport();
 const attachment=document.createElement('div');attachment.className='chat-attachment';attachment.hidden=true;
 composer.prepend(attachment);
 const attach=document.createElement('button');attach.type='button';attach.className='composer-tool';attach.setAttribute('aria-label','Attach a file');attach.innerHTML=window.PaisaIcons.attach;tools.append(attach);
 const newReply=document.createElement('button');newReply.type='button';newReply.className='new-reply';newReply.textContent='New reply ↓';newReply.hidden=true;
 const footer=document.createElement('div');footer.className='chat-footnote';footer.id='tara-visibility';footer.textContent='Members can see sent messages and Tara’s shared replies. Drafts and receipt review stay private.';input.setAttribute('aria-describedby',footer.id);
 form.replaceChildren(thread,newReply,composer,footer);
 const dateLabel=value=>{if(!value)return'Today';const today=new Date().toLocaleDateString('en-CA');if(value===today)return'Today';return new Date(value+'T12:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short'})};
 const person=id=>people.find(p=>p.user_id===id);
 const nativeBack=event=>{if(!active||surface.dataset.view!=='chat')return;event.preventDefault();input.blur();home()};window.addEventListener('paisa-back',nativeBack);
 const validPayer=value=>value&&person(value.userId)&&['member','advance','shared_fund'].includes(value.source);
 const preferredPayer=()=>{if(validPayer(state.metadata.defaultPayer))return state.metadata.defaultPayer;if(space.kind==='personal')return{userId:user.id,source:'member'};return null};
 function saveState(){clearTimeout(timer);if(!isCurrentUser())return Promise.resolve();const snapshot={entity_id:space.id,user_id:user.id,messages:clone(state.messages.slice(-80)),drafts:clone(state.drafts),metadata:clone(state.metadata),updated_at:new Date().toISOString()};try{sessionStorage.setItem(cacheKey,JSON.stringify(snapshot))}catch{}sync.textContent='Saving chat';queue=queue.catch(()=>{}).then(async()=>{if(!isCurrentUser())return;await api('/rest/v1/chat_sessions?on_conflict=entity_id,user_id',snapshot);const wasUnsynced=syncFailed;syncFailed=false;if(active){sync.textContent='Chat saved';if(wasUnsynced)render();shared?.refresh()}}).catch(error=>{syncFailed=true;if(active){sync.textContent='Not synced';sync.title=error.message;render()}});return queue}
 const retrySync=()=>{if(active&&syncFailed)saveState()};
 window.addEventListener('online',retrySync);
 function message(text,kind='text',extra={}){const entry={id:crypto.randomUUID(),role:'assistant',kind,text,...extra};state.messages.push(entry);state.messages=state.messages.slice(-80);render();saveState();return entry}
 function userMessage(text,spaceVisibility='sent'){followLatest=true;return message(text,'text',{role:'user',spaceVisibility})}
 function taraReply(text,kind='text',extra={}){
  return message(text,kind,{...extra,spaceVisibility:state.metadata.receiptId||state.drafts.length&&kind==='text'?'private':'reply'});
 }
 function actionButton(label,fn,style='reply-action'){const button=document.createElement('button');button.type='button';button.className=style;button.textContent=label;button.disabled=busy||voiceBusy;button.onclick=async()=>{if(busy||voiceBusy)return;try{await fn()}catch(error){message(error.message,'error')}};return button}
 function iconAction(label,path,fn){const button=actionButton(label,fn,'reply-action chat-icon-action');button.innerHTML=icon(path);button.setAttribute('aria-label',label);button.title=label;return button}
 function appendChoices(node,options){const choices=document.createElement('div');choices.className='conversation-choices';for(const [label,fn]of options)choices.append(actionButton(label,fn));node.append(choices)}
 const suggestions=[
  ['This month’s spending','Spending summary this month'],
  ['Compare weeks','Compare my spending this week vs last week'],
  ['Daily average','Daily average spending this week'],
 ];
 const suggestionChoices=()=>suggestions.map(([label,query])=>[label,()=>send(query)]);
 let linkedPost=null;
 function render(){
  if(!active)return;const nearBottom=followLatest||thread.scrollHeight-thread.clientHeight-thread.scrollTop<100;const previous=thread.scrollTop;
  const timeline=shared?.timeline(state.messages)||state.messages.map(entry=>({entry}));
  thread.replaceChildren();
  if(linkedPost)thread.append(actionButton('Latest messages',()=>{
   linkedPost=null;followLatest=true;shared.latest();
  },'chip shared-chat-history'));
  if(shared?.more){

   const older=actionButton('Older messages',()=>shared.earlier(),'chip shared-chat-history');
   thread.append(older);
  }
  if(shared?.problem){
   const status=document.createElement('p');status.className='shared-chat-notice';status.setAttribute('role','status');
   status.textContent='Shared messages could not sync.';thread.append(status);
  }
  if(!timeline.length){const intro=document.createElement('section');intro.className='chat-empty';intro.innerHTML='<img class="tara-welcome-avatar" src="assets/tara-avatar.jpg" width="72" height="72" alt="Tara, your AI assistant"><h3>Hi, I’m Tara.</h3><p>Log an expense, attach a receipt, or ask how you’ve been spending.</p>';appendChoices(intro,suggestionChoices());thread.append(intro)}
  for(const {entry,post} of timeline){
   if(!entry){
    const row=document.createElement('article');
    row.className='conversation-message '+(post.sender_id===user.id&&post.kind==='question'?'user':'assistant');
    row.dataset.postId=post.id;
    row.append(window.PaisaSpaceChat.byline(post,user,base));
    const copy=document.createElement('div');copy.className='message-copy';
    copy.textContent=post.expense_id?post.merchant+' · '+money(post.amount_minor):post.body;
    row.append(copy);
    if(post.expense_id){
     const link=document.createElement('button');link.type='button';link.className='reply-action';
     link.textContent='View expense';
     link.onclick=async()=>{
      try{await openExpense(post.expense_id,{approvedOnly:true})}
      catch(error){sync.textContent=error.message}
     };
     const actions=document.createElement('div');actions.className='conversation-choices';actions.append(link);row.append(actions);
    }
    if(post.id===linkedPost){row.dataset.linkedPost='true';row.classList.add('notification-linked-post')}
    thread.append(row);continue;
   }
   const row=document.createElement('article');row.className='conversation-message '+(entry.role==='user'?'user':'assistant')+' message-'+(entry.kind||'text');row.dataset.messageId=entry.id;
   const privateReview=['draft','duplicate','resume','saved_review','undo','money_confirm','money_person','error'].includes(entry.kind)
    ||entry.spaceVisibility==='attachment'||post?.kind==='question'&&post.body.startsWith('Shared a receipt or document with Tara');
   if(privateReview){
    const label=document.createElement('div');label.className='shared-chat-private';label.textContent='Only you';row.append(label);
   }else if(post)row.append(window.PaisaSpaceChat.byline(post,user,base));
   const text=document.createElement('div');text.className='message-copy';text.textContent=entry.text;if(entry.kind==='insight'&&entry.insight&&window.PaisaChatResponses){
    const latest=entry.id===state.messages.at(-1)?.id&&!busy&&!voiceBusy;
    row.append(window.PaisaChatResponses.renderInsight({
     insight:entry.insight,money,
     filterCategory:latest?category=>send('Only '+category):null,
     showBreakdown:latest&&entry.insight.scope.metric!=='ranking'?()=>send('Show the breakdown'):null,
     showDaily:latest&&entry.insight.scope.metric!=='average'?()=>send('Just the average'):null,
    }));
   }else if(entry.kind==='insight'&&entry.transactions&&window.PaisaChatResponses){
    row.append(window.PaisaChatResponses.renderTransactions({transactions:entry.transactions,money,openExpense}));
   }else if(entry.kind==='insight'&&entry.budget&&window.PaisaChatResponses){
    row.append(window.PaisaChatResponses.renderBudget({budget:entry.budget,money}));
   }else if(['draft','duplicate'].includes(entry.kind)&&entry.id===state.metadata.activePrompt&&state.drafts.length&&window.PaisaChatResponses){
    row.classList.add('message-expense-review');
    row.append(window.PaisaChatResponses.renderDraft({
     drafts:state.drafts,money,dateLabel,receiptParts:window.PaisaReceiptParts,
     receipt:state.metadata.reviewReceipt||state.metadata.reviewSharedReceipt||state.drafts.some(draftHasReceipt),
     duplicate:entry.kind==='duplicate',editing:Boolean(state.metadata.editingId),openDetails:openDraftDetails,viewSaved:id=>openExpense(id),
    }));
   }else if(entry.role==='user'&&entry.text.length>280&&isReceiptText(entry.text)&&window.PaisaChatResponses){
    row.append(window.PaisaChatResponses.renderPastedReceipt(entry.text));
   }else if(entry.kind==='saved'&&entry.receiptSummary&&window.PaisaChatResponses){
    row.classList.add('message-expense-receipt');
    row.append(window.PaisaChatResponses.renderSaved({receipt:entry.receiptSummary,money,dateLabel}));
   }else row.append(text);
   if(entry.kind==='help'&&entry.id===state.messages.at(-1)?.id)appendChoices(row,suggestionChoices());
   if(entry.kind==='draft'&&entry.id===state.metadata.activePrompt&&state.drafts.length){
    if(state.metadata.editingId){appendChoices(row,[['Confirm correction',correctSaved],['Keep original',()=>discard('Kept the saved expense unchanged.')]]);}
    else{
     const payer=document.createElement('div');payer.className='conversation-choices payer-choices';
     const preferred=validPayer(state.metadata.payer)?state.metadata.payer:preferredPayer();
     if(preferred){
      payer.append(actionButton('Save expense',()=>saveExpenses(preferred),'reply-action primary-review-action'));
     }
     const choices=[];
     for(const p of people){
      const balance=Number(state.metadata.advances?.[p.user_id]||0),candidate={userId:p.user_id,source:balance>0?'advance':'member'};
      if(preferred&&preferred.userId===candidate.userId&&preferred.source===candidate.source)continue;
      const label=(p.user_id===user.id?'Me':p.display_name)+(balance>0?' · advance':'');
      choices.push([label,()=>saveExpenses(candidate)]);
     }
     if(preferred?.source!=='shared_fund')choices.push(['Shared fund',()=>saveExpenses({userId:user.id,source:'shared_fund'})]);
     if(choices.length){
      if(preferred){
       const payers=document.createElement('details');payers.className='review-other-payers';
       const summary=document.createElement('summary');
       const name=preferred.userId===user.id?'you':person(preferred.userId)?.display_name||'a member';
       const selection=preferred.source==='shared_fund'?'Shared fund':'Paid by '+name+(preferred.source==='advance'?' · advance':'');
       summary.textContent=selection;summary.setAttribute('aria-label','Change payer · '+selection);
       payers.append(summary);appendChoices(payers,choices);payer.append(payers);
      }else{
       const label=document.createElement('p');label.className='review-payer-label';label.textContent='Who paid?';row.append(label);
       for(const [name,save] of choices)payer.append(actionButton(name,save));
      }
     }
     if(canSplit&&state.drafts.length===1&&window.PaisaContributions){
      payer.append(actionButton('Multiple payers',()=>openContributions()));
     }
     row.append(payer);
     const edit=document.createElement('div');edit.className='draft-tools';
     edit.append(iconAction('Edit draft','M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L9 17l-4 1 1-4Z',()=>{message('Tell me what to change, such as “actually 900” or “yesterday”.');input.focus()}),actionButton('Discard',discard));
     row.append(edit);
    }
   }
   if(entry.kind==='duplicate'&&entry.id===state.metadata.activePrompt){appendChoices(row,[['Keep as separate expense',()=>{state.drafts.forEach(d=>d.duplicateOf=null);presentDraft()}],['Skip duplicates',()=>{state.drafts=state.drafts.filter(d=>!d.duplicateOf);if(state.drafts.length)presentDraft();else discard('Skipped the duplicates. Nothing was added.')}]]);}
   if(entry.kind==='saved_review'&&entry.id===state.metadata.activePrompt){
    appendChoices(row,entry.choices.map(({id,label})=>[label,()=>openExpense(id)]));
   }
   if(entry.kind==='saved'&&entry.expenseIds?.length){
    const actions=document.createElement('div');actions.className='conversation-choices saved-actions';
    actions.append(iconAction('View expense','M4 7h16M4 12h16M4 17h10',()=>openExpense(entry.expenseIds[0])));
    if(admin||!entry.receiptSummary?.approved)actions.append(iconAction('Edit expense','M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L9 17l-4 1 1-4Z',()=>openExpense(entry.expenseIds[0],{edit:true})));
    if(entry.expenseIds.some(id=>state.metadata.lastSavedIds?.includes(id)))actions.append(iconAction('Undo expense','M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-2',askUndo));
    const savedHeader=row.querySelector('.tara-saved-header');
    if(savedHeader)savedHeader.append(actions);else row.append(actions);
   }
   if(entry.kind==='undo'&&entry.id===state.metadata.activePrompt)appendChoices(row,[['Undo entry',undo],['Keep it',()=>{state.metadata.activePrompt=null;message('Kept your expense.')}]]);
   if(entry.kind==='recurrence'&&!entry.resolved)appendChoices(row,[[`Mark ${entry.frequency}`,()=>setRecurrence(entry,true)],['One-off',()=>setRecurrence(entry,false)]]);
   if(entry.kind==='resume'&&entry.id===state.metadata.activePrompt)appendChoices(row,[['Continue draft',presentDraft],['Discard',discard]]);
   if(entry.kind==='money_person'&&!entry.resolved)appendChoices(row,people.map(p=>[p.display_name,()=>{entry.resolved=true;stageMoney({...entry.command,targetUser:p.user_id})}]));
   if(entry.kind==='money_confirm'&&!entry.resolved)appendChoices(row,[['Confirm record',()=>recordMoney(entry)],['Cancel',()=>{entry.resolved=true;state.metadata.moneyDraft=null;message('Cancelled. No money record was changed.')}]]);
   if(entry.kind==='error'&&entry.id===state.messages.at(-1)?.id&&lastRetry)appendChoices(row,[['Try again',()=>lastRetry()],['Edit message',()=>input.focus()]]);
   if(post&&post.id===linkedPost){row.dataset.linkedPost='true';row.classList.add('notification-linked-post')}
   thread.append(row);
  }
  if(syncFailed)thread.append(actionButton('Retry chat sync',retrySync,'chip shared-chat-history'));
  if(busy){const thinking=document.createElement('div');thinking.className='assistant-thinking';thinking.setAttribute('role','status');thinking.innerHTML='<span></span><span></span><span></span><small>Working on it</small>';thread.append(thinking)}
  sendButton.disabled=busy||voiceBusy||!canWrite||(!input.value.trim()&&!state.metadata.receiptId&&!documentAttachment);if(voiceControl&&!voiceBusy)voiceButton.disabled=busy||!canWrite;attach.disabled=busy||voiceBusy||!canWrite;input.disabled=!canWrite;
  if(!canWrite)context.textContent='Read-only access';else if(busy)context.textContent='Understanding your message…';else if(state.metadata.editingId)context.textContent='Confirm the correction above';else if(state.drafts.some(d=>!Number(d.amount)))context.textContent='Waiting for amount';else if(state.drafts.length)context.textContent='Type who paid, or choose above';else context.textContent='Enter to send · Shift + Enter for a new line';
  input.placeholder=state.metadata.editingId?'Anything else to change?':state.drafts.some(d=>!Number(d.amount))?'How much was it?':state.drafts.length?(state.metadata.payer||preferredPayer()?'Tell Tara what to change…':'Who paid?'):'Log an expense or ask Tara…';
  cancelAnimationFrame(scrollFrame);
  if(nearBottom&&!linkedPost){followLatest=true;scrollFrame=requestAnimationFrame(()=>{if(active)thread.scrollTop=thread.scrollHeight});newReply.hidden=true}else{thread.scrollTop=previous;newReply.hidden=false}
  const receiptName=state.metadata.receiptName;
  attachment.hidden=!state.metadata.receiptId&&!documentAttachment;
  if(!attachment.hidden){
   attachment.replaceChildren();
   const label=document.createElement('span');
   label.textContent=documentAttachment?.file.name||receiptName||'Receipt attached';
   if(documentAttachment){
    const status=document.createElement('small');
    status.textContent=documentAttachment.status;
    label.append(status);
   }
   const remove=document.createElement('button');
   remove.className='remove-attachment';remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','Remove attachment');remove.disabled=busy;
   remove.onclick=()=>{
    documentAttachment?.controller.abort();documentAttachment=null;rawReceipt=null;
    delete state.metadata.receiptId;delete state.metadata.receiptName;delete state.metadata.reviewSharedReceipt;
    render();saveState();
   };
   attachment.append(label,remove);
  }
 }
 thread.onscroll=()=>{followLatest=thread.scrollHeight-thread.clientHeight-thread.scrollTop<100;if(followLatest)newReply.hidden=true};newReply.onclick=()=>{followLatest=true;thread.scrollTop=thread.scrollHeight;newReply.hidden=true};
 input.value=state.metadata.composer||'';input.oninput=()=>{input.style.height='auto';input.style.height=Math.min(124,Math.max(44,input.scrollHeight))+'px';state.metadata.composer=input.value;sendButton.disabled=busy||voiceBusy||!canWrite||(!input.value.trim()&&!state.metadata.receiptId&&!documentAttachment);clearTimeout(timer);timer=setTimeout(saveState,500)};
 input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit()}};
 function setBusy(value){busy=value;render()}
 function discard(text='Discarded. What would you like to add instead?'){rawReceipt=null;state.drafts=[];state.metadata.batchKey=crypto.randomUUID();for(const key of ['activePrompt','editingId','payer','receiptId','receiptName','reviewSharedReceipt','reviewReceipt','moneyDraft','savedReview'])delete state.metadata[key];for(const e of state.messages)if(['money_confirm','money_person'].includes(e.kind))e.resolved=true;message(typeof text==='string'?text:'Discarded. Nothing was saved.');input.focus()}
 async function presentDraft(){
  state.metadata.activePrompt=null;
  const missing=state.drafts.find(d=>!Number(d.amount));
  if(missing){state.metadata.activePrompt=null;message(`How much did you spend on ${missing.merchant}?`);return}
  if(state.drafts.some(d=>d.currency&&d.currency!=='INR')){message('This space records INR. Tell me the converted amount in INR before I save it.');return}
  const advanceRows=await rpc('member_advance_balances',{target_entity:space.id});state.metadata.advances={};advanceRows.forEach(e=>state.metadata.advances[e.user_id]=Number(e.balance_minor));
  const duplicate=state.drafts.some(d=>d.duplicateOf)&&!state.metadata.editingId;
  const detail=state.drafts.map(d=>`${d.merchant} · ${money(Math.round(Number(d.amount)*100))} · ${dateLabel(d.date)}`).join('\n');
  openDraftDetails.clear();
  const intro=duplicate?'Possible duplicate':state.metadata.editingId?'Review correction':'Review before saving';
  const prompt=message(intro+'\n'+detail,duplicate?'duplicate':'draft');
  state.metadata.activePrompt=prompt.id;render();saveState();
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
 async function reviewSaved(text){
  const remove=/^(?:(?:please|can you|could you)\s+)*(?:remove|delete|reverse|undo)\s+(.+)/i.exec(text);
  const repeated=/^(.+?)\s+(?:(?:is|was|appears?)\s+)?(?:listed |added |recorded )?(?:twice|duplicated|a duplicate)\b/i.exec(text);
  const keep=/^(?:keep\s+)?only\s+(.+?)\s+(?:single entr(?:y|ies)|once|for today(?:['’]?s)?|the rest|rest are)/i.exec(text);
  const duplicateReport=/\bduplicate entr(?:y|ies)\b.*\b(?:added|saved|recorded)\b/i.test(text);
  if(!remove&&!repeated&&!keep&&!duplicateReport&&!state.metadata.savedReview)return false;
  const {asking,day:priorDay}=state.metadata.savedReview||{};
  delete state.metadata.savedReview;
  let target=(remove?.[1]||repeated?.[1]||keep?.[1]||(!duplicateReport&&asking?text:'')).trim();
  target=target.replace(/^(?:the\s+)?(?:duplicate\s+(?:expense|entry)\s+(?:for\s+)?|duplicate\s+)/i,'')
   .replace(/\s+(?:for\s+)?(?:today(?:['’]?s)?(?: date)?|yesterday|please)[.!]?$/i,'').replace(/[.!?]+$/,'').trim();
  const date=new Date();
  let day=null;
  if(/\byesterday\b/i.test(text)){date.setDate(date.getDate()-1);day=date.toLocaleDateString('en-CA')}
  else if(/\btoday(?:s|['’]s)?\b/i.test(text))day=date.toLocaleDateString('en-CA');
  else day=priorDay||null;
  if(!target||/^(?:duplicates?\b|(?:all |the )?duplicates?$|last (?:entry|expense)$|ask me\b)/i.test(target)){
   state.metadata.savedReview={asking:true,day};
   state.metadata.activePrompt=null;
   message('Which saved expense should we review first? Tell me its name and, if you know it, the date.');
   return true;
  }
  state.metadata.activePrompt=null;
  setBusy(true);
  try{
   const rows=await api('/rest/v1/expenses?select=id,merchant,amount_minor,expense_date,status&entity_id=eq.'+space.id+
    '&status=in.(approved,pending)&order=expense_date.desc,created_at.desc&limit=200'+(day?'&expense_date=eq.'+day:''),null,'GET');
   if(!active||!isCurrentUser())return true;
   const queries=keep?target.split(/\s+and\s+|,\s*/i):[target];
   const choices=rows.filter(row=>queries.some(query=>expenseMatches(row.merchant,query))).slice(0,12).map(row=>({
    id:row.id,label:row.merchant+' · '+money(row.amount_minor)+' · '+row.expense_date
   }));
   if(!choices.length){message('I couldn’t find an active saved expense matching “'+target+'”'+(day?' on '+day:' in recent activity')+'. Try its name as shown in Activity.');return true}
   const missing=queries.filter(query=>!rows.some(row=>expenseMatches(row.merchant,query)));
   delete state.metadata.savedReview;
   const note=missing.length?' I found no active entry for '+missing.join(', ')+'.':'';
   const prompt=message((admin?'Open a saved expense to review it. You can correct or reverse it from its details.':'Open a saved expense to review it. A space admin can correct or reverse it.')+note,'saved_review',{choices});
   state.metadata.activePrompt=prompt.id;render();saveState();
  }catch(error){message(error.message,'error')}finally{setBusy(false)}
  return true;
 }
 async function correctSaved(){if(!state.drafts[0])return;setBusy(true);lastRetry=correctSaved;try{const d=state.drafts[0];const id=await rpc('correct_expense_context',{expense_id:state.metadata.editingId,batch_key:state.metadata.batchKey,description:d.merchant,amount_minor:Math.round(Number(d.amount)*100),expense_date:d.date,category:d.category||'Other',payer_user:state.metadata.editingPayment?.userId||user.id,payment_source:state.metadata.editingPayment?.source||'member',details:expenseContext(d)});window.pcRefreshNeeded=true;state.metadata.lastSavedIds=[id];state.drafts=[];state.metadata.editingId=null;state.metadata.activePrompt=null;state.metadata.batchKey=crypto.randomUUID();lastRetry=null;message('Corrected. The original remains in history and your totals are updated.','saved',{expenseIds:[id]});}catch(e){message(e.message,'error')}finally{setBusy(false)}}
 function openContributions(initial){
  const [draft]=state.drafts;
  if(!canSplit||!window.PaisaContributions||state.drafts.length!==1||state.metadata.editingId||draft.duplicateOf||!(Number(draft.amount)>0)||draft.currency&&draft.currency!=='INR')return false;
  window.PaisaContributions.open({
   description:draft.merchant,amount:Math.round(Number(draft.amount)*100),people,self:user.id,initial,money,
   onSave:contributions=>saveExpenses({userId:contributions[0].user_id,source:'split',contributions}),
  });
  return true;
 }
 async function saveExpenses(payer){
  if(!active||!isCurrentUser()||busy){if(payer.contributions)throw Error('This draft is no longer available.');return}setBusy(true);lastRetry=()=>saveExpenses(payer);if(!payer.contributions)state.metadata.payer=payer;
  try{const rows=state.drafts.filter(d=>!d.duplicateOf).map(d=>{if(!Number.isFinite(Number(d.amount))||Number(d.amount)<=0)throw Error('Please enter a positive amount.');return{merchant:d.merchant,amount_minor:Math.round(Number(d.amount)*100),currency:d.currency||'INR',category:d.category||'Other',expense_date:d.date,payer_user_id:payer.userId,payment_source:payer.source,intake_suggestions:expenseContext(d),...(payer.contributions?{payer_contributions:payer.contributions}:{})}});
   if(!rows.length){discard('Those expenses were already recorded, so I haven’t added them again.');return}
   const result=await rpc('submit_with_receipt',{target_entity:space.id,batch_key:state.metadata.batchKey,items:rows,receipt_id:state.metadata.receiptId||null});
   const suggestions=state.drafts.filter(d=>d.recurrence&&!d.duplicateOf);window.pcRefreshNeeded=true;state.metadata.lastSavedIds=result.map(e=>e.id);state.drafts=[];state.metadata.activePrompt=null;state.metadata.payer=null;if(payer.source!=='shared_fund'&&!payer.contributions)state.metadata.defaultPayer={userId:payer.userId,source:payer.source};state.metadata.batchKey=crypto.randomUUID();delete state.metadata.receiptId;delete state.metadata.receiptName;delete state.metadata.reviewSharedReceipt;delete state.metadata.reviewReceipt;rawReceipt=null;lastRetry=null;
   const total=result.reduce((n,e)=>n+Number(e.amount_minor),0),payerName=payer.userId===user.id?'You':person(payer.userId)?.display_name||'Member';
   const approved=result.every(e=>e.status==='approved');
   const savedContributions=result[0]?.payer_contributions;
   const payerLabel=savedContributions?.length?'Paid by '+savedContributions.length+' people':payer.source==='shared_fund'?'Paid from shared funds':payer.source==='advance'?payerName+' paid from an advance':payerName+' paid';
   const receiptSummary={total,approved,payer:payerLabel,contributions:savedContributions?.map(part=>({name:part.user_id===user.id?'You':person(part.user_id)?.display_name||'Member',amount:part.amount_minor})),items:result.map(e=>({merchant:e.merchant,category:e.category,date:e.expense_date,amount:Number(e.amount_minor)}))};
   message(`Added to Activity: ${money(total)}${result.length>1?' across '+result.length+' expenses':''}. ${approved?'Approved.':'Waiting for admin review.'}`,'saved',{expenseIds:result.map(e=>e.id),receiptSummary,spaceVisibility:'reply'});
   for(const d of payer.contributions?[]:suggestions){const expense=result.find(e=>e.merchant===d.merchant);if(expense)message(`${d.merchant} may repeat ${d.recurrence}. Save a reminder?`,'recurrence',{expenseId:expense.id,frequency:d.recurrence})}
   saveState();
  }catch(e){if(payer.contributions)throw e;const hint=/advance balance/i.test(e.message)?' Say “'+(payer.userId===user.id?'I paid out of pocket':person(payer.userId)?.display_name+' paid out of pocket')+'” to use personal money, or record an advance top-up.':/shared funds/i.test(e.message)?' An admin can add funds here by typing “add 1000 to shared fund”.':'';message(e.message+hint+' Your draft is still here.','error')}finally{setBusy(false)}
 }
 function payerFromText(text){const normalized=text.trim().toLowerCase().replace(/[.!]$/,'');if(/^(shared funds?|from (?:the )?shared funds?|paid from (?:the )?shared funds?)$/.test(normalized))return{userId:user.id,source:'shared_fund'};let p;if(/^(me|i paid|i did|my money|paid by me)$/.test(normalized))p=person(user.id);else p=people.find(p=>[p.display_name.toLowerCase(),p.display_name.toLowerCase()+' paid','paid by '+p.display_name.toLowerCase()].includes(normalized));if(!p)return null;return{userId:p.user_id,source:Number(state.metadata.advances?.[p.user_id]||0)>0?'advance':'member'}}
 async function send(text=input.value,{retry=false}={}){
  text=String(text||'').trim();if(!active||busy||voiceBusy||!isCurrentUser()||(!text&&!state.metadata.receiptId&&!documentAttachment))return;
  if(documentAttachment&&/^(?:cancel|discard|ignore|start over)[.!]?$/i.test(text)){
   documentAttachment.controller.abort();documentAttachment=null;
  }else if(documentAttachment){await readAttachedDocument(text);return}
  if(!canWrite){message('Your role is view-only. Ask an admin if you need to add expenses.');return}
  voiceStatus.textContent='';input.focus({preventScroll:true});input.value='';input.style.height='';state.metadata.composer='';if(!retry)userMessage(text||'Receipt attached',rawReceipt||state.metadata.receiptId||isReceiptText(text)?'attachment':'sent');
  if(/^cancel$/i.test(text)&&state.metadata.moneyDraft){state.metadata.moneyDraft=null;for(const e of state.messages)if(['money_confirm','money_person'].includes(e.kind))e.resolved=true;message('Cancelled the money record. Your expense draft is unchanged.');if(state.drafts.length)await presentDraft();return}
  if(/^(cancel|discard|ignore|start over)[.!]?$/i.test(text)){discard();return}
  if(/^(undo|undo last|undo last expense|undo that)$/i.test(text)){askUndo();return}
  if(/^(hi|hello|hey|thanks|thank you|okay|ok)[!.]?$/i.test(text)){taraReply(state.drafts.length?'Your draft is still here. Tell me the missing detail, or say “discard”.':'You can add another expense, ask about spending, or attach a receipt.');return}
  if(moneyCommand(text))return;
  if(!rawReceipt&&!state.metadata.receiptId){
   const alreadyRecorded=/^(.+?)\s+(?:was |is )?already (?:added|recorded|saved)[.!]?$/i.exec(text);
   if(alreadyRecorded&&state.drafts.some(d=>expenseMatches(d.merchant,alreadyRecorded[1]))){
    state.drafts=state.drafts.filter(d=>!expenseMatches(d.merchant,alreadyRecorded[1]));
    if(state.drafts.length)await presentDraft();else discard('I cleared that draft. What else did you spend?');
    return;
   }
   if(await reviewSaved(text))return;
  }
  if(state.drafts.length===1&&canSplit&&window.PaisaContributions){
   const split=window.PaisaContributions.parseReply(text,people,user.id);
   if(split&&openContributions(split))return;
   if(/^(?:multiple payers?|split (?:the |this )?(?:payment|expense)|split (?:it )?between (?:us|two people))[.!]?$/i.test(text)&&openContributions())return;
   if(/\b(?:paid|contributed)\b.+\b(?:and|&)\b.+\b(?:paid|contributed)\b/i.test(text)&&openContributions())return;
  }
  if(state.drafts.length&&!state.drafts.some(d=>!Number(d.amount)||d.duplicateOf)&&!state.metadata.editingId){const payer=payerFromText(text);if(payer){await saveExpenses(payer);return}}
  setBusy(true);lastRetry=()=>send(text,{retry:true});
  try{
   const savedCorrection=state.metadata.editingId||(!state.drafts.length&&state.metadata.lastSavedIds?.length&&/^(actually|correct|change|update|it was|make (?:it|that))\b/i.test(text));
   if(savedCorrection){
    const ids=state.metadata.editingId?[state.metadata.editingId]:state.metadata.lastSavedIds;
    if(ids.length>1){message('Open the expense from Activity to correct it.');return}
    if(state.metadata.editingId)discard('You can correct this expense in its details.');
    lastRetry=null;
    await openExpense(ids[0]);
    return;
   }
   let image=rawReceipt;
   if(state.metadata.receiptId&&!image&&!state.drafts.length){const assets=await api('/rest/v1/receipt_assets?id=eq.'+state.metadata.receiptId,null,'GET');if(assets[0]){const signed=await api('/storage/v1/object/sign/receipts/'+assets[0].storage_path,{expiresIn:60});const r=await fetch(base+'/storage/v1'+(signed.signedURL||signed.signedUrl));const blob=await r.blob();image=await receiptPayload(blob)}}
   const receiptText=isReceiptText(text);
   const result=await api('/functions/v1/expense-intake',{entityId:space.id,today:new Date().toLocaleDateString('en-CA'),message:text,drafts:state.drafts,analysis:state.metadata.analysis||null,...(receiptText?{receiptText}:{}),...image});
   if(!active||!isCurrentUser())return;
   if(result.analysis)state.metadata.analysis=result.analysis;
   if(result.insight){taraReply(result.reply,'insight',{insight:result.insight});lastRetry=null;return}
   if(result.transactions||result.budget){taraReply(result.reply,'insight',result.transactions?{transactions:result.transactions}:{budget:result.budget});lastRetry=null;return}
   if(result.kind==='answer'){delete state.metadata.analysis;taraReply(result.reply);lastRetry=null;return}
   if(result.kind==='help'){taraReply(result.reply,'help');lastRetry=null;return}
   if(result.reply&&!result.expenses?.length){taraReply(result.reply);saveState();lastRetry=null;return}
   if(!result.expenses?.length){message(result.nextQuestion||'What did you spend on? You can start with “groceries” or attach a receipt.');lastRetry=null;return}
   if(result.draftAction==='replace'&&!state.metadata.editingId){state.metadata.payer=null;state.metadata.batchKey=crypto.randomUUID();delete state.metadata.reviewReceipt}
   state.metadata.reviewReceipt=Boolean(state.metadata.reviewReceipt||image||receiptText||result.expenses.some(e=>draftHasReceipt(e)));

   state.drafts=result.expenses.map(e=>({merchant:e.merchant||e.category||'Expense',merchantName:e.merchantName||null,subcategory:e.subcategory||null,note:e.note||null,receipt:e.receipt||null,lineItems:e.lineItems||[],amount:e.amount,currency:e.currency||'INR',date:e.expenseDate||e.date||new Date().toLocaleDateString('en-CA'),category:e.category||'Other',duplicateOf:state.metadata.editingId?null:e.duplicateOf,recurrence:e.recurrence}));
   if(result.payerUserId){let source=result.paymentSource;if(!source){const entries=await rpc('member_advance_balances',{target_entity:space.id});source=Number(entries.find(e=>e.user_id===result.payerUserId)?.balance_minor||0)>0?'advance':'member'}const payer={userId:result.payerUserId,source};if(state.metadata.editingId)state.metadata.editingPayment=payer;else state.metadata.payer=payer}
   if(!state.metadata.payer&&!state.metadata.editingId&&space.kind==='personal'&&!canSplit)state.metadata.payer=preferredPayer();
   rawReceipt=null;lastRetry=null;saveState();
   const complete=state.drafts.every(d=>Number(d.amount)>0&&!d.duplicateOf&&d.currency==='INR');
   const splitText=canSplit&&state.drafts.length===1&&/\b(?:multiple payers?|split|shared between|paid by both|we both paid|\b(?:paid|contributed)\b.+\b(?:and|&)\b.+\b(?:paid|contributed)\b)/i.test(text);
   if(complete&&!state.metadata.editingId&&!state.metadata.reviewSharedReceipt&&!state.metadata.reviewReceipt){
    setBusy(false);
    if(splitText&&openContributions(window.PaisaContributions?.parseReply(text.replace(/^.*?(?=(?:i|me|myself|[\p{L}]+)\s+(?:paid|contributed|put in)\s+₹?\s*\d)/iu,''),people,user.id)))return;
    await saveExpenses(state.metadata.payer||{userId:user.id,source:'member'});
   }else await presentDraft();
  }catch(e){message(e.message,'error')}finally{setBusy(false)}
 }
 composer.addEventListener('click',event=>{if(canWrite&&!event.target.closest('button,textarea'))input.focus()});
 form.onsubmit=e=>{e.preventDefault();send()};
 const chooser=document.querySelector('#receipt-input');
 attach.onclick=()=>chooser.click();
 async function reviewImportedStatement(prepared){
   const {importStatement}=await import('./statement-import.mjs');
   const count=await importStatement(prepared.file,{
    prepared,signal:receiptLifetime.signal,categories:window.PAISA_CATEGORIES||['Other'],people,user,money,
    suggestCategories:async descriptions=>{
     const suggestions=[];
     for(let offset=0;offset<descriptions.length&&!receiptLifetime.signal.aborted;offset+=150){
      const transactions=descriptions.slice(offset,offset+150).map((description,i)=>({i,description}));
      const result=await api('/functions/v1/expense-intake',{entityId:space.id,document:{transactions}});
      for(const suggestion of result.categories||[])suggestions.push({...suggestion,i:suggestion.i+offset});
     }
     return suggestions;
    },
    findExisting:async(start,end)=>{
     const existing=[];
     for(let offset=0;!receiptLifetime.signal.aborted;offset+=500){
      const rows=await api('/rest/v1/expenses?select=merchant,amount_minor,expense_date&entity_id=eq.'+space.id+'&expense_date=gte.'+start+'&expense_date=lte.'+end+'&status=in.(approved,pending)&order=expense_date,id&limit=500&offset='+offset,null,'GET');
      for(const row of rows)existing.push({merchant:row.merchant,date:row.expense_date,amountMinor:Number(row.amount_minor)});
      if(rows.length<500)break;
     }
     return existing;
    },
    saveBatch:async(key,items)=>{
     if(!active||!isCurrentUser())throw Error('This chat changed. Choose a Space again.');
     const saved=await rpc('submit_with_receipt',{target_entity:space.id,batch_key:key,items,receipt_id:null});
     window.pcRefreshNeeded=true;
     return saved.length;
    },
   });
   if(count&&active&&isCurrentUser())message('Imported '+count+' expense'+(count===1?'':'s')+'. Check Activity for their status.');
 }
 async function readAttachedDocument(text){
  const current=documentAttachment;
  if(!current.reported){current.reported=true;userMessage('Receipt attached','attachment')}
  setBusy(true);
  try{
   if(!current.prepared){
    current.status='Opening document…';render();
    if(current.image){
     const {imageBase64,mimeType}=await receiptPayload(current.file);
     current.prepared={kind:'receipt',input:[{number:1,jpeg:imageBase64,mime:mimeType}]};
    }else{
     const {prepareDocument}=await import('./attached-document.mjs');
     current.prepared=await prepareDocument(current.file,current.controller.signal,(page,total)=>{
      if(documentAttachment!==current)return;
      current.status=`Reading page ${page} of ${total}…`;
      const status=attachment.querySelector('small');if(status)status.textContent=current.status;
     });
    }
   }
   const prepared=current.prepared;
   if(!prepared){current.status='Ready to send';return}
   if(!active||!isCurrentUser())return;
   current.status=prepared.kind==='statement'?'Preparing transaction review…':current.image?'Reading receipt with Gemini…':'Reading all pages with Gemini…';render();
   if(prepared.kind==='statement'){
    if(prepared.scanPages){
     const scan=await api('/functions/v1/expense-intake',{entityId:space.id,document:{pages:prepared.scanPages,hint:'statement'}});
     if(scan.kind!=='statement')throw Error('Could not read the scanned statement pages.');
     await reviewImportedStatement({...prepared,scannedTransactions:scan.transactions||[]});
    }else await reviewImportedStatement(prepared);
   }
   else{
    if(state.drafts.length||state.metadata.moneyDraft||state.metadata.editingId)throw Error('Finish or discard the current draft before reading this document.');
    const result=await api('/functions/v1/expense-intake',{entityId:space.id,document:{pages:prepared.input}});
    if(!active||!isCurrentUser())return;
    if(result.kind==='statement'){
     if(current.image)throw Error('Attach the statement as a PDF, CSV or TSV to review its transactions.');
     await reviewImportedStatement({...prepared,scannedTransactions:result.transactions});
    }
    else if(result.kind==='receipt'&&result.expenses?.length){
     if(current.image){await attachReceipt(current.file,{fromPicker:true});rawReceipt=null;}
     state.metadata.reviewReceipt=true;
     state.metadata.batchKey=crypto.randomUUID();
     state.metadata.payer=null;
     state.drafts=result.expenses.map(e=>({merchant:e.merchant,merchantName:e.merchantName,subcategory:e.subcategory,note:e.note,receipt:e.receipt,lineItems:e.lineItems||[],amount:e.amount,currency:e.currency,date:e.expenseDate,category:e.category,duplicateOf:e.duplicateOf,recurrence:e.recurrence}));
     await presentDraft();
    }else throw Error('No receipts or statement transactions were found. Check the document and try again.');
   }
   documentAttachment=null;
  }catch(error){
   if(active&&isCurrentUser()){
    current.status='Couldn’t read this file. Tap Send to retry.';
    message(error.message,'error');
   }
  }finally{setBusy(false)}
 }
 input.addEventListener('paste',event=>{
  const image=[...event.clipboardData?.files||[]].find(file=>['image/png','image/jpeg','image/webp'].includes(file.type));
  if(!image||!canWrite||busy||voiceBusy)return;
  event.preventDefault();
  stageAttachment(image);
 });
 function stageAttachment(file){
  const image=['image/png','image/jpeg','image/webp'].includes(file.type);
  const supported=file.type==='application/pdf'||/\.(?:pdf|csv|tsv|tab)$/i.test(file.name);
  if(!file.size||file.size>(image?5:20)*1024*1024||(!image&&!supported)){
   message('Choose a PDF, CSV or TSV up to 20 MB, or a JPG, PNG or WebP up to 5 MB.','error');return;
  }
  if(state.metadata.receiptId){message('Remove the current receipt before adding a file.','error');return}
  documentAttachment?.controller.abort();
  documentAttachment={file,image,controller:new AbortController(),reported:false,status:image?'Ready to send to Gemini':'Ready · Send shares receipt text or scan images with Gemini. Text-based statements share redacted details.'};
  render();
 }
 async function attachReceipt(file,{shared=false,fromPicker=false}={}){
  if(!active||!isCurrentUser()||!canWrite||(busy&&!fromPicker)||voiceBusy)throw Error('Tara is busy or you cannot add expenses to this Space.');
  if(shared&&(state.drafts.length||state.metadata.receiptId||state.metadata.moneyDraft||input.value.trim())){
   throw Error('This Space already has an unfinished draft. Cancel this picker and finish your draft, then share the photo again.');
  }
  if(!file.size||file.size>5*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type)){
   throw Error('Choose a JPG, PNG or WebP up to 5 MB.');
  }
  if(!fromPicker){documentAttachment?.controller.abort();documentAttachment=null;}
  if(!fromPicker)setBusy(true);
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
  }finally{if(!fromPicker)setBusy(false)}
 }
 chooser.onchange=event=>{
  const file=event.target.files[0];event.target.value='';
  if(file&&active&&isCurrentUser()&&canWrite&&!busy&&!voiceBusy)stageAttachment(file);
 };
 const voiceButton=document.createElement('button');voiceButton.type='button';voiceButton.className='composer-tool chat-voice';voiceButton.disabled=!canWrite;tools.append(voiceButton);
 const voiceStatus=document.createElement('p');voiceStatus.className='voice-status';composer.append(voiceStatus);
 voiceControl=window.PaisaVoice.mount({button:voiceButton,input,status:voiceStatus,transcribe:audio=>api('/functions/v1/expense-intake',{entityId:space.id,...audio}),isCurrent:()=>active&&isCurrentUser(),onBusy:value=>{voiceBusy=value;render()}});
 composer.insertBefore(attach,input);composer.append(voiceButton,sendButton,voiceStatus);composer.querySelector('.composer-toolbar').remove();input.placeholder='Message Tara…';
 if(state.drafts.length){const entry={id:crypto.randomUUID(),kind:'resume',role:'assistant',text:'Your unfinished expense is saved. Pick up where you left off.'};state.messages.push(entry);state.metadata.activePrompt=entry.id}
 else if(state.messages.at(-1)?.role==='user'){const previous=state.messages.at(-1).text;lastRetry=()=>send(previous,{retry:true});state.messages.push({id:crypto.randomUUID(),kind:'error',role:'assistant',text:'Your last message wasn’t finished. You can retry it without starting over.'})}
 else if(state.messages.at(-1)?.kind==='error'){const previous=[...state.messages].reverse().find(m=>m.role==='user');if(previous)lastRetry=()=>send(previous.text,{retry:true})}
 shared=window.PaisaSpaceChat?.mount({api,space,user,isVisible:()=>active&&isCurrentUser()&&surface.classList.contains('chat-active'),onChange:earlier=>{
  const height=thread.scrollHeight,top=thread.scrollTop;
  const focused=document.activeElement;
  const row=thread.contains(focused)?focused.closest('[data-message-id],[data-post-id]'):null;
  const controls='button,summary,a[href],input,select,textarea,[tabindex]';
  const index=row?[...row.querySelectorAll(controls)].indexOf(focused):-1;
  render();
  if(index>=0&&document.activeElement===document.body){
   const replacement=[...thread.children].find(node=>row.dataset.messageId
    ?node.dataset.messageId===row.dataset.messageId:node.dataset.postId===row.dataset.postId);
   const control=replacement?.querySelectorAll(controls)[index];
   if(control?.tagName===focused.tagName&&control.textContent===focused.textContent){
    control.focus({preventScroll:true});
   }
  }
  if(earlier){
   cancelAnimationFrame(scrollFrame);
   thread.scrollTop=top+thread.scrollHeight-height;
  }
 }});
 render();shared?.refresh();
 async function openLinkedPost(id){
  cancelAnimationFrame(scrollFrame);cancelAnimationFrame(viewportFrame);
  followLatest=false;linkedPost=id;
  try{
   await shared.openLinked(id);
   requestAnimationFrame(()=>thread.querySelector('[data-linked-post]')?.scrollIntoView({block:'center'}));
  }catch(error){
   linkedPost=null;shared?.latest();
   throw error;
  }
 }
 return{attachReceipt,openLinkedPost,submit:()=>send(),submitText:text=>send(text),flush:saveState,reveal:()=>{followLatest=true;syncViewport();render();retrySync();shared?.refresh()},destroy:()=>{active=false;window.removeEventListener('online',retrySync);shared?.destroy();documentAttachment?.controller.abort();receiptLifetime.abort();clearTimeout(timer);cancelAnimationFrame(scrollFrame);cancelAnimationFrame(viewportFrame);viewport?.removeEventListener('resize',syncViewport);window.removeEventListener('resize',syncViewport);window.removeEventListener('paisa-back',nativeBack);voiceControl?.destroy()}};
}};
})();
