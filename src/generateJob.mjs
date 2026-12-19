import { currencyFrom } from './financeReports.mjs';

const clean = value => String(value ?? '').trim();
export const visibleExtractionIssues = issues => (Array.isArray(issues) ? issues : [])
  .filter(issue=>typeof issue==='string' && !/confirm whether the box dimensions are outside dimensions/i.test(issue));
const number = value => {
  const match = clean(value).match(/^([\d,]+(?:\.\d+)?)\s*(?:pcs?|pieces|nos?|units?|boxes?|cartons?)?$/i);
  return match ? Number(match[1].replace(/,/g, '')) : NaN;
};

function labeled(text, labels) {
  const pattern = new RegExp('(?:^|[\\n|])[ \\t]*(?:' + labels + ')[ \\t]*[:#=|][ \\t]*([^\\n|]+)', 'i');
  const value = clean(text.match(pattern)?.[1]);
  return /^(?:P\.?O\.?\s*(?:no\.?|number|date)|L\.?P\.?O\.?\s*(?:no\.?|number|date)|delivery date|due date|printing|joint|paper combination)$/i.test(value) ? '' : value;
}

export function generateJob({ result, suggestions, id }) {
  const text = clean(result.text);
  const poNumber = result.extractedPo?.poNumber || labeled(text, 'P\\.?O\\.?\\s*(?:no\\.?|number)|L\\.?P\\.?O\\.?\\s*(?:no\\.?|number)|purchase\\s+order\\s*(?:no\\.?|number)');
  const poDate = result.extractedPo?.poDate || labeled(text, 'P\\.?O\\.?\\s*date|L\\.?P\\.?O\\.?\\s*date|purchase\\s+order\\s+date');
  const dueValue = labeled(text, 'delivery\\s+date|due\\s+date|required\\s+by|ship\\s+date');
  const due = result.extractedPo?.deliveryDate || (/^(?:asap|immediate)$/i.test(dueValue) || (/\d/.test(dueValue) && /[a-z/.-]/i.test(dueValue)) ? dueValue : '');
  const customer = clean(suggestions.customer);
  const issues = visibleExtractionIssues(result.extractedPo?.warnings);
  if (!customer) issues.push('Customer could not be identified from the PO.');
  if (!poNumber) issues.push('PO number could not be identified from the PO.');
  if (!due && !result.lineItems?.some(line=>line.requestedDelivery)) issues.push('Delivery date could not be identified from the PO.');
  if (result.confidence != null && result.confidence < 90) {
    issues.push(`OCR confidence is ${result.confidence}%. Check the source PO.`);
  }
  const sourceLines = result.lineItems?.length ? result.lineItems : suggestions.lineItems || [];
  if (!sourceLines.length) issues.push('No reliable product lines were extracted.');
  const serialRows = text.split(/\r?\n/).filter(line => /^\s*\d{1,3}\s*\|/.test(line)).length;
  if (serialRows > sourceLines.length) issues.push('Some numbered PO rows may not have been extracted.');
  let subtotal = 0;
  const lineItems = (sourceLines.length ? sourceLines : [{}]).map((source, index) => {
    const po = Object.fromEntries(['itemCode', 'description', 'size', 'board', 'quantity', 'rate', 'amount'].map(key => [key, clean(source[key])]));
    const dimensions = po.size.match(/^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*mm$/i);
    const sheetSize = /\bsheet\s+size\b/i.test(po.description) && po.description.includes(po.size) && Boolean(po.size);
    const explicitInternal = source.dimensionType === 'internal' || /\b(?:internal|inside) (?:box )?(?:dimensions|measurements)\b/i.test(po.description);
    const boxDimensions = dimensions && !sheetSize && !explicitInternal ? dimensions : null;
    if(explicitInternal)po.dimensionType='internal';
    else if(source.dimensionType==='external')po.dimensionType='external';
    if(source.requestedDelivery)po.requestedDelivery=clean(source.requestedDelivery);
    if(source.sourceQuantity)po.sourceQuantity=clean(source.sourceQuantity);

    const board = po.board;
    const specText = [po.description, board, clean(source.sourceEvidence)].filter(Boolean).join('\n');
    const explicitFlute = labeled(specText, 'flute').match(/^([A-Z]{1,3}(?:\s*\+\s*[A-Z]{1,3})?)$/i)?.[1];
    const flute = clean(specText.match(/\b(?!ply\b)([A-Z]{1,3})[ \t]*[- ]?f[li]ute\b/i)?.[1] || specText.match(/\b([ABC]\s*\+\s*[ABC])\b/i)?.[1] || explicitFlute).toUpperCase();
    const ply = clean(specText.match(/\b(\d{1,2})\s*[- ]?ply\b/i)?.[1] || labeled(specText, 'ply').match(/^(\d{1,2})$/)?.[1]);
    const detailText = sourceLines.length === 1 ? specText + '\n' + text : specText;
    const printing = labeled(detailText, 'printing|print\\s+specification') || clean(specText.match(/\b(?:printed|unprinted)\b/i)?.[0]);
    const joint = labeled(detailText, 'joint|joining|join');
    const paperCombination = labeled(detailText, 'paper\\s+combination|paper\\s+comb');
    const sheet = detailText.match(/\bsheet\s+(?:size|dimensions?)(?:\s+[A-Z]{1,4})?\s*[:=-]?\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)(?:\s*(mm|cm)\b)?/i);
    const sheetScale = sheet?.[3]?.toLowerCase() === 'cm' ? 10 : 1;
    const scoring = labeled(detailText, 'scoring\\s+size').match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
    const labeledDimension = label => {
      const match = labeled(specText, label).match(/^(\d+(?:\.\d+)?)\s*(mm|cm)$/i);
      return match ? String(Number(match[1]) * (match[2].toLowerCase() === 'cm' ? 10 : 1)) : '';
    };
    const explicitColour = labeled(specText, 'paper\\s+colou?r');
    const job = {
      itemCode: po.itemCode, description: po.description, size: boxDimensions ? po.size : '', board, quantity: po.quantity,
      boxLength: boxDimensions?.[1] || '', boxWidth: boxDimensions?.[2] || '', boxHeight: boxDimensions?.[3] || '',
      flute, ply, sheetWidth: labeledDimension('sheet\\s+width') || (sheet ? String(Number(sheet[1]) * sheetScale) : ''),
      sheetLength: labeledDimension('sheet\\s+length') || (sheet ? String(Number(sheet[2]) * sheetScale) : ''),
      score1: labeledDimension('scoring\\s+size\\s+1') || scoring?.[1] || '',
      score2: labeledDimension('scoring\\s+size\\s+2') || scoring?.[2] || '',
      score3: labeledDimension('scoring\\s+size\\s+3') || scoring?.[3] || '',
      paperColor: /^(?:brown|white|both)$/i.test(explicitColour) ? explicitColour : clean(specText.match(/\b(?:brown|white)\b/i)?.[0]),
      paperCombination, joint, printing, colorCount: labeled(specText, 'number\\s+of\\s+colou?rs|colou?r\\s+count').match(/^(\d+)$/)?.[1] || '',
      deliveryMode: labeled(specText, 'delivery\\s+mode'), finishedQuantity: '', startingTime: '', endingTime: '', currentPrice: ''
    };
    const prefix = `Line ${index + 1}: `;
    if (!po.description) issues.push(prefix + 'description is missing.');
    if (explicitInternal) issues.push(prefix + 'The PO specifies internal dimensions. Enter the production dimensions separately.');
    else if (!boxDimensions) issues.push(prefix + 'three box dimensions in mm are not clearly specified.');
    if (boxDimensions && Number(boxDimensions[1]) < Number(boxDimensions[2])) {
      issues.push(prefix + 'width exceeds length. Resolve the dimensions before approval.');
    }
    if (!board) issues.push(prefix + 'board specification is missing.');
    if (!Number.isFinite(number(po.quantity)) || number(po.quantity) <= 0) issues.push(prefix + 'quantity is missing or invalid.');
    if (!job.ply || !job.flute) issues.push(prefix + 'ply or flute is not specified.');
    if (!printing || !joint || !paperCombination) issues.push(prefix + 'printing, joint or paper combination needs a production specification.');
    if (!job.sheetWidth || !job.sheetLength || !job.score1 || !job.score2 || !job.score3) issues.push(prefix + 'sheet and scoring sizes need production specifications.');
    if (po.rate && po.amount) {
      const quantity = number(po.quantity), rate = number(po.rate), amount = number(po.amount);
      if (![quantity, rate, amount].every(Number.isFinite) || Math.abs(quantity * rate - amount) > 0.02) {
        issues.push(prefix + 'quantity × rate does not match the line amount.');
      }
    }
    if (Number.isFinite(number(po.amount))) subtotal += number(po.amount);
    return { lineId: `${id}-line-${index + 1}`, po, job, artwork: null };
  });
  const totalValue = clean(suggestions.totalValue);
  if (totalValue && subtotal && Number.isFinite(number(totalValue)) && Math.abs(number(totalValue) - subtotal) > 0.02) {
    issues.push('PO subtotal does not match the extracted line amounts.');
  }
  return {
    id, customer: customer || 'Unknown customer', supplier: clean(suggestions.supplier),
    product: lineItems.length === 1 ? lineItems[0].po.description || 'Unidentified product' : `${lineItems.length} product lines`,
    due, companyContact: clean(suggestions.companyContact), companyTrn: clean(suggestions.companyTrn),
    supplierTrn: clean(suggestions.supplierTrn), customerAddress: clean(suggestions.customerAddress), paymentDays: clean(suggestions.paymentDays),
    paymentTermsText: clean(labeled(text, 'payment\\s+terms?|terms\\s+of\\s+payment')).slice(0,250),
    deliveryAddress: clean(suggestions.deliveryAddress), salesperson: clean(suggestions.salesperson),
    totalValue, tax: clean(suggestions.tax), netTotal: clean(suggestions.netTotal),
    currency: currencyFrom(suggestions.currency) || currencyFrom(text),
    jobOrderDetails: { customerName: customer, jobNo: '', lpoNumber: poNumber, lpoDate: poDate,
      jobDate: '', location: clean(suggestions.deliveryAddress), deliveryDate: due },
    status: issues.length ? 'Needs review' : 'Generated', risk: issues.length ? 'medium' : 'low',
    lineItems, issues, generatedFromPo: true, sourceConfidence: result.confidence, sourceVerified: false
  };
}

