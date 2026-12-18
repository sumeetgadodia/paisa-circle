(() => {
 const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
 const post=/^[1-9][0-9]{0,18}$/;
 const events={
  expense_saved:{icon:'receipt', action:'added an expense', fallback:'New expense'},
  approval_needed:{icon:'clock', action:'requested approval', fallback:'Expense approval needed'},
  expense_approved:{icon:'check', action:'approved your expense', fallback:'Your expense was approved'},
  expense_declined:{icon:'close', action:'declined your expense', fallback:'Your expense was declined'}
 };
 const pendingKey='pcPendingNotification';
 const bridge=()=>window.Capacitor?.Plugins?.PaisaNotifications;
 let onNativeResume=()=>{};
 const rpc=(api,name,body={})=>api('/rest/v1/rpc/'+name,body);
 function parse(value){
  try{
   const url=new URL(value,location.origin);
   if(url.origin!==location.origin||url.pathname!=='/app.html')return null;
   const space=url.searchParams.get('space'),kind=url.searchParams.get('target'),id=url.searchParams.get('item');
   if(!uuid.test(space)||!['expense','approval','decision','message'].includes(kind))return null;
   if(kind==='message'?(!post.test(id)||BigInt(id)>=9223372036854775807n):!uuid.test(id))return null;
   const notice=url.searchParams.get('notice');
   return {space:space.toLowerCase(),kind,id:id.toLowerCase(),notice:post.test(notice)&&BigInt(notice)<=9223372036854775807n?notice:null};
  }catch{return null}
 }
 function urlFor(target){
  const params=new URLSearchParams({space:target.space,target:target.kind,item:target.id});
  if(target.notice)params.set('notice',target.notice);
  return '/app.html?'+params;
 }
 function remember(value){
  const target=parse(value);
  if(target)sessionStorage.setItem(pendingKey,urlFor(target));
  return target;
 }
 function pending(){return parse(sessionStorage.getItem(pendingKey))}
 function isPending(target){return JSON.stringify(pending())===JSON.stringify(target)}
 function clear(target){
  if(isPending(target))sessionStorage.removeItem(pendingKey);
  if(JSON.stringify(parse(location.href))===JSON.stringify(target))history.replaceState(null,'','/app.html');
 }
 function unavailable(){
  const dialog=document.createElement('dialog');
  dialog.className='space-dialog';
  dialog.innerHTML='<h2>This item is unavailable</h2><form method="dialog"><button class="button">Close</button></form>';
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);
  dialog.showModal();
 }
 function bindNative(onTarget){
  const native=bridge();
  if(!native)return;
  const handle=({url})=>{if(remember(url))onTarget()};
  native.addListener('notificationLink',handle);
  native.addListener('notificationResume',()=>onNativeResume());
  native.takePendingLink().then(handle).catch(()=>{});
 }
 async function syncDevice(api,account,isCurrent,requestPermission=false){
  const native=bridge();
  if(!native)return;
  const {token,platform}=await native.registration({requestPermission,account});
  if(!token||!['android','ios'].includes(platform)||!isCurrent())return false;
  await rpc(api,'register_notification_device',{device_token:token,device_platform:platform});
  if(!isCurrent())return false;
  await native.activate({account,token});
  return true;
 }
 async function signout(api){
  const native=bridge();
  if(!native)return;
  const {token}=await native.disable();
  if(token)await rpc(api,'unregister_notification_device',{device_token:token});
 }
 function mount({topbar,api,space,glyph,account,open,isCurrent}){
  const trigger=document.createElement('button');
  trigger.type='button';
  trigger.className='chip space-notification-trigger';
  trigger.innerHTML=glyph('bell');
  trigger.title='Alerts';
  trigger.setAttribute('aria-label','Alerts');
  trigger.setAttribute('aria-haspopup','dialog');
  const dialog=document.createElement('dialog');
  dialog.className='space-dialog space-notifications';
  dialog.setAttribute('aria-label','Notifications');
  dialog.innerHTML='<div class="space-dialog-head"><h2>Notifications</h2><button type="button" aria-label="Close">×</button></div><p class="space-notification-status" role="status"></p><div class="space-notification-list"></div><button class="chip" type="button" data-more hidden>Older alerts</button><div class="space-notification-settings"><label><input type="checkbox" disabled> Mute push for this space</label><button class="chip" type="button" data-enable hidden>Enable phone alerts</button></div>';
  topbar.querySelector('.account-menu').before(trigger);
  const surface=topbar.closest('.auth');
  surface.append(dialog);
  const status=dialog.querySelector('[role=status]'),list=dialog.querySelector('.space-notification-list');
  const mute=dialog.querySelector('input'),enable=dialog.querySelector('[data-enable]'),more=dialog.querySelector('[data-more]');
  let cursor=null;
  const format=new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short'});
  const load=async(append=false)=>{
   more.disabled=true;
   status.textContent='Loading alerts…';
   try{
    const rows=await rpc(api,'my_space_notification_details',{before_id:append?cursor:null});
    if(!dialog.open)return;
    if(!append)list.replaceChildren();
    for(const entry of rows){
     const event=events[entry.kind];
     if(!event)continue;
     const button=document.createElement('button'),title=document.createElement('strong'),detail=document.createElement('small');
     const icon=document.createElement('span'),content=document.createElement('span');
     icon.className='space-notification-icon';
     icon.innerHTML=glyph(event.icon);
     content.className='space-notification-content';
     button.type='button';
     button.className='space-notification-row';
     button.classList.toggle('is-unread',!entry.read_at);
     title.textContent=entry.actor_name?entry.actor_name+' '+event.action:event.fallback;
     if(!entry.read_at){
      const unread=document.createElement('span');
      unread.className='space-notification-unread';
      unread.textContent='Unread';
      title.append(unread);
     }
     detail.textContent=entry.space_name+' · '+format.format(new Date(entry.created_at));
     content.append(title);
     if(entry.preview){
      const preview=document.createElement('span');
      preview.className='space-notification-preview';
      preview.textContent=entry.preview;
      if(entry.amount_minor!=null&&entry.currency){
       const amount=document.createElement('b');
       amount.textContent=new Intl.NumberFormat('en-IN',{style:'currency',currency:entry.currency}).format(Number(entry.amount_minor)/100);
       preview.append(amount);
      }
      content.append(preview);
     }
     content.append(detail);
     button.append(icon,content);
     button.onclick=async()=>{
      const kind=entry.kind==='approval_needed'?'approval':entry.kind==='expense_saved'?'expense':'decision';
      remember(urlFor({space:entry.space_id,kind,id:entry.post_id||entry.expense_id,notice:entry.id}));
      dialog.close();
      await open();
     };
     list.append(button);
    }
    cursor=rows.at(-1)?.id||null;
    more.hidden=rows.length<40;
    status.textContent=list.children.length?'':'You’re all caught up.';
   }catch{status.textContent='Could not load notifications. Reopen Alerts to retry.'}
   finally{more.disabled=false}
  };
  trigger.onclick=()=>{
   dialog.showModal();
   load();
   if(bridge())rpc(api,'space_notification_muted',{space_id:space.id}).then(value=>{
    mute.checked=value;mute.disabled=false;
   }).catch(()=>{mute.disabled=true});
  };
  more.onclick=()=>load(true);
  dialog.querySelector('[aria-label=Close]').onclick=()=>dialog.close();
  mute.onchange=async()=>{
   mute.disabled=true;
   try{await rpc(api,'set_space_notification_muted',{space_id:space.id,mute:mute.checked})}
   catch{mute.checked=!mute.checked;status.textContent='Could not save your notification preference.'}
   finally{mute.disabled=false}
  };
  dialog.querySelector('.space-notification-settings').hidden=!bridge();
  enable.hidden=!bridge();
  enable.onclick=async()=>{
   enable.disabled=true;
   try{
    const enabled=await syncDevice(api,account,isCurrent,true);
    status.textContent=enabled?'Phone alerts enabled.':'Allow notifications in Android settings to enable phone alerts.';
    enable.hidden=enabled;
   }catch{status.textContent='Phone alerts are unavailable on this build.'}
   finally{enable.disabled=false}
  };
  onNativeResume=()=>{
   if(isCurrent())syncDevice(api,account,isCurrent).then(enabled=>{if(enabled)enable.hidden=true}).catch(()=>{});
  };
  const refreshUnread=async()=>{
   if(document.hidden||!isCurrent())return;
   try{
    const unread=await rpc(api,'has_unread_space_notifications');
    if(!isCurrent())return;
    trigger.classList.toggle('has-unread',unread===true);
    trigger.setAttribute('aria-label',unread===true?'Alerts, unread notifications':'Alerts');
   }catch{/* The inbox can still be opened to retry. */}
  };
  const timer=setInterval(refreshUnread,30000);
  document.addEventListener('visibilitychange',refreshUnread);
  onNativeResume();
  refreshUnread();
  return ()=>{
   clearInterval(timer);
   document.removeEventListener('visibilitychange',refreshUnread);
   onNativeResume=()=>{};
  };
 }
 remember(location.href);
 window.PaisaNotifications={pending,isPending,clear,unavailable,bindNative,signout,mount};
})();
