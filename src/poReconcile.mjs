import { dimensionTriple } from './dimensions.mjs';
import { customerNameKey, isoDate } from './customerIdentity.mjs';

const textKey = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const numeric = value => {
  const match = String(value || '').match(/^\s*([\d,]+(?:\.\d+)?)/);
  return match ? Number(match[1].replace(/,/g, '')) : null;
};

// Compare two readings before accepting the AI result. Differences remain visible
// on the draft and require source verification.
export function reconcilePoReads(local, ai) {
  const a = local?.extractedPo || {}, b = ai?.extractedPo || {};
  const warnings = [...(a.warnings || []), ...(b.warnings || [])];
  for (const field of ['customer', 'poNumber', 'companyTrn', 'poDate', 'deliveryDate']) {
    const normalize = field === 'customer' ? customerNameKey :
      field.endsWith('Date') ? value => isoDate(value) || textKey(value) : textKey;
    if (a[field] && b[field] && normalize(a[field]) !== normalize(b[field])) {
      warnings.push(`The local and AI readings disagree on ${field}. Check the original PO.`);
    }
  }
  const localLines = local?.lineItems || [], aiLines = ai?.lineItems || [];
  if (localLines.length && aiLines.length !== localLines.length) {
    warnings.push('The local and AI readings disagree on the number of product lines. Check every row.');
  }
  if (localLines.length === aiLines.length) {
    aiLines.forEach((line, i) => {
      const other = localLines[i];
      for (const field of ['quantity', 'rate', 'amount']) {
        const x = numeric(other[field]), y = numeric(line[field]);
        if (x !== null && y !== null && Math.abs(x - y) > 0.0001) {
          warnings.push(`Line ${i + 1}: the local and AI readings disagree on ${field}. Check the PO.`);
        }
      }
      const x = dimensionTriple(other.size || other.description)?.size;
      const y = dimensionTriple(line.size || line.description)?.size;
      if (x && y && x !== y) warnings.push(`Line ${i + 1}: the local and AI dimensions disagree. Check the PO.`);
      if (other.itemCode && line.itemCode && textKey(other.itemCode) !== textKey(line.itemCode)) {
        warnings.push(`Line ${i + 1}: the local and AI item codes disagree. Check the PO.`);
      }
    });
  }
  const extractedPo = { ...a, ...Object.fromEntries(Object.entries(b).filter(([k,v]) =>
    !['lineItems','warnings'].includes(k) && v)), warnings: [...new Set(warnings)] };
  const preferred = aiLines.length >= localLines.length ? aiLines : localLines;
  extractedPo.lineItems = preferred.map((line, index) => {
    const other = localLines.length === aiLines.length
      ? (preferred === aiLines ? localLines[index] : aiLines[index]) : null;
    if (!other || (line.itemCode && other.itemCode && textKey(line.itemCode) !== textKey(other.itemCode))) return line;
    return { ...other, ...Object.fromEntries(Object.entries(line).filter(([,v]) => Boolean(v))) };
  });
  return { ...ai, text: local?.text || '', extractedPo, lineItems: extractedPo.lineItems };
}

export function aiReadFailed(local, message) {
  const extractedPo = { ...(local.extractedPo || {}), warnings: [
    ...(local.extractedPo?.warnings || []),
    `AI reading failed. Check the original PO before approval. ${message || ''}`.trim()
  ] };
  return { ...local, extractedPo };
}
