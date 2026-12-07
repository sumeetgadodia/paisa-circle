// One receipt remains one expense. Category amounts always reconcile to its paid total.
export function receiptParts(amountMinor,primaryCategory,details={}){
 const fallback=category=>[{category:category||'Other',amount_minor:amountMinor}];
 if(!Number.isSafeInteger(amountMinor)||amountMinor<=0)return [];
 const items=details.line_items;
 if(!Array.isArray(items)||!items.length||items.length>100)return fallback(primaryCategory);
 const kinds=new Set(items.map(i=>i.category||primaryCategory||'Other'));
 if(items.some(i=>typeof i.amount!=='number'||!Number.isFinite(i.amount)||Math.round(i.amount*100)<=0))return fallback(kinds.size>1?'Other':primaryCategory);
 const weights=new Map();for(const i of items){const category=i.category||primaryCategory||'Other';weights.set(category,(weights.get(category)||0n)+BigInt(Math.round(i.amount*100)))}
 const total=[...weights.values()].reduce((sum,n)=>sum+n,0n),target=BigInt(amountMinor);
 const parts=[...weights].map(([category,weight])=>({category,amount_minor:Number(weight*target/total),remainder:weight*target%total}));
 parts.sort((a,b)=>a.remainder===b.remainder?(a.category<b.category?-1:1):a.remainder>b.remainder?-1:1);
 let spare=amountMinor-parts.reduce((sum,p)=>sum+p.amount_minor,0);for(const p of parts)if(spare-->0)p.amount_minor++;
 return parts.filter(p=>p.amount_minor>0).sort((a,b)=>a.category<b.category?-1:1).map(({category,amount_minor})=>({category,amount_minor}));
}
