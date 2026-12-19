import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesOrderFilter, workspaceOrderProgress } from '../src/orderFilters.mjs';

test('status cards and the order list share the same filter rules', () => {
  const orders = ['Generated','Needs review','Approved','In production','Returned','Completed','On hold','Deleted']
    .map((status, index) => ({status, due: index < 3 ? '2026-12-18' : '2026-12-21'}));
  assert.deepEqual(workspaceOrderProgress(orders, '2026-12-19'), {
    statuses:{total:7,open:5,awaitingProduction:1,needsReview:2,inProduction:1,returned:1,completed:1}, overdue:3
  });
  assert.equal(orders.filter(order => matchesOrderFilter(order,'All orders')).length,7);
  assert.equal(orders.filter(order => matchesOrderFilter(order,'Deleted')).length,1);
  assert.equal(matchesOrderFilter(orders[0],'Needs review'),true);
  assert.deepEqual(orders.filter(order=>matchesOrderFilter(order,'Awaiting production')),[orders[2]]);
  assert.equal(matchesOrderFilter(orders[3],'Awaiting production'),false);
});
