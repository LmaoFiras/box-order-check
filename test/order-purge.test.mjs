import test from 'node:test';
import assert from 'node:assert/strict';
import { purgeOrder } from '../server/order-purge.mjs';
import { financeRecordId } from '../server/finance-records.mjs';

test('permanent deletion preserves shared PO records and files until the last card is removed', () => {
  const common={clientId:'client',sourcePoId:'po',attachments:{po:{id:'shared'}}};
  const first={...common,id:'one',lineItems:[{artwork:{id:'art'}}]};
  const second={...common,id:'two'};
  const other={id:'three',clientId:'other',attachments:{po:{id:'other-file'}}};
  const store={orders:[first,second,other],finance:[{id:financeRecordId(first)},{id:financeRecordId(other)}],
    files:[{id:'shared'},{id:'art'},{id:'other-file'}]};
  assert.deepEqual(purgeOrder(store,'one'),[{id:'art'}]);
  assert.deepEqual(store.orders.map(order=>order.id),['two','three']);
  assert.equal(store.finance.length,2);
  assert.deepEqual(purgeOrder(store,'two'),[{id:'shared'}]);
  assert.deepEqual(store.files,[{id:'other-file'}]);
  assert.deepEqual(store.finance,[{id:financeRecordId(other)}]);
  assert.deepEqual(purgeOrder(store,'missing'),[]);
});
