import test from 'node:test';
import assert from 'node:assert/strict';
import { generateJob, splitJobCards, applyApprovedSpecifications } from '../src/generateJob.mjs';
import { readPoWithAi, poSchema } from '../server/ai.mjs';

const po = {
  customer: 'Example', poNumber: 'PO-1', deliveryDate: 'Friday', totalValue: '30',
  lineItems: [
    { itemCode: 'A', description: 'Carton A 100 x 200 x 300 mm OD', size: '100 x 200 x 300 mm', board: '3 ply B flute', quantity: '2', rate: '5', amount: '10' },
    { itemCode: 'B', description: 'Carton B 200 x 300 x 400 mm OD', size: '200 x 300 x 400 mm', board: '5 ply BC flute', quantity: '4', rate: '5', amount: '20', production: { joint: 'Pin', sheetWidth: '900' } }
  ]
};
test('each product receives its own job number and independent specifications', () => {
  const job = generateJob({ id: 'JOB-1', result: { text: '', extractedPo: po, lineItems: po.lineItems }, suggestions: po });
  const cards = splitJobCards(job);
  assert.deepEqual(cards.map(c => c.id), ['JOB-1-1', 'JOB-1-2']);
  assert.deepEqual(cards.map(c => c.lineItems[0].po.itemCode), ['A', 'B']);
  assert.equal(cards[1].lineItems[0].job.boxLength, '200');
  assert.equal(cards[1].lineItems[0].job.joint, 'Pin');
  assert.equal(cards[0].totalValue, '10');
  assert.ok(!cards[0].issues.some(i => i.startsWith('Line 2:')));
});
test('AI uses structured output and preserves separate lines', async () => {
  let request;
  const result = await readPoWithAi({
    filename: 'example.pdf', dataUrl: 'data:application/pdf;base64,YQ==', apiKey: 'test',
    fetcher: async (_, options) => {
      request = JSON.parse(options.body);
      return { ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(po) }] }] }) };
    }
  });
  assert.equal(request.input[0].content[0].type, 'input_file');
  assert.deepEqual(request.text.format.schema, poSchema);
  assert.equal(result.lineItems.length, 2);
});
test('AI errors do not produce a job', async () => {
  await assert.rejects(readPoWithAi({ filename: 'example.png', dataUrl: 'data:image/png;base64,YQ==', apiKey: 'test',
    fetcher: async () => ({ ok: false }) }), /OpenAI could not read/);
});
test('only matching reviewed products reuse production dimensions', () => {
  const card = splitJobCards(generateJob({ id: 'NEW', result: { text: '', extractedPo: po, lineItems: po.lineItems }, suggestions: po }))[0];
  const previous = structuredClone(card);
  previous.id = 'OLD';
  previous.sourceVerified = true;
  previous.lineItems[0].job.boxLength = '105';
  previous.lineItems[0].job.joint = 'Pin';
  const reused = applyApprovedSpecifications(card, [previous]);
  assert.equal(reused.lineItems[0].job.boxLength, '105');
  assert.equal(reused.lineItems[0].productionReference.jobId, 'OLD');
  assert.equal(applyApprovedSpecifications(card, [{ ...previous, sourceVerified: false }]), card);
});
