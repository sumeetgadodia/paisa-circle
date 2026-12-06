// Local-only conversation fixtures. Never run against hosted Supabase.
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const base='http://127.0.0.1:55321',apikey='sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
for(const [name,phone,role] of [['Dad','+15550103201','admin'],['Shikha','+15550103202','member']]){
 const response=await fetch(base+'/auth/v1/signup',{method:'POST',headers:{apikey,'content-type':'application/json'},body:JSON.stringify({phone,password:randomUUID(),data:{display_name:name}})});
 const result=await response.json();if(!response.ok||!result.user?.id)throw Error('Could not create local test member '+name);
 const userId=result.user.id;if(!/^[0-9a-f-]{36}$/.test(userId))throw Error('Unexpected user ID');
 execFileSync('docker',['exec','supabase_db_paisacircle','psql','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres','-c',`insert into public.entity_members(entity_id,user_id,role) select id,'${userId}','${role}' from public.entities where name='Home expenses' on conflict do nothing;`],{stdio:'pipe'});
 console.log(`Added local test member: ${name} (${role})`);
}