export const reviewLineTarget = (index, side, field) => `line-${index + 1}-${side}-${field}`;

export function reviewJobChecks(job, { includeEditorChecks = false } = {}) {
  const issues = [];
  const header = job.jobOrderDetails || {};
  const add = (code, message, target) => issues.push({ code, message, target });
  for (const [key, label] of [['customerName', 'Customer'], ['lpoNumber', 'PO number'], ['deliveryDate', 'Delivery date']]) {
    if (!clean(header[key])) add(key,label + ' is missing.',`header-${key}`);
  }
  if (!job.sourceVerified) add('source-verified','Confirm the extracted details against the original PO.','source-confirm');
  if (!job.lineItems?.length) add('no-lines','No product lines are present.','add-line');
  let subtotal = 0;
  for (const [index, line] of (job.lineItems || []).entries()) {
    const prefix = `Line ${index + 1}: `;
    const po = line.po || {}, spec = line.job || {};
    const lineIssue = (code, text, side, field) => add(`${index + 1}-${code}`,prefix+text,reviewLineTarget(index,side,field));
    if (!clean(po.description)) lineIssue('description','description is missing.','po','description');
    const dimsKeys = ['boxLength','boxWidth','boxHeight'];
    const badDim = dimsKeys.find(key => { const value=number(spec[key]); return !Number.isFinite(value) || value <= 0; });
    if (badDim) lineIssue('missing-dimensions','three box dimensions are required.','job',badDim);
    if (number(spec.boxWidth) > number(spec.boxLength) || includeEditorChecks && dimensionConflict(line).production) {
      lineIssue('production-width','production width exceeds length. Resolve the dimensions before approval.','job','boxWidth');
    }
    const poDimensions = clean(po.size).match(/^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*mm$/i);
    if (poDimensions && Number(poDimensions[2]) > Number(poDimensions[1])) {
      lineIssue('po-width','PO width exceeds length. Resolve the dimensions before approval.','po','size');
    }
    if (!(number(po.quantity) > 0)) lineIssue('po-quantity','PO quantity is invalid.','po','quantity');
    if (!(number(spec.quantity) > 0) || !Number.isInteger(number(spec.quantity))) {
      lineIssue('job-quantity','a positive whole production quantity is required.','job','quantity');
    } else if (number(po.quantity) !== number(spec.quantity)) lineIssue('job-quantity','job quantity differs from the PO.','job','quantity');
    if (po.rate && po.amount && Math.abs(number(po.quantity) * number(po.rate) - number(po.amount)) > 0.02) {
      lineIssue('po-amount','quantity × rate does not match the line amount.','po','amount');
    }
    if (Number.isFinite(number(po.amount))) subtotal += number(po.amount);
    const differing = poDimensions && po.dimensionType !== 'internal' &&
      dimsKeys.find((key,i) => number(spec[key]) !== Number(poDimensions[i + 1]));
    if (differing) lineIssue('dimension-mismatch','production dimensions differ from the extracted PO dimensions.','job',differing);
  }
  if (job.totalValue && subtotal && Math.abs(number(job.totalValue) - subtotal) > 0.02) {
    add('po-subtotal','PO subtotal does not match the line amounts.','po-subtotal');
  }
  return issues;
}

