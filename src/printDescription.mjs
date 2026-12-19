import { dimensionTriple } from './dimensions.mjs';

const clean = value => String(value || '').replace(/\s+/g, ' ').trim();

function structuredSummary(text, limit) {
  const words = text.split(' ');
  const counts = new Map();
  let best = '';
  for (let i = 0; i < words.length; i++) {
    for (let n = 3; n <= 6 && i + n <= words.length; n++) {
      const phrase = words.slice(i, i+n);
      if (!phrase.every(word => /^[a-z]{2,}$/i.test(word))) continue;
      const key = phrase.join(' ').toLowerCase();
      const previous = counts.get(key);
      if (previous && i >= previous.index + n && phrase.length > best.split(' ').filter(Boolean).length) best = previous.text;
      if (!previous) counts.set(key, { index:i, text:phrase.join(' ') });
    }
  }
  const size = dimensionTriple(text)?.size;
  const gsm = text.match(/\b\d+(?:\.\d+)?\s*GSM\b/i)?.[0];
  const ply = text.match(/\b\d{1,2}\s*[- ]?ply\b/i)?.[0];
  const printing = text.match(/\b(?:(?:dark|light)\s+)?(?:brown|white|black|red|blue|green)\s+printing\b/i)?.[0];
  const details = [size, gsm, ply, printing].filter(Boolean);
  if (!best || details.length < 2) return '';
  const summary = [best, ...details].join(' · ');
  return summary.length <= limit ? summary : '';
}

// Keep the source description intact. This shorter version is used for print.
export function summarizePrintDescription(value, limit = 110) {
  const original = clean(value);
  if (original.length <= limit) return original;
  let text = original
    .replace(/\b(?:item|product|stock)\s*(?:code|no\.?|number)\s*[:;#= -]+\s*[a-z0-9][a-z0-9/_-]*/gi, ' ')
    .replace(/\b(?:bar\s*code|barcode|b\s*code)\s*[:;#= -]*\s*\d{6,}/gi, ' ')
    .replace(/\b\d{1,2}[/-]\d{1,2}[/-]\d{4}\b/g, ' ')
    .replace(/\s+-\s*([a-z])/gi, ' $1')
    .replace(/\s+/g, ' ').trim();
  const structured = structuredSummary(text.slice(0, 4000), limit);
  if (structured) return structured;
  // Remove repeated phrases of at least two words, keeping their first occurrence.
  const words = text.slice(0, 4000).split(' ');
  const normalized = words.map(word => word.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const kept = [], phrases = new Set();
  for (let i = 0; i < words.length;) {
    let repeat = 0;
    for (let n = Math.min(6, words.length - i); n >= 2 && !repeat; n--) {
      const phrase = normalized.slice(i, i+n);
      if (phrase.every(Boolean) && phrases.has(phrase.join(' '))) repeat = n;
    }
    if (repeat) i += repeat;
    else {
      kept.push(words[i]);
      for (let n = 2; n <= 6 && i + n <= words.length; n++) {
        const phrase = normalized.slice(i, i+n);
        if (phrase.every(Boolean)) phrases.add(phrase.join(' '));
      }
      i++;
    }
  }
  text = kept.join(' ');
  if (text.length <= limit) return text;
  const end = text.lastIndexOf(' ', limit - 1);
  return text.slice(0, end > limit * 0.55 ? end : limit - 1).replace(/[ ,;:-]+$/, '') + '…';
}
