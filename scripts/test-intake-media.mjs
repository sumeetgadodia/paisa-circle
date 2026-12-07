import assert from 'node:assert/strict';
import {access,readFile,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const base='http://127.0.0.1:55321',apikey='sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
let token;
let nextIntakeAt=0;
async function call(path,body){for(let attempt=0;attempt<3;attempt++){
 if(path.includes('expense-intake')){await new Promise(resolve=>setTimeout(resolve,Math.max(0,nextIntakeAt-Date.now())));nextIntakeAt=Date.now()+5000}
 const response=await fetch(base+path,{method:'POST',headers:{apikey,...(token?{Authorization:'Bearer '+token}:{}),'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});const data=await response.json();if(!response.ok){if((response.status>=500||response.status===429)&&attempt<2){console.log('Provider retry '+(attempt+1));if(response.status===429)nextIntakeAt=Date.now()+35000;continue}throw Error(data.error||data.message)}return data}}
const session=await call('/auth/v1/signup',{phone:'+1558'+String(Date.now()).slice(-8),password:randomUUID(),data:{display_name:'Synthetic media tests'}});token=session.access_token;
const entityId=await call('/rest/v1/rpc/create_space_setup',{space_name:'Synthetic media review '+Date.now(),space_kind:'personal',space_goal:'Verify image and browser audio formats',invite_phones:[]});
const report=[];
try{await access('/private/tmp/paisacircle-voice-test.wav')}catch{
 execFileSync('say',['-o','/private/tmp/paisa-intake-voice.aiff','Yesterday, on December fifth, I paid eight hundred and fifty rupees for groceries.']);
 execFileSync('ffmpeg',['-v','error','-y','-i','/private/tmp/paisa-intake-voice.aiff','/private/tmp/paisacircle-voice-test.wav']);
}
async function check(name,fn){const started=performance.now();try{await fn();report.push({name,passed:true,ms:Math.round(performance.now()-started)});console.log('PASS '+name)}catch(error){report.push({name,passed:false,error:error.message});console.log('FAIL '+name+' '+error.message)}}
for(const [extension,mime]of [['jpg','image/jpeg'],['webp','image/webp']])await check(mime+' receipt',async()=>{
 const file='/private/tmp/paisa-supermarket.'+extension;
 execFileSync('python3',['-c','from PIL import Image; import sys; Image.open("scripts/fixtures/supermarket.png").save(sys.argv[1])',file]);
 const bytes=await readFile(file),result=await call('/functions/v1/expense-intake',{entityId,today:'2026-12-07',imageBase64:bytes.toString('base64'),mimeType:mime});
 assert.equal(result.expenses.length,1);assert.equal(result.expenses[0].amount,840);assert(result.expenses[0].lineItems.length>=4);
});
for(const [extension,mime]of [['webm','audio/webm'],['m4a','audio/mp4'],['ogg','audio/ogg'],['mp3','audio/mpeg']])await check(mime+' transcription',async()=>{
 const file='/private/tmp/paisa-intake-voice.'+extension;
 execFileSync('ffmpeg',['-v','error','-y','-i','/private/tmp/paisacircle-voice-test.wav',file]);
 const bytes=await readFile(file),result=await call('/functions/v1/expense-intake',{entityId,audioBase64:bytes.toString('base64'),audioMimeType:mime});
 assert.match(result.transcript,/grocer/i);assert.match(result.transcript,/850|eight hundred and fifty/i);
});
await writeFile(new URL('../backups/input-media-review.json',import.meta.url),JSON.stringify(report,null,2),{mode:0o600});
console.log(`${report.filter(r=>r.passed).length}/${report.length} media formats passed`);if(report.some(r=>!r.passed))process.exitCode=1;
