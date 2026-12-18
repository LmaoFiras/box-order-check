const normalized = value => String(value ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
const dimensions = value => (String(value ?? '').match(/\d+(?:\.\d+)?/g) || []).join('x');

export function applyReferenceSpecifications(card, references = []) {
  const line = card.lineItems?.[0];
  if (!line?.po?.itemCode || !line.po.size) return card;
  const reference = references.find(ref =>
    normalized(ref.poNumber) === normalized(card.jobOrderDetails?.lpoNumber) &&
    normalized(ref.customer) === normalized(card.customer) &&
    normalized(ref.itemCode) === normalized(line.po.itemCode) &&
    dimensions(ref.poSize) === dimensions(line.po.size));
  if (!reference) return card;
  const job = { ...line.job, ...reference.job };
  const productionReference = {
    jobId: reference.referenceName,
    dimensions: [job.boxLength, job.boxWidth, job.boxHeight],
    allowedBlankFields: reference.allowedBlankFields || []
  };
  const updated = { ...card,
    jobOrderDetails: { ...card.jobOrderDetails, ...reference.header },
    lineItems: [{ ...line, job, productionReference,
      referenceConflict: reference.designConflict || '', designConfirmed: false }] };
  const issues = (card.issues || []).filter(issue =>
    !/^(?:Line \d+: )?(?:ply or flute is not specified|printing, joint or paper combination needs a production specification|sheet and scoring sizes need production specifications|confirm whether the box dimensions are outside dimensions)/.test(issue));
  if (reference.designConflict) issues.push('Design conflict: ' + reference.designConflict);
  issues.push('Production fields copied from ' + reference.referenceName + '. Review before approval.');
  return { ...updated, issues: [...new Set(issues)], sourceVerified: false, status: 'Needs review', risk: 'medium' };
}
