import { allowedAppOrigin } from '../_shared/app-origin.mjs';
import { readTextBounded } from '../_shared/bounded-body.mjs';
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2';
Deno.serve(async request=>{
 const origin = allowedAppOrigin(request);
 if (!origin)return Response.json({error:'Origin not allowed.'},{status:403});
 const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization,apikey,content-type,prefer','Access-Control-Allow-Methods':'POST,OPTIONS',Vary:'Origin'};
 const reply=(data:unknown,status=200)=>Response.json(data,{status,headers});
 if(request.method==='OPTIONS')return new Response(null,{headers});
 if(request.method!=='POST')return reply({error:'Method not allowed.'},405);
 let text;
  try { text = await readTextBounded(request, 2048); } catch { return reply({ error: 'Could not read request.' }, 400); }
  if (text === null)return reply({error:'Request too large.'},413);
 let body;try{body=JSON.parse(text)}catch{return reply({error:'Enter your number and password.'},400)}
 const phone=body?.phone,password=body?.password;
 if(typeof phone!=='string'||!/^\+[1-9]\d{7,14}$/.test(phone))return reply({error:'Check your mobile number.'},400);
 if(typeof password!=='string'||password.length<8||password.length>128)return reply({error:'Use a password with 8–128 characters.'},400);
 const url=Deno.env.get('SUPABASE_URL')!,key=Deno.env.get('SUPABASE_ANON_KEY')!,secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
 const admin=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:route,error}=await admin.rpc('phone_access_route',{phone_e164:phone,client_address:(request.headers.get('x-forwarded-for')||request.headers.get('x-real-ip')||'unknown').split(',')[0].trim()});
 if(error)return reply({error:'Could not continue. Please try again.'},503);
 if(!route.allowed)return reply({error:'Too many attempts. Please wait a minute.'},429);
 const authenticate=async(path:string)=>{const response=await fetch(url+'/auth/v1/'+path,{method:'POST',signal:AbortSignal.timeout(15000),headers:{apikey:key,'content-type':'application/json'},body:JSON.stringify({phone,password})});return{response,data:await response.json()}};
 try{let result=await authenticate(route.registered?'token?grant_type=password':'signup');
  if(!route.registered&&!result.response.ok&&['user_already_exists','phone_exists'].includes(result.data?.code))result=await authenticate('token?grant_type=password');
  if(!result.response.ok)return reply({error:'Could not continue. Check your number and password.'},401);
  if(!result.data.access_token)return reply({error:'Verify your mobile number to continue.'},409);
  return reply(result.data);
 }catch{return reply({error:'This took too long. Please try again.'},504)}
});
