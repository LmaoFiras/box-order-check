// Readability guard only: these signals never authorize manufacturing.
const lineText = value => typeof value === 'string' ? value.trim() : '';
const positiveQuantity = value => {
  const text = String(value ?? '').trim();
  const m = /^(\d[\d,]*(?:\.\d+)?)\s*(?:pcs?|pieces|nos?|units?|boxes?|cartons?|ea(?:ch)?)?$/i.exec(text);
  return Boolean(m && Number.isFinite(Number(m[1].replaceAll(',',''))) && Number(m[1].replaceAll(',','')) > 0);
};
const boxSize = value => /\b\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*(?:mm|cm)\b/i.test(lineText(value));
export function hasReadableProducts(lines) {
  return Array.isArray(lines) && lines.some(line => {
    if (!line || typeof line !== 'object') return false;
    const code = lineText(line.itemCode);
    const size = boxSize(line.size);
    const description = lineText(line.description);
    const product = code.length >= 2 ||
      (/\p{L}/u.test(description) && !/^(?:purchase order|subtotal|grand total|tax|vat|unknown|unidentified product|payment terms)(?:\s*$|\s*[:|])/i.test(description));
    return positiveQuantity(line.quantity) && (product || size) || product && size;
  });
}
export const intakeProblem = (code, message) => Object.assign(new Error(message),{intakeCode:code,code});
export function checkIntakeFile(file, ai = false) {
  if (!file?.size) throw intakeProblem('unreadable','The file is empty.');
  if (file.size > (ai ? 14 : 20)*1024*1024) throw intakeProblem('file-size','PO file exceeds the upload limit.');
}
