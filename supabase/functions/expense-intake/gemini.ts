// A bounded fallback and one brief retry for transient provider failures.
export async function generateContent(payload:unknown,timeoutMs=18000,primaryTimeoutMs=5000,modelOverride?:string):Promise<Response>{
 const primary=modelOverride||Deno.env.get('GEMINI_MODEL')||'gemini-3.1-flash-lite';
 const fallback=modelOverride?'none':Deno.env.get('GEMINI_FALLBACK_MODEL')||'gemini-3.5-flash-lite';
 const models=[primary,...(fallback!==primary&&fallback!=='none'?[fallback,fallback]:[])];
 const deadline=Date.now()+timeoutMs;
 let last:Response|undefined;
 for(let index=0;index<models.length;index++){
  const remaining=deadline-Date.now();if(remaining<=0)throw new DOMException('Timed out','TimeoutError');
  try{
   if(index===2)await new Promise(resolve=>setTimeout(resolve,250));
   last=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(models[index])}:generateContent`,{
    method:'POST',signal:AbortSignal.timeout(index===0&&models.length>1?Math.min(primaryTimeoutMs,remaining):remaining),
    headers:{'content-type':'application/json','x-goog-api-key':Deno.env.get('GEMINI_API_KEY')!},body:JSON.stringify(payload)
   });
   if(last.ok||![404,408,429,500,502,503,504].includes(last.status)||index===models.length-1)return last;
   console.warn('Gemini unavailable; trying fallback',last.status);
   await last.body?.cancel();
  }catch(error){if(index===models.length-1)throw error;console.warn('Gemini request interrupted; trying fallback')}
 }
 return last!;
}