export function validateReviewedJob(job) {
  return reviewJobChecks(job).map(issue => issue.message);
}

function sizePair(value) {
  const match = clean(value).match(/^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*mm$/i);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

export function dimensionConflict(line = {}) {
  const spec = line.job || {};
  const explicit = [number(spec.boxLength), number(spec.boxWidth)];
  const production = explicit.every(Number.isFinite) ? explicit : sizePair(spec.size);
  const po = sizePair(line.po?.size);
  const invalid = pair => Boolean(pair && pair[1] > pair[0]);
  return { production: invalid(production), po: invalid(po) };
}

export function hasOrderDimensionConflict(order) {
  return (order?.lineItems || [{ po: order?.po, job: order?.job }])
    .some(line => { const conflict = dimensionConflict(line); return conflict.production || conflict.po; });
}

export function hasRequiredProductionFields(order) {
  const lines=order?.lineItems || [];
  return lines.length>0 && lines.every(({job={}})=>{
    const quantity=number(job.quantity);
    return Number.isInteger(quantity) && quantity>0 &&
      ['boxLength','boxWidth','boxHeight'].every(key=>Number.isFinite(number(job[key])) && number(job[key])>0);
  });
}

export function enforceDimensionRule(order) {
  const lines = order.lineItems || [{ po: order.po, job: order.job }];
  const problems = [];
  lines.forEach((line, index) => {
    const conflict = dimensionConflict(line);
    if (conflict.production || conflict.po) {
      problems.push('Line ' + (index + 1) + ': width exceeds length. Resolve the dimensions before approval.');
    }
  });
  return problems.length ? { ...order, status: 'Needs review', risk: 'high',
    issues: [...new Set([...(order.issues || []), ...problems])] } : order;
}

export function splitJobCards(job) {
  if (!job.lineItems?.length) return [job];
  return job.lineItems.map((line, index) => {
    const id = job.lineItems.length === 1 ? job.id : `${job.id}-${index + 1}`;
    const prefix = `Line ${index + 1}: `;
    const issues = (job.issues || []).filter(issue => !/^Line \d+:/.test(issue) || issue.startsWith(prefix))
      .map(issue => issue.startsWith(prefix) ? 'Line 1: ' + issue.slice(prefix.length) : issue);
    return {
      ...job, id, sourcePoId: job.id, sourceLineNumber: index + 1,
      product: line.po.description || 'Unidentified product',
      due: line.po.requestedDelivery || job.due,
      jobOrderDetails: { ...job.jobOrderDetails, deliveryDate: line.po.requestedDelivery || job.jobOrderDetails?.deliveryDate || '' },
      lineItems: [line], issues, status: issues.length ? 'Needs review' : job.status,
      poTotalValue: job.totalValue, totalValue: line.po.amount || '', tax: '', netTotal: ''
    };
  });
}

// Older drafts may contain values imported from a reference sheet.
export function rebuildImportedCard(order) {
  if (!order.generatedFromPo || !order.lineItems?.some(line => line.productionReference || line.referenceConflict)) return order;
  const previous = { ...order };
  delete previous.previousDraft;
  const extractedPo = {
    customer: order.customer, supplier: order.supplier,
    poNumber: order.jobOrderDetails?.lpoNumber, poDate: order.jobOrderDetails?.lpoDate,
    deliveryDate: order.due, deliveryAddress: order.deliveryAddress,
    lineItems: order.lineItems.map(line => ({ ...line.po }))
  };
  const rebuilt = generateJob({ id: order.id, result: { text: '', extractedPo, lineItems: extractedPo.lineItems }, suggestions: extractedPo });
  return { ...order, ...rebuilt, sourcePoId: order.sourcePoId, sourceLineNumber: order.sourceLineNumber,
    lineItems: rebuilt.lineItems.map((line, index) => ({ ...line, lineId: order.lineItems[index]?.lineId || line.lineId })),
    status: 'Needs review', previousDraft: previous,
    issues: ['Rebuilt from the saved PO. Check the extracted fields before approval.', ...rebuilt.issues] };
}

