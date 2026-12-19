import { dubaiDate, orderDueDate } from './deliveryDates.mjs';

export const workFilters = [
  ['action', 'Needs my action'],
  ['overdue', 'Overdue'],
  ['missing', 'No due date'],
  ['all', 'All open']
];
const validRoles = new Set(['sales', 'moderator', 'admin']);
const pending = new Set(['Needs review', 'Generated']);
const allowedText = value => typeof value === 'string' ? value.trim() : '';

function nextAction(order, role) {
  if (order.status === 'Returned') {
    if (role === 'sales') return ['Correct and resubmit', true, 0];
    if (role === 'admin' && !order.ownerId) return ['Assign a salesperson', true, 0];
    return ['Waiting for salesperson corrections', false, 4];
  }
  if (pending.has(order.status)) {
    if (order.sourceVerified !== true) {
      if (role === 'sales') return ['Check against the PO', true, 1];
      if (role === 'admin' && !order.ownerId) return ['Assign a salesperson or check the PO', true, 1];
      return ['Waiting for PO verification', false, 4];
    }
    if (role === 'sales') return ['Waiting for moderator review', false, 4];
    return ['Review order', true, 1];
  }
  if (order.status === 'Approved') {
    return role === 'admin' ? ['Start production', true, 2] : ['Waiting for production', false, 5];
  }
  if (order.status === 'In production') {
    return role === 'admin' ? ['Check and close production', true, 3] : ['In production', false, 5];
  }
  return ['Check order status', false, 6];
}

// The input is already authorized on the server. Sales ownership is also
// checked here defensively. The result does not copy the order or its finances.
export function workItems(orders, viewer, now = new Date()) {
  if (!viewer?.id || !validRoles.has(viewer.role)) return [];
  const today = dubaiDate(now);
  return (Array.isArray(orders) ? orders : [])
    .filter(o => o && typeof o.id === 'string' && !['Completed','On hold','Deleted'].includes(o.status) &&
      (viewer.role !== 'sales' || o.ownerId === viewer.id))
    .map(o => {
      const [action, actionable, rank] = nextAction(o, viewer.role);
      const due = orderDueDate(o);
      return {
        id: o.id, customer: allowedText(o.customer) || 'Unnamed client',
        po: allowedText(o.jobOrderDetails?.lpoNumber),
        status: allowedText(o.status) || 'Unknown', action, actionable, rank,
        due, overdue: Boolean(due && due < today), dueToday: Boolean(due && due === today),
        returnReason: o.status === 'Returned' && o.decision?.action === 'return'
          ? allowedText(o.decision.reason) : ''
      };
    }).sort((a,b) =>
      Number(b.overdue) - Number(a.overdue) ||
      Number(b.actionable) - Number(a.actionable) ||
      (a.due || '9999-99-99').localeCompare(b.due || '9999-99-99') ||
      a.rank - b.rank || a.id.localeCompare(b.id));
}

export function matchesWorkFilter(item, filter) {
  if (filter === 'action') return item.actionable;
  if (filter === 'overdue') return item.overdue;
  if (filter === 'missing') return !item.due;
  return filter === 'all';
}
