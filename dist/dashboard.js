// Keep the first-expense conversation focused and offer a clear return to overview.
(()=>{
 const observer=new MutationObserver(()=>{
  const messages=document.querySelectorAll('.conversation-message');
  for(const message of messages){
   if(!message.textContent.startsWith('Saved ')||message.querySelector('.view-overview'))continue;
   const button=document.createElement('button');button.type='button';button.className='chip view-overview';button.textContent='View dashboard →';
   button.onclick=()=>window.pcHome?.();
   message.append(document.createElement('br'),button);
  }
 });observer.observe(document.querySelector('#app'),{subtree:true,childList:true,characterData:true});
})();
