const clean = value => String(value ?? '').trim();
const number = value => {
  const match = clean(value).match(/^([\d,]+(?:\.\d+)?)\s*(?:pcs?|pieces|nos?|units?|boxes?|cartons?)?$/i);
  return match ? Number(match[1].replace(/,/g, '')) : NaN;
};

function labeled(text, labels) {
  const pattern = new RegExp('(?:^|[\\n|])[ \\t]*(?:' + labels + ')[ \\t]*[:#=|][ \\t]*([^\\n|]+)', 'i');
  const value = clean(text.match(pattern)?.[1]);
  return /^(?:P\.?O\.?\s*(?:no\.?|number|date)|L\.?P\.?O\.?\s*(?:no\.?|number|date)|delivery date|due date|printing|joint|paper combination)$/i.test(value) ? '' : value;
}

export function generateJob({ result, suggestions, id, now = new Date() }) {
  const text = clean(result.text);
  const poNumber = result.extractedPo?.poNumber || labeled(text, 'P\\.?O\\.?\\s*(?:no\\.?|number)|L\\.?P\\.?O\\.?\\s*(?:no\\.?|number)|purchase\\s+order\\s*(?:no\\.?|number)');
  const poDate = result.extractedPo?.poDate || labeled(text, 'P\\.?O\\.?\\s*date|L\\.?P\\.?O\\.?\\s*date|purchase\\s+order\\s+date');
  const dueValue = labeled(text, 'delivery\\s+date|due\\s+date|required\\s+by|ship\\s+date');
  const due = result.extractedPo?.deliveryDate || (/^(?:asap|immediate)$/i.test(dueValue) || (/\d/.test(dueValue) && /[a-z/.-]/i.test(dueValue)) ? dueValue : '');
  const customer = clean(suggestions.customer);
  const issues = [...(result.extractedPo?.warnings || [])];
  if (!customer) issues.push('Customer could not be identified from the PO.');
  if (!poNumber) issues.push('PO number could not be identified from the PO.');
  if (!due) issues.push('Delivery date could not be identified from the PO.');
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
    const boxDimensions = dimensions && !sheetSize ? dimensions : null;
    const board = po.board;
    const specText = [po.description, board].join(' ');
    const flute = clean(specText.match(/\b([A-Z]{1,2})\s*[- ]?flute\b/i)?.[1] || specText.match(/\b([ABC]\s*\+\s*[ABC])\b/i)?.[1]).toUpperCase();
    const ply = clean(specText.match(/\b(\d{1,2})\s*[- ]?ply\b/i)?.[1]);
    const detailText = sourceLines.length === 1 ? specText + '\n' + text : specText;
    const printing = clean(source.production?.printing) || labeled(detailText, 'printing|print\\s+specification');
    const joint = clean(source.production?.joint) || labeled(detailText, 'joint|joining');
    const paperCombination = clean(source.production?.paperCombination) || labeled(detailText, 'paper\\s+combination');
    const sheet = labeled(detailText, 'sheet\\s+size').match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
    const scoring = labeled(detailText, 'scoring\\s+size').match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
    const job = {
      itemCode: po.itemCode, description: po.description, size: boxDimensions ? po.size : '', board, quantity: po.quantity,
      boxLength: boxDimensions?.[1] || '', boxWidth: boxDimensions?.[2] || '', boxHeight: boxDimensions?.[3] || '',
      flute: clean(source.production?.flute) || flute, ply: clean(source.production?.ply) || ply,
      sheetWidth: clean(source.production?.sheetWidth) || sheet?.[1] || '', sheetLength: clean(source.production?.sheetLength) || sheet?.[2] || '',
      score1: clean(source.production?.score1) || scoring?.[1] || '', score2: clean(source.production?.score2) || scoring?.[2] || '', score3: clean(source.production?.score3) || scoring?.[3] || '',
      paperColor: clean(source.production?.paperColor), paperCombination, joint, printing, colorCount: '',
      deliveryMode: '', finishedQuantity: '', startingTime: '', endingTime: '', currentPrice: po.rate
    };
    const prefix = `Line ${index + 1}: `;
    if (!po.description) issues.push(prefix + 'description is missing.');
    if (!boxDimensions) issues.push(prefix + 'three box dimensions in mm are not clearly specified.');
    if (boxDimensions && Number(boxDimensions[1]) < Number(boxDimensions[2])) {
      issues.push(prefix + 'width exceeds length. Resolve the dimensions before approval.');
    }
    if (boxDimensions && !/\b(?:OD|outer|outside|external)\b/i.test(po.description)) issues.push(prefix + 'confirm whether the box dimensions are outside dimensions.');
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
    supplierTrn: clean(suggestions.supplierTrn), paymentDays: clean(suggestions.paymentDays),
    deliveryAddress: clean(suggestions.deliveryAddress), salesperson: clean(suggestions.salesperson),
    totalValue, tax: clean(suggestions.tax), netTotal: clean(suggestions.netTotal),
    jobOrderDetails: { customerName: customer, jobNo: id, lpoNumber: poNumber, lpoDate: poDate,
      jobDate: now.toISOString().slice(0, 10), location: clean(suggestions.deliveryAddress), deliveryDate: due },
    status: issues.length ? 'Needs review' : 'Generated', risk: issues.length ? 'medium' : 'low',
    lineItems, issues, generatedFromPo: true, sourceConfidence: result.confidence, sourceVerified: false
  };
}

