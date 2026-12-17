import { generateContent } from './gemini.ts';

// General answers have no ledger context and cannot return expense actions.
export const generalAnswerModelV1 = 'gemini-3.1-flash-lite';
export const generalAnswerInstructionV1 = 'Answer the user’s standalone question plainly and briefly. State uncertainty when appropriate. You have no access to their account, receipts, live information, or tools. Don’t claim to read data or take actions. Return prose only.';

export function generalAnswerRequest(question: string) {
  return {
    systemInstruction: { parts: [{ text: generalAnswerInstructionV1 }] },
    contents: [{ parts: [{ text: question }] }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 768 },
  };
}

export function readGeneralAnswer(output: any): string | null {
  const candidate = output?.candidates?.[0];
  if (!candidate || (candidate.finishReason && candidate.finishReason !== 'STOP')) return null;
  const answer = (candidate.content?.parts || [])
    .filter((part: any) => !part?.thought && typeof part?.text === 'string')
    .map((part: any) => part.text).join('\n').trim();
  return answer && answer.length <= 4000 ? answer : null;
}

export async function answerGeneralQuestion(question: string) {
  const started = performance.now();
  try {
    const response = await generateContent(generalAnswerRequest(question), 12000, 5000, generalAnswerModelV1);
    const raw = await response.json();
    return { answer: response.ok ? readGeneralAnswer(raw) : null, status: response.status, usage: raw.usageMetadata, latencyMs: Math.round(performance.now() - started) };
  } catch {
    return { answer: null, status: null, latencyMs: Math.round(performance.now() - started) };
  }
}

const number = '(?:₹\\s*)?(\\d[\\d,]*(?:\\.\\d+)?)';
const amount = (text: string) => Number(text.replaceAll(',', ''));
const formats = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });

export function answerUtility(text: string) {
  const question = text.trim().replace(/[?.!]$/, '');
  const arithmetic = question.match(new RegExp(`^(?:(?:what is|what's|calculate|compute)\\s+)?${number}\\s*(\\+|−|–|-|\\*|×|x|\\/|÷|plus|minus|times|divided by)\\s*${number}$`, 'i'));
  const percentage = question.match(new RegExp(`^(?:(?:what is|what's|calculate)\\s+)?${number}\\s*%\\s+of\\s+${number}$`, 'i'));
  const split = question.match(new RegExp(`^split\\s+${number}\\s+(?:between|among|across|by)\\s+(\\d+)(?:\\s+(?:people|ways|members))?$`, 'i'));
  if (!arithmetic && !percentage && !split) return null;
  let result: number;
  if (arithmetic) {
    const [, first, operator, second] = arithmetic;
    const a = amount(first);
    const b = amount(second);
    switch (operator.toLowerCase()) {
      case '+': case 'plus': result = a + b; break;
      case '−': case '–': case '-': case 'minus': result = a - b; break;
      case '*': case '×': case 'x': case 'times': result = a * b; break;
      default: result = a / b;
    }
  } else if (percentage) {
    result = amount(percentage[1]) / 100 * amount(percentage[2]);
  } else {
    result = amount(split![1]) / amount(split![2]);
  }
  if (!Number.isFinite(result) || Math.abs(result) > 1e12) return 'I couldn’t calculate that with those values. Check the amounts and any divisor.';
  const formatted = (text.includes('₹') ? '₹' : '') + formats.format(result);
  return split ? formatted + ' per person before any rounding adjustments.' : formatted;
}

export function appHelp(text: string) {
  if (/^(?:help|what can you do|how does (?:this|tara|paisapulse) work)\b/i.test(text)) {
    return 'I can record expenses and receipts, help you review saved entries, and answer questions about your space’s spending.';
  }
  if (/^how (?:(?:do|can|should) i|to) (?:add|log|record|upload|attach|paste)\b.*\b(?:receipt|bill|expense|photo|pdf|purchase)\b/i.test(text)) {
    return 'Type what you spent, paste a receipt or screenshot, or use the paperclip to attach a file. Review the details before saving a receipt.';
  }
  if (/^how (?:(?:do|can|should) i|to) (?:fix|edit|change|remove|undo|correct|reverse)\b.*\b(?:amount|expense|duplicate|entry|payment)\b/i.test(text)) {
    return 'Open the saved entry in Activity. A space admin can correct or reverse it from its details. To find a duplicate, tell Tara the expense name.';
  }
  if (/^how (?:(?:do|can|should) i|to) (?:set|edit|change|update)\b.*\bbudget\b/i.test(text)) {
    return 'Open Home and choose Edit budget. Space admins can set a weekly or monthly amount. The spending total uses approved expenses.';
  }
  if (/^how (?:(?:do|can|should) i|to) (?:invite|add)\b.*\b(?:member|people|someone|person)\b/i.test(text)) {
    return 'Open People in the relevant space. A space admin can invite someone by phone number.';
  }
  if (/\bwhat (?:is|does) (?:a |an |the )?(?:pending|awaiting approval)\b|\bwhy (?:is|are) .+\bpending\b/i.test(text)) {
    return 'A pending expense is waiting for a space admin to review it. Approved entries count toward spending totals.';
  }
  return null;
}

export function isLedgerQuestion(text: string) {
  return /^(?:who paid|which (?:expense|receipt|transaction)|what (?:did|have) (?:i|we) spend)\b/i.test(text) || /\b(?:my|our|this space|this account|ledger|saved|approved|pending|submitted|shared fund)\b.*\b(?:expenses?|spend(?:ing)?|spent|transactions?|budget|balance|receipt|payments?)\b|\b(?:expenses?|spend(?:ing)?|spent|transactions?|budget|balance|receipt|payments?)\b.*\b(?:my|our|this space|this account|ledger|saved|approved|pending|submitted)\b/i.test(text);
}

export function isGeneralQuestion(text: string) {
  return /^(?:please\s+)?(?:who|what|why|where|when|how|which|is|are|can|could|would|should|tell me|show me|list|find|explain|write|solve|calculate|compute|give me|translate|summari[sz]e|capital of|meaning of|difference between)\b/i.test(text) || /\?\s*$/.test(text);
}
