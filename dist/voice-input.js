/* Shared dictation control. Transcripts are reviewed before normal chat submission. */
(()=>{
const mic='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0V5Zm-4 6v1a7 7 0 0 0 14 0v-1m-7 8v3m-4 0h8"/></svg>';
const stop='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>';
window.PaisaIcons={mic,attach:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 12 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9m-5 12 7-7"/></svg>',send:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5m-5 5 5-5 5 5"/></svg>'};
window.PaisaVoice={mount({button,input,status,transcribe,onBusy=()=>{},isCurrent=()=>true}){
 let active=true,recording=false,working=false,recognition,recorder,stream,timeout,forceRecorder=false,prefix='',heard=false;
 const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
 const canRecord=!!(navigator.mediaDevices?.getUserMedia&&window.MediaRecorder);
 const nativeApp=!!window.Capacitor?.isNativePlatform?.();
 button.innerHTML=mic+'<span>Voice</span>';button.setAttribute('aria-label','Start voice input');button.setAttribute('aria-pressed','false');status.setAttribute('role','status');
 const inform=text=>{if(active)status.textContent=text};
 function paint(){if(!active)return;button.classList.toggle('listening',recording);button.classList.toggle('transcribing',working);button.setAttribute('aria-pressed',String(recording));button.setAttribute('aria-label',recording?'Stop voice input':working?'Transcribing voice':'Start voice input');const icon=recording?stop:mic;if(button.querySelector('svg')?.outerHTML!==icon)button.innerHTML=icon+'<span></span>';button.querySelector('span').textContent=recording?'Stop':working?'Transcribing…':'Voice';button.disabled=working;input.readOnly=recording||working;onBusy(recording||working)}
 function release(){clearTimeout(timeout);stream?.getTracks().forEach(track=>track.stop());stream=null}
 async function microphonePermission(){
  if(sessionStorage.getItem('pcMicrophoneGranted')==='true')return'granted';
  try{return(await navigator.permissions?.query?.({name:'microphone'})).state||'prompt'}catch{return'prompt'}
 }
 function guidePermission(state){return new Promise(resolve=>{const dialog=document.createElement('dialog');dialog.className='voice-permission-dialog';const denied=state==='denied';dialog.innerHTML=`<div class="voice-permission-icon">${mic}</div><h2>${denied?'Turn on microphone access':'Use your microphone'}</h2><p>${denied?'Microphone access is off for PaisaPulse. Enable it in your device settings, then return here to record an expense.':'PaisaPulse uses your microphone only while you record. Your words are shown for review before anything is saved.'}</p><div><button type="button" class="setup-back">Not now</button>${denied?'':`<button type="button" class="button">Allow microphone</button>`}</div>`;const close=value=>{dialog.close();dialog.remove();resolve(value)};dialog.querySelector('.setup-back').onclick=()=>close(false);dialog.querySelector('.button')?.addEventListener('click',()=>close(true));document.body.append(dialog);dialog.showModal()})}
 function putText(text){if(!active||!isCurrent())return;input.value=[prefix,String(text||'').trim()].filter(Boolean).join(' ');input.dispatchEvent(new Event('input',{bubbles:true}))}
 function fail(error){const name=error?.name||error?.error;inform(['NotAllowedError','not-allowed','service-not-allowed'].includes(name)?'Microphone access was denied. Allow it in your browser settings, or type instead.':name==='NotFoundError'?'No microphone was found. You can type instead.':error?.message||'Voice isn’t available right now. You can type instead.')}
 function finishNative(){clearTimeout(timeout);recording=false;paint();if(heard)inform('Review the words, then send.');else if(!status.textContent||status.textContent.startsWith('Listening'))inform('No speech heard. Try again or type your expense.')}
 function startNative(){recognition=new Speech();recognition.lang='en-IN';recognition.interimResults=true;recognition.continuous=false;heard=false;
  recognition.onresult=event=>{const text=Array.from(event.results).map(result=>result[0].transcript).join(' ');heard=!!text.trim();putText(text)};
  recognition.onstart=()=>{if(nativeApp)sessionStorage.setItem('pcMicrophoneGranted','true')};
  recognition.onerror=event=>{if(['network','service-not-allowed'].includes(event.error)&&canRecord){forceRecorder=true;clearTimeout(timeout);recognition.onend=null;recognition.abort();recording=false;inform('Speech service unavailable. Switching to microphone recording…');void startRecording()}else fail(event)};
  recognition.onend=finishNative;recording=true;paint();inform('Listening… tap Stop when you’re done.');recognition.start();timeout=setTimeout(()=>recognition?.stop(),45000);
 }
 async function startRecording(){working=true;paint();inform('Allow microphone access to record your expense.');
  try{stream=await navigator.mediaDevices.getUserMedia({audio:true});if(!active||!isCurrent()){release();return}
   sessionStorage.setItem('pcMicrophoneGranted','true');const type=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(value=>MediaRecorder.isTypeSupported(value));
   recorder=new MediaRecorder(stream,{...(type?{mimeType:type}:{}),audioBitsPerSecond:64000});const chunks=[];let size=0;
   recorder.ondataavailable=event=>{if(event.data.size){chunks.push(event.data);size+=event.data.size;if(size>4_000_000&&recorder.state==='recording')recorder.stop()}};
   recorder.onerror=()=>{working=false;recording=false;release();paint();inform('Recording failed. Please try again or type instead.')};
   recorder.onstop=async()=>{release();recording=false;if(!active||!isCurrent())return;working=true;paint();inform('Turning your voice into text…');try{const blob=new Blob(chunks,{type:recorder.mimeType});if(!blob.size)throw Error('No audio was recorded. Please try again.');if(blob.size>4_000_000)throw Error('Recording is too large. Try a shorter message.');const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(blob)});const result=await transcribe({audioBase64:encoded,audioMimeType:blob.type.split(';')[0]});if(!result.transcript)throw Error('No speech heard. Try again or type your expense.');putText(result.transcript);inform('Review the words, then send.')}catch(error){fail(error)}finally{working=false;paint();if(active&&isCurrent())input.focus()}};
   working=false;recording=true;paint();inform('Recording… tap Stop when you’re done.');recorder.start(500);timeout=setTimeout(()=>{if(recorder.state==='recording')recorder.stop()},45000);
  }catch(error){release();working=false;recording=false;paint();fail(error)}
 }
 button.onclick=async()=>{if(!active||working||!isCurrent())return;if(recording){if(recorder?.state==='recording')recorder.stop();else recognition?.stop();return}prefix=input.value.trim();status.textContent='';try{const permission=canRecord&&nativeApp?await microphonePermission():'granted';if(nativeApp&&permission!=='granted'){if(!await guidePermission(permission))return}if(Speech&&!forceRecorder)startNative();else if(canRecord)await startRecording();else inform('Voice needs a supported browser with microphone access. You can still type your expense.')}catch(error){recording=false;working=false;release();paint();fail(error)}};
 return{destroy(){active=false;release();recognition?.abort();if(recorder?.state==='recording')recorder.stop();input.readOnly=false;onBusy(false)}};
}};
})();
