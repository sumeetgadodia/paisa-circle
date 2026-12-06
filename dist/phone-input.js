(()=>{
const countries=[['+91','India'],['+1','US / Canada'],['+44','UK'],['+971','UAE'],['+65','Singapore'],['+61','Australia'],['+977','Nepal'],['+880','Bangladesh'],['+94','Sri Lanka'],['+49','Germany'],['+33','France'],['+81','Japan'],['+86','China'],['+55','Brazil'],['+52','Mexico'],['+27','South Africa']];
const escape=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function normalize(value,code='+91'){
 let number=String(value||'').trim().replace(/[०-९]/g,c=>String(c.charCodeAt(0)-2406));
 if(!number)throw Error('Enter a mobile number.');
 if(/[^\d\s()+.\-]/.test(number))throw Error('Use numbers only.');
 number=number.replace(/[\s().\-]/g,'').replace(/^00/,'+');code=String(code||'').replace(/\s/g,'');
 if(!/^\+[1-9]\d{0,2}$/.test(code))throw Error('Choose a valid country code.');
 if(!number.startsWith('+')){if(code==='+91'&&number.length===12&&number.startsWith('91'))number=number.slice(2);if(code==='+1'&&number.length===11&&number.startsWith('1'))number=number.slice(1);if(code!=='+1'&&number.startsWith('0'))number=number.slice(1);number=code+number}
 if(!/^\+[1-9]\d{7,14}$/.test(number))throw Error('Check the mobile number and country code.');
 if(number.startsWith('+91')&&number.length!==13)throw Error('Enter a 10-digit Indian mobile number.');
 if(number.startsWith('+1')&&number.length!==12)throw Error('Enter a 10-digit US or Canadian number.');
 return number;
}
function split(value){const clean=String(value||'').replace(/[\s().\-]/g,'');if(!clean.startsWith('+'))return{code:'+91',number:clean};const found=[...countries].sort((a,b)=>b[0].length-a[0].length).find(([code])=>clean.startsWith(code));return found?{code:found[0],number:clean.slice(found[0].length)}:{code:'+'+clean.slice(1,4),number:clean.slice(4)}}
window.PaisaPhone={normalize,markup({id='phone',value='',required=true,label='Mobile number',autocomplete='tel-national'}={}){const current=split(value);return `<div class="phone-field" data-phone="${escape(id)}"><label for="${id}-number">${escape(label)}</label><div class="phone-row"><div class="phone-country"><select name="${id}_country" aria-label="Country code" autocomplete="tel-country-code">${countries.map(([code,name])=>`<option value="${code}" ${code===current.code?'selected':''}>${name} ${code}</option>`).join('')}<option value="other" ${!countries.some(c=>c[0]===current.code)?'selected':''}>Other</option></select><span class="phone-country-code" aria-hidden="true">${escape(current.code)}</span><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></div><input class="custom-code" name="${id}_custom" aria-label="Other country code" placeholder="+Code" inputmode="tel" maxlength="4" value="${escape(current.code)}" hidden><input id="${id}-number" name="${id}_national" type="tel" inputmode="tel" autocomplete="${autocomplete}" enterkeyhint="done" placeholder="Mobile number" value="${escape(current.number)}" maxlength="24" ${required?'required':''}></div><p class="phone-error" role="alert"></p></div>`},mount(root){const select=root.querySelector('select'),custom=root.querySelector('.custom-code'),input=root.querySelector('[type=tel]'),error=root.querySelector('.phone-error');
 const update=()=>{custom.hidden=select.value!=='other';root.querySelector('.phone-country-code').textContent=select.value==='other'?'Code':select.value;input.placeholder=select.value==='+91'?'98765 43210':'Mobile number'};
 const set=value=>{const current=split(value);select.value=countries.some(c=>c[0]===current.code)?current.code:'other';custom.value=current.code;input.value=current.number;error.textContent='';update()};
 select.onchange=()=>{error.textContent='';update();(select.value==='other'?custom:input).focus()};input.addEventListener('input',()=>{error.textContent='';if(/^\s*(\+|00)/.test(input.value))set(input.value.replace(/^\s*00/,'+'))});update();
 return{input,get(){try{const number=normalize(input.value,select.value==='other'?custom.value:select.value);error.textContent='';return number}catch(e){error.textContent=e.message;e.fieldHandled=true;input.focus();throw e}},draft(){return(select.value==='other'?custom.value:select.value)+input.value},clear(){input.value='';error.textContent='';input.focus()},set};
}};
window.PaisaFlow={mount({back,focus,step,total=6}={}){
 const surface=document.querySelector('.auth'),form=surface.querySelector('form');surface.classList.add('flow-screen');
 const brand=surface.querySelector(':scope>.brand'),signout=surface.querySelector('#account-signout'),header=document.createElement('header');header.className='flow-header';brand.before(header);
 if(back){const b=document.createElement('button');b.type='button';b.className='flow-back';b.setAttribute('aria-label','Back');b.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m14 6-6 6 6 6"/></svg>';b.onclick=back;header.append(b)}header.append(brand);if(signout)header.append(signout);
 if(step){const progress=document.createElement('div');progress.className='flow-progress';progress.setAttribute('aria-label',`Step ${step} of ${total}`);progress.innerHTML=`<span>Step ${step} of ${total}</span><div>${Array.from({length:total},(_,i)=>`<i class="${i<step?'done':''}"></i>`).join('')}</div>`;form.prepend(progress)}
 const alert=form.querySelector('#account-error');form.querySelector('.flow-fields')?.append(alert);form.addEventListener('input',()=>{if(alert)alert.textContent=''});
 let frame;const viewport=window.visualViewport;
 const sync=()=>{surface.style.setProperty('--flow-height',Math.max(240,(viewport?.height||innerHeight)-(innerWidth>=640?40:0))+'px');cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{if(surface.contains(document.activeElement))document.activeElement.scrollIntoView({block:'nearest'})})};
 viewport?.addEventListener('resize',sync);window.addEventListener('resize',sync);sync();
 if(focus)requestAnimationFrame(()=>surface.querySelector(focus)?.focus({preventScroll:true}));
 window.pcFlowDestroy=()=>{cancelAnimationFrame(frame);viewport?.removeEventListener('resize',sync);window.removeEventListener('resize',sync)};
}};
})();
