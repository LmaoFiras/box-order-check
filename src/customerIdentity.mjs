export function customerNameKey(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ')
    .replace(/(?:\s+(?:l l c|llc|ltd|limited|inc|incorporated|co|company))+$/g, '').trim();
}
export { deliveryIso as isoDate } from './deliveryDates.mjs';
