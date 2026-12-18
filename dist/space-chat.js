(()=>{
const palettes=[
 ['#e9e2f8','#48346e'],['#d7eee7','#174f42'],['#f6e2d4','#713c23'],
 ['#dce9fa','#264d79'],['#f5dfe8','#763651'],['#f1e9ca','#5c4b12'],
 ['#e2e8ef','#394a63'],['#e3edda','#395528']
];
function avatar(post,base){
 const badge=document.createElement('span');
 badge.className='shared-chat-avatar';
 badge.setAttribute('aria-hidden','true');
 if(post.kind!=='question'){
  const image=document.createElement('img');
  image.src='assets/tara-avatar.jpg';
  image.alt='';
  badge.append(image);
  return badge;
 }
 const names=post.sender_name.trim().split(/\s+/);
 badge.textContent=[names[0],...(names.length>1?[names.at(-1)]:[])]
  .map(name=>Array.from(name)[0]||'').join('').toLocaleUpperCase();
 let hash=0;
 for(const char of post.sender_id)hash=(Math.imul(hash,31)+char.charCodeAt(0))>>>0;
 [badge.style.backgroundColor,badge.style.color]=palettes[hash%palettes.length];
 try{
  const url=new URL(post.avatar_url);
  if((url.origin!==new URL(base).origin&&!(url.protocol==='https:'&&url.hostname.endsWith('.googleusercontent.com')))
    ||url.username||url.password)return badge;
  const photo=document.createElement('img');
  photo.alt='';
  photo.referrerPolicy='no-referrer';
  photo.addEventListener('error',()=>photo.remove(),{once:true});
  photo.src=url.href;
  badge.append(photo);
 }catch{/* Missing or unavailable profile photo. */}
 return badge;
}

const dateFormat=new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});

window.PaisaSpaceChat={
 byline(post,user,base){
  const own=post.sender_id===user.id,question=post.kind==='question';
  const byline=document.createElement('div');
  byline.className='shared-chat-author';
  const label=document.createElement('span');
  label.className='shared-chat-label';
  label.textContent=question?(own?'You':post.sender_name):'Tara';
  if(!question&&!own){
   const to=document.createElement('small');
   to.className='shared-chat-recipient';
   to.setAttribute('role','img');
   to.setAttribute('aria-label','Reply to '+post.sender_name);
   to.title='Reply to '+post.sender_name;
   const arrow=document.createElement('span');
   arrow.setAttribute('aria-hidden','true');
   arrow.textContent='↳';
   to.append(arrow,' '+post.sender_name.trim().split(/\s+/)[0]);
   label.append(to);
  }
  const date=document.createElement('small');
  date.className='shared-chat-time';
  date.textContent=post.sent_at?dateFormat.format(new Date(post.sent_at)):'Earlier chat';
  if(!post.sent_at)date.title='Exact send time unavailable';
  byline.append(avatar(post,base),label,date);
  return byline;
 },
 mount({api,space,user,isVisible,onChange}){
  let active=true,loading=false,posts=[],older=[],more=false,problem=false,revision=0,linked=false;
  async function load(before=null){
   if(!active||loading||!isVisible())return;
   const request=++revision;
   loading=true;
   try{
    const result=await api('/rest/v1/rpc/space_conversation',{target_entity:space.id,before_post:before});
    if(!active||request!==revision||!Array.isArray(result))return;
    const batch=result.slice(0,50).reverse();
    const next=before?[...batch,...posts]:batch;
    if(before){
     older=batch.concat(older);
    }else if(older.length){
     // Include the previous latest page when newer posts push it out of view.
     const freshIds=new Set(batch.map(post=>post.id));
     older=posts.filter(post=>!freshIds.has(post.id));
     next.unshift(...older);
    }
    const hasMore=before||older.length?before?result.length>50:more:result.length>50;
    if(problem||JSON.stringify(next)!==JSON.stringify(posts)||more!==hasMore){
     posts=next;more=hasMore;problem=false;
     onChange(Boolean(before));
    }
   }catch{
    if(active&&request===revision&&(!problem||posts.length)){
     posts=[];older=[];more=false;problem=true;onChange(false);
    }
   }finally{if(request===revision)loading=false}
  }
  const refresh=()=>{if(!document.hidden&&!linked)load()};
  const interval=setInterval(refresh,4000);
  document.addEventListener('visibilitychange',refresh);
  return {
   timeline(local){
    const indexes=new Map(local.map((entry,index)=>[entry.id,index]));
    const timeline=[];
    let cursor=0;
    for(const post of posts){
     const index=post.sender_id===user.id?indexes.get(post.message_id):undefined;
     if(index===undefined){
      timeline.push({post});
     }else if(index>=cursor){
      while(cursor<index)timeline.push({entry:local[cursor++]});
      timeline.push({entry:local[cursor++],post});
     }
    }
    while(cursor<local.length)timeline.push({entry:local[cursor++]});
    return timeline;
   },
   get more(){return more},
   get problem(){return problem},
   refresh,
   async openLinked(id){
    const request=++revision;
    linked=true;loading=true;
    try{
     const result=await api('/rest/v1/rpc/space_conversation',{
      target_entity:space.id,before_post:String(BigInt(id)+1n)
     });
     if(!active||request!==revision||!result.some(post=>post.id===id))throw Error('This message is unavailable.');
     posts=result.slice(0,50).reverse();older=[];more=result.length>50;problem=false;
     onChange(false);
    }finally{if(request===revision)loading=false}
   },
   latest(){
    revision++;linked=false;loading=false;posts=[];older=[];more=false;
    onChange(false);
    return load();
   },
   earlier(){if(more&&posts.length)load(posts[0].id)},
   destroy(){active=false;clearInterval(interval);document.removeEventListener('visibilitychange',refresh)}
  };
 }
};
})();
