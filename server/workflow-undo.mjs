import { fail, verifyApproval } from './team-policy.mjs';

// Undo restores workflow metadata only, preserving order contents and private records.
const fields = ['status', 'risk', 'sourceVerified', 'decision', 'heldStatus', 'deletedStatus', 'deletedAt'];
const labels = {
  production: 'production start', completed: 'completion', approve: 'approval',
  return: 'return', hold: 'hold', resume: 'resume', delete: 'deletion', restore: 'restore'
};

export function workflowSnapshot(order) {
  return Object.fromEntries(fields.filter(key => Object.hasOwn(order, key)).map(key => [key, structuredClone(order[key])]));
}

export function rememberWorkflow(order, before, action, user) {
  if (!Object.hasOwn(labels, action)) throw new Error('Unknown workflow action.');
  order.workflowUndo = {
    before, action, actorId: user.id, actorRole: user.role,
    revision: order.revision ?? 1, afterStatus: order.status, at: new Date().toISOString()
  };
}

export function workflowUndoInfo(order, user) {
  const undo = order.workflowUndo;
  if (!undo || !Object.hasOwn(labels, undo.action) || undo.revision !== (order.revision ?? 1) || undo.afterStatus !== order.status) return null;
  const ownDecision = user.role === 'moderator' && undo.actorId === user.id &&
    ['approve', 'return'].includes(undo.action);
  if (user.role !== 'admin' && !ownDecision) return null;
  return { label: labels[undo.action], at: undo.at };
}

export function undoWorkflow(order, user) {
  if (!workflowUndoInfo(order, user)) fail(409, 'This action can no longer be undone. Reload the order to see its current state.');
  const undo = order.workflowUndo;
  const restored = { ...order };
  for (const key of fields) {
    if (Object.hasOwn(undo.before, key)) restored[key] = structuredClone(undo.before[key]);
    else delete restored[key];
  }
  if (['Approved', 'In production', 'Completed'].includes(restored.status)) verifyApproval(restored);
  delete restored.workflowUndo;
  restored.revision = (order.revision ?? 1) + 1;
  restored.updatedAt = new Date().toISOString();
  return { order: restored, action: undo.action };
}
