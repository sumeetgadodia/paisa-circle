import {categories} from './prompt.ts';
import {receiptParts} from '../_shared/receipt-parts.mjs';

export const withBreakdown=(e:any)=>{
 const parts=receiptParts(Math.round(e.amount*100),e.category,{line_items:e.lineItems});
 const receipt=e.receipt?{...e.receipt}:null;
 if(receipt&&typeof receipt.roundOff==='number'&&typeof receipt.subtotal==='number'&&typeof e.amount==='number'){
  const difference=Math.round((e.amount-receipt.subtotal)*100)/100;
  if(Math.abs(difference)<=1&&Math.abs(Math.abs(difference)-Math.abs(receipt.roundOff))<0.005)receipt.roundOff=difference;
 }
 return {...e,receipt,category:parts.length?parts.reduce((a,b)=>a.amount_minor>=b.amount_minor?a:b).category:e.category,categoryBreakdown:parts};
};

export function intakeParts(context:any,image?:{mimeType:string,imageBase64:string}){
 const parts:any[]=[{text:JSON.stringify(context)}];if(image?.imageBase64)parts.push({inline_data:{mime_type:image.mimeType||'image/jpeg',data:image.imageBase64}});return parts;
}
// Saved purchases are ledger records; only an unresolved clarification may supply chat context.
export function intakeUserContext({ today, kind, messages, drafts = [], message = '', hasImage = false, history = [] }:any) {
  const activeDrafts = hasImage ? [] : drafts.filter((draft:any) => !findExpenseDuplicate({
    ...draft, expenseDate: draft.expenseDate || draft.date
  }, history));
  let conversation:any[] = [];
  if (!hasImage && !drafts.length && Array.isArray(messages)) {
    const turns = messages.filter(entry => entry?.role === 'user' || entry?.role === 'assistant');
    // The client may have already persisted the current turn before calling intake.
    if (turns.at(-1)?.role === 'user' && String(turns.at(-1).text || '').trim() === message.trim()) turns.pop();
    const previous = turns.at(-1);
    // A saved, discarded, errored or staged expense ends the prior extraction.
    // Only a clarification without a draft (e.g. a budget question) needs prior input.
    if (previous?.role === 'assistant' && (!previous.kind || previous.kind === 'text')
      && /\?|\btell me\b|\bplease\b/i.test(String(previous.text || ''))
      && !/^(?:Discarded|Skipped|Kept|Undone|Cancelled)\b/i.test(String(previous.text || ''))) {
      const prior = turns.at(-2);
      if (prior?.role === 'user') conversation = [{ role: 'user', text: String(prior.text || '').slice(0, 800) }];
    }
  }
  return { today, space: { kind }, conversation, drafts: activeDrafts, message };
}

export function findExpenseDuplicate(expense:any, history:any[]) {
  if (!(expense.amount > 0)) return null;
  const title = String(expense.merchant || '').trim().toLowerCase();
  const seller = String(expense.merchantName || '').trim().toLowerCase();
  return history.find(row => {
    if (row.amount_minor !== Math.round(expense.amount * 100)
      || row.currency !== (expense.currency || 'INR')
      || row.expense_date !== expense.expenseDate
      || ['declined', 'voided'].includes(row.status)) return false;
    const oldTitle = String(row.merchant || '').trim().toLowerCase();
    const oldSeller = String(row.intake_suggestions?.merchant_name || '').trim().toLowerCase();
    return Boolean(title && title === oldTitle) || Boolean(seller && seller === (oldSeller || oldTitle));
  })?.id || null;
}
export function intakeModelRequest(instruction:string,parts:any[]){return {systemInstruction:{parts:[{text:instruction}]},contents:[{parts}],generationConfig:{responseMimeType:'application/json',temperature:0.1,maxOutputTokens:4096}}}
export function normalizeIntake(parsed:any,{today,pending=[],history=[],version='v1'}:any){
   const title=(e:any)=>version==='v3-description'?e.description||e.merchant:e.merchant;
   if(!Array.isArray(parsed.expenses)||parsed.expenses.length>30)throw Error('Invalid intake');
   if(parsed.draftAction==='append'){
    const same=(a:any,b:any)=>String(title(a)).toLowerCase()===String(title(b)).toLowerCase()&&a.amount===b.amount&&(a.expenseDate||a.date||today)===(b.expenseDate||b.date||today);
    parsed.expenses=[...pending.filter((p:any)=>!parsed.expenses.some((e:any)=>same(p,e))),...parsed.expenses];
    if(parsed.expenses.length>30)throw Error('Too many draft expenses');
   }
   const text=(value:unknown,max=160)=>typeof value==='string'?value.trim().slice(0,max):null;
   const number=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?value:null;
   parsed.expenses=parsed.expenses.map((e:any)=>({
    merchant:text(title(e))||text(e.category)||'Expense',merchantName:text(e.merchantName),subcategory:text(e.subcategory,80),note:text(e.note,600),
    receipt:e.receipt&&typeof e.receipt==='object'?{number:text(e.receipt.number,80),subtotal:number(e.receipt.subtotal),discount:number(e.receipt.discount),savings:number(e.receipt.savings),tax:number(e.receipt.tax),roundOff:number(e.receipt.roundOff),paymentMethod:text(e.receipt.paymentMethod,80)}:null,
    lineItems:Array.isArray(e.lineItems)?e.lineItems.slice(0,100).map((item:any)=>({name:text(item.name)||'Item',hsn:text(item.hsn,8),quantity:typeof item.quantity==='number'&&item.quantity>0?item.quantity:null,unitPrice:number(item.unitPrice),amount:number(item.amount),category:categories.includes(item.category)?item.category:categories.includes(e.category)?e.category:'Other'})):[],
    amount:typeof e.amount==='number'&&Number.isFinite(e.amount)&&e.amount>0?e.amount:null,currency:String(e.currency||'INR').toUpperCase(),category:categories.includes(e.category)?e.category:'Other',
    expenseDate:/^\d{4}-\d{2}-\d{2}$/.test(e.expenseDate||e.date)?e.expenseDate||e.date:today,
    duplicateOf:(history||[]).some(h=>h.id===e.duplicateOf&&h.amount_minor===Math.round(e.amount*100)&&h.currency===(e.currency||'INR')&&!['declined','voided'].includes(h.status))?e.duplicateOf:null,
    recurrence:['weekly','monthly'].includes(e.recurrence)?e.recurrence:null
   }));
   return ({expenses:parsed.expenses.map(withBreakdown),draftAction:['replace','update','append'].includes(parsed.draftAction)?parsed.draftAction:'update',nextQuestion:text(parsed.nextQuestion,600),reply:text(parsed.reply,600)});
}
