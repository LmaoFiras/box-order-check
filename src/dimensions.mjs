// Slash-separated values are dimensions only when a unit is explicitly present.
export function dimensionTriple(value) {
  const text = String(value || '');
  const match = text.match(/(?<![\d./])(?:L\s*[:=]\s*)?(\d+(?:\.\d+)?)\s*([x×*/])\s*(\d+(?:\.\d+)?)\s*\2\s*(\d+(?:\.\d+)?)\s*(mm|cm)?\b/i);
  if (!match || (match[2] === '/' && !match[5])) return null;
  const scale = match[5]?.toLowerCase() === 'cm' ? 10 : 1;
  const values = [match[1], match[3], match[4]].map(n => Number(n) * scale);
  if (values.some(n => !Number.isFinite(n) || n <= 0)) return null;
  return { values, unit: match[5] || '', size: values.join(' × ') + ' mm' };
}