export function validateReviewedJob(job) {
  const issues = [];
  const header = job.jobOrderDetails || {};
  for (const [key, label] of [['customerName', 'Customer'], ['lpoNumber', 'PO number'], ['deliveryDate', 'Delivery date']]) {
    if (!clean(header[key])) issues.push(label + ' is missing.');
  }
  if (!job.sourceVerified) issues.push('Confirm the extracted details against the original PO.');
  if (!job.lineItems?.length) issues.push('No product lines are present.');
  let subtotal = 0;
  for (const [index, line] of (job.lineItems || []).entries()) {
    const prefix = `Line ${index + 1}: `;
    const po = line.po || {}, spec = line.job || {};
    if (!clean(po.description)) issues.push(prefix + 'description is missing.');
    if (![spec.boxLength, spec.boxWidth, spec.boxHeight].every(v => Number.isFinite(number(v)) && number(v) > 0)) {
      issues.push(prefix + 'three outside box dimensions are required.');
    }
    if (number(spec.boxWidth) > number(spec.boxLength)) {
      issues.push(prefix + 'production width exceeds length. Resolve the dimensions before approval.');
    }
    const poDimensions = clean(po.size).match(/^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*mm$/i);
    if (poDimensions && Number(poDimensions[2]) > Number(poDimensions[1])) {
      issues.push(prefix + 'PO width exceeds length. Resolve the dimensions before approval.');
    }
    if (line.referenceConflict && !line.designConfirmed) issues.push(prefix + 'confirm the conflicting design against the source and reference.');
    for (const [key, label] of [['board', 'board'], ['flute', 'flute'], ['ply', 'ply'], ['printing', 'printing'], ['joint', 'joint'], ['paperCombination', 'paper combination']]) {
      if (line.productionReference?.allowedBlankFields?.includes(key)) continue;
      if (!clean(spec[key])) issues.push(prefix + label + ' is missing.');
    }
    if (![spec.sheetWidth, spec.sheetLength, spec.score1, spec.score2, spec.score3].every(v => number(v) > 0)) {
      issues.push(prefix + 'sheet and scoring sizes are required.');
    }
    if (!(number(po.quantity) > 0)) issues.push(prefix + 'PO quantity is invalid.');
    if (number(po.quantity) !== number(spec.quantity)) issues.push(prefix + 'job quantity differs from the PO.');
    if (po.rate && po.amount && Math.abs(number(po.quantity) * number(po.rate) - number(po.amount)) > 0.02) {
      issues.push(prefix + 'quantity × rate does not match the line amount.');
    }
    if (Number.isFinite(number(po.amount))) subtotal += number(po.amount);
    const dims = clean(po.size).match(/^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*mm$/i);
    const approved = line.productionReference?.dimensions;
    const matchesApproved = Array.isArray(approved) && approved.length === 3 &&
      [spec.boxLength, spec.boxWidth, spec.boxHeight].every((v, i) => number(v) === number(approved[i]));
    if (dims && !matchesApproved && [spec.boxLength, spec.boxWidth, spec.boxHeight].some((v, i) => number(v) !== Number(dims[i + 1]))) {
      issues.push(prefix + 'outside dimensions differ from the extracted PO dimensions.');
    }
  }
  if (job.totalValue && subtotal && Math.abs(number(job.totalValue) - subtotal) > 0.02) issues.push('PO subtotal does not match the line amounts.');
  return issues;
}

export function enforceDimensionRule(order) {
  const parse = value => {
    const match = clean(value).match(/^(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*mm$/i);
    return match ? [Number(match[1]), Number(match[2])] : null;
  };
  const lines = order.lineItems || [{ po: order.po, job: order.job }];
  const problems = [];
  lines.forEach((line, index) => {
    const spec = line.job || {};
    const dimensions = [
      [number(spec.boxLength), number(spec.boxWidth)],
      parse(spec.size), parse(line.po?.size)
    ];
    if (dimensions.some(pair => pair && Number.isFinite(pair[0]) && Number.isFinite(pair[1]) && pair[1] > pair[0])) {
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
      jobOrderDetails: { ...job.jobOrderDetails, jobNo: id },
      lineItems: [line], issues, status: issues.length ? 'Needs review' : job.status,
      poTotalValue: job.totalValue, totalValue: line.po.amount || '', tax: '', netTotal: ''
    };
  });
}

export function applyApprovedSpecifications(card, previousOrders) {
  const normalize = value => clean(value).toLowerCase().replace(/\s+/g, ' ');
  const line = card.lineItems?.[0];
  if (!line?.po?.itemCode || !line.po.size || !line.po.board) return card;
  const previous = previousOrders.find(order => order.sourceVerified &&
    normalize(order.customer) === normalize(card.customer) &&
    order.lineItems?.some(old => ['itemCode', 'size', 'board', 'description'].every(key =>
      normalize(old.po?.[key]) === normalize(line.po[key]))));
  const old = previous?.lineItems.find(item => ['itemCode', 'size', 'board', 'description'].every(key =>
    normalize(item.po?.[key]) === normalize(line.po[key])));
  if (!old?.job) return card;
  const keys = ['boxLength', 'boxWidth', 'boxHeight', 'flute', 'ply', 'sheetWidth', 'sheetLength',
    'score1', 'score2', 'score3', 'paperColor', 'paperCombination', 'joint', 'printing', 'colorCount'];
  const job = { ...line.job };
  for (const key of keys) if (clean(old.job[key])) job[key] = old.job[key];
  const productionReference = { jobId: previous.id, dimensions: [job.boxLength, job.boxWidth, job.boxHeight] };
  const updated = { ...card, lineItems: [{ ...line, job, productionReference }] };
  const remaining = validateReviewedJob({ ...updated, sourceVerified: true });
  const globalIssues = (card.issues || []).filter(issue => !/^Line [0-9]+:/.test(issue));
  return { ...updated, issues: [...new Set([...globalIssues, ...remaining]), 'Production specifications copied from ' + previous.id + '. Confirm the new PO before release.'],
    status: 'Needs review', risk: 'medium' };
}
