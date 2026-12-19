export const wholeDisplay = value => String(value ?? '').replace(/(\d+)\.0+(?=\D|$)/g, '$1');
export const quantityDisplay = value => {
  const text = wholeDisplay(value).replace(/(\.\d*?[1-9])0+(?=\D|$)/g, '$1');
  return text.replace(/^([\d,]+(?:\.\d+)?)/, number => formatQuantityNumber(number));
};
export function formatQuantityNumber(value) {
  const raw = String(value ?? '').replace(/,/g, '');
  if (!/^\d*(?:\.\d*)?$/.test(raw)) return '';
  const [integer, fraction] = raw.split('.');
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction === undefined ? '' : '.' + fraction);
}
// Imported quantities can include units. Production inputs retain only the number.
export function numericFieldValue(value, whole=false) {
  const raw=String(value ?? '').replace(/,/g,'').trim();
  const match=raw.match(/^\d+(?:\.\d+)?/);
  if (!match || whole && !/^\d+(?:\.0+)?$/.test(match[0])) return '';
  return whole ? match[0].split('.')[0] : match[0];
}
export function numericEdit(value, whole=false) {
  const raw=String(value ?? '').replace(/,/g,'');
  return (whole ? /^\d*$/ : /^\d*(?:\.\d*)?$/).test(raw) ? raw : null;
}
export const quantityNumberDisplay = value => formatQuantityNumber(numericFieldValue(value)) || '—';
export const moneyDisplay = value => String(value ?? '').replace(/(\d+\.\d*?[1-9])0+(?=\D|$)/g, '$1').replace(/(\d+)\.0+(?=\D|$)/g, '$1');
export const dimensionFields = new Set(['boxLength','boxWidth','boxHeight','sheetWidth','sheetLength','score1','score2','score3']);
export const plyOptions = Array.from({length:11}, (_, index) => String(index + 1));
export function plyOption(value) {
  const match = String(value ?? '').trim().match(/^(\d{1,2})(?:\s*[- ]?\s*ply)?$/i);
  return match && plyOptions.includes(String(Number(match[1]))) ? String(Number(match[1])) : '';
}
export function jointOption(value) {
  const text = String(value || '').toLowerCase();
  if (text.includes('both') || (text.includes('glue') && text.includes('pin'))) return 'Both';
  if (text.includes('glue')) return 'Glue';
  if (text.includes('pin')) return 'Pin';
  return '';
}

export function paperColourOption(value) {
  const text = String(value || '').toLowerCase().trim();
  if (text === 'both' || (text.includes('brown') && text.includes('white'))) return 'Both';
  if (text === 'brown') return 'Brown';
  if (text === 'white') return 'White';
  return '';
}
