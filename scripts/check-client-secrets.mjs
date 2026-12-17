import {readFile,readdir} from 'node:fs/promises';
const directory=new URL('../dist/',import.meta.url);
let env='';try{env=await readFile(new URL('../.env',import.meta.url),'utf8')}catch{}
const line=env.split(/\r?\n/).find(l=>l.startsWith('GEMINI_API_KEY='));
const secret=process.env.GEMINI_API_KEY||line?.slice('GEMINI_API_KEY='.length).replace(/^['"]|['"]$/g,'');
for(const file of await readdir(directory,{recursive:true})){
 if(!/\.(?:m?js|css|html)$/.test(file))continue;
 const text=await readFile(new URL(file,directory),'utf8');
 if(secret&&secret.length>15&&!secret.startsWith('replace_')&&text.includes(secret))throw Error('Server secret found in browser assets: '+file);
 if(/sb_secret_[A-Za-z0-9]/.test(text))throw Error('A Supabase secret key must not be shipped to the browser: '+file);
 for(const token of text.matchAll(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g)){
  try{if(JSON.parse(Buffer.from(token[0].split('.')[1],'base64url')).role==='service_role')throw Error('SERVICE_ROLE_KEY')}catch(error){if(error.message==='SERVICE_ROLE_KEY')throw Error('A service-role token must not be shipped to the browser: '+file)}
 }
}
console.log('Browser assets contain no configured Gemini key or Supabase secret/service-role key.');
