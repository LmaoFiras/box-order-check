import { financeRecordId } from './finance-records.mjs';

const fileIds = order => new Set([
  ...Object.values(order?.attachments || {}),
  ...(order?.lineItems || []).map(line => line.artwork)
].map(file => file?.id).filter(Boolean));

// Remove only records and files that no remaining job card references.
export function purgeOrder(store, id) {
  const index = store.orders.findIndex(order => order.id === id);
  if (index < 0) return [];
  const [removed] = store.orders.splice(index, 1);
  const financeId = financeRecordId(removed);
  if (!store.orders.some(order => financeRecordId(order) === financeId)) {
    store.finance = (store.finance || []).filter(record => record.id !== financeId);
  }
  const candidates = fileIds(removed);
  const retained = new Set(store.orders.flatMap(order => [...fileIds(order)]));
  const removedFiles = (store.files || []).filter(file => candidates.has(file.id) && !retained.has(file.id));
  const removedIds = new Set(removedFiles.map(file => file.id));
  store.files = (store.files || []).filter(file => !removedIds.has(file.id));
  return removedFiles;
}
