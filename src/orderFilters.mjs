import { dubaiDate, orderDueDate } from './deliveryDates.mjs';

export const orderFilters = ['All orders', 'Awaiting production', 'Needs review', 'Returned', 'In production', 'Completed', 'On hold'];

export function matchesOrderFilter(order, filter) {
  const status = order?.status;
  if (filter === 'Deleted') return status === 'Deleted';
  if (status === 'Deleted') return false;
  if (filter === 'All orders') return true;
  if (filter === 'Awaiting production') return status === 'Approved';
  if (filter === 'Needs review') return ['Needs review', 'Generated'].includes(status);
  return status === filter;
}

export function workspaceOrderProgress(orders, today = dubaiDate()) {
  const count = filter => orders.filter(order => matchesOrderFilter(order, filter)).length;
  const open = orders.filter(order=>!['Completed','On hold','Deleted'].includes(order.status));
  return {
    statuses: { total: count('All orders'), open: open.length, awaitingProduction:count('Awaiting production'), needsReview: count('Needs review'),
      inProduction: count('In production'), returned: count('Returned'), completed: count('Completed') },
    overdue: open.filter(order => orderDueDate(order) && orderDueDate(order) < today).length
  };
}
