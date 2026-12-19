import { createHash } from 'node:crypto';
import { customerKey } from './team-policy.mjs';

const legacyId = (key, owner) => 'client-' + createHash('sha256').update(owner + '\0' + key).digest('hex').slice(0,32);
const text = (value, max = 300) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0,max) : '';

// Project only client details and order references. Payment and document data
// never enter this view. Legacy orders receive a stable ID until first edited.
export function clientRows(store) {
  const rows = new Map();
  const group = (key, owner) => `${owner}\0${key}`;
  for (const client of store.clients || []) {
    if (!client.key || !client.id) continue;
    const ownerId = client.ownerId || '';
    rows.set(group(client.key, ownerId), { id:client.id, key:client.key, ownerId, introducedById:client.introducedById || '', name:text(client.name),
      trn:text(client.trn), contact:text(client.contact), address:text(client.address), revision:client.revision ?? 1, orders:[] });
  }
  for (const order of store.orders || []) {
    if (order.status === 'Deleted') continue;
    const name = text(order.customer || order.jobOrderDetails?.customerName);
    const key = customerKey(name), ownerId = order.ownerId || '';
    if (!key) continue;
    const k = group(key,ownerId);
    if (!rows.has(k)) rows.set(k, { id:legacyId(key,ownerId), key, ownerId, introducedById:order.createdById || '', name, trn:'', contact:'', address:'', revision:1, orders:[] });
    const row = rows.get(k);
    row.name ||= name; row.trn ||= text(order.companyTrn); row.contact ||= text(order.companyContact); row.address ||= text(order.customerAddress);
    row.orders.push({ id:order.id, poNumber:text(order.jobOrderDetails?.lpoNumber,80), poDate:text(order.jobOrderDetails?.lpoDate,40), status:text(order.status,40) });
  }
  return [...rows.values()].map(row => ({ ...row, name:row.name || 'Unnamed client' }));
}

export function clientInput(value) {
  return Object.fromEntries(['trn','contact','address'].filter(key=>Object.hasOwn(value || {},key)).map(key=>[key,text(value[key])]));
}
