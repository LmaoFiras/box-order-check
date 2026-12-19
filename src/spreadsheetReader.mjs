import { csvRows, excelDateStyle, excelDate } from './spreadsheet.mjs';

export async function readSpreadsheet(file) {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'csv') {
    return [csvRows(await file.text())];
  }
  if (extension !== 'xlsx' && extension !== 'xlsm') throw new Error('For Excel job cards, upload an .xlsx file or save the sheet as CSV.');
  const buffer = await file.arrayBuffer();
  const view = new DataView(buffer);
  let end = -1;
  for (let offset = Math.max(0, buffer.byteLength - 65557); offset <= buffer.byteLength - 22; offset++) {
    if (view.getUint32(offset, true) === 0x06054b50) end = offset;
  }
  if (end < 0) throw new Error('This Excel workbook could not be opened. Save it as .xlsx and try again.');
  const entryCount = view.getUint16(end + 10, true);
  let directoryOffset = view.getUint32(end + 16, true);
  const entries = new Map();
  for (let index = 0; index < entryCount; index++) {
    if (view.getUint32(directoryOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(directoryOffset + 10, true);
    const compressedSize = view.getUint32(directoryOffset + 20, true);
    const nameLength = view.getUint16(directoryOffset + 28, true);
    const extraLength = view.getUint16(directoryOffset + 30, true);
    const commentLength = view.getUint16(directoryOffset + 32, true);
    const localOffset = view.getUint32(directoryOffset + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, directoryOffset + 46, nameLength));
    entries.set(name, { method, compressedSize, localOffset });
    directoryOffset += 46 + nameLength + extraLength + commentLength;
  }
  async function readEntry(name) {
    const entry = entries.get(name);
    if (!entry) return '';
    const localNameLength = view.getUint16(entry.localOffset + 26, true);
    const localExtraLength = view.getUint16(entry.localOffset + 28, true);
    const start = entry.localOffset + 30 + localNameLength + localExtraLength;
    const bytes = new Uint8Array(buffer, start, entry.compressedSize);
    if (entry.method === 0) return new TextDecoder().decode(bytes);
    if (entry.method !== 8 || !globalThis.DecompressionStream) throw new Error('This workbook compression format is not supported. Save it as a standard .xlsx workbook.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new TextDecoder().decode(await new Response(stream).arrayBuffer());
  }
  const sharedXml = await readEntry('xl/sharedStrings.xml');
  const shared = sharedXml ? Array.from(new DOMParser().parseFromString(sharedXml, 'application/xml').getElementsByTagName('si'), si => Array.from(si.getElementsByTagName('t'), node => node.textContent || '').join('')) : [];
  const parseXml = xml => new DOMParser().parseFromString(xml || '<root/>', 'application/xml');
  const workbook = parseXml(await readEntry('xl/workbook.xml'));
  const date1904 = /^(?:1|true)$/i.test(workbook.getElementsByTagName('workbookPr')[0]?.getAttribute('date1904') || '');
  const styles = parseXml(await readEntry('xl/styles.xml'));
  const formats = new Map(Array.from(styles.getElementsByTagName('numFmt'), f =>
    [Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode') || '']));
  const dateStyles = Array.from(styles.getElementsByTagName('cellXfs')[0]?.children || [], xf => {
    const id = Number(xf.getAttribute('numFmtId') || 0);
    return excelDateStyle(id, formats.get(id));
  });
  const sheetNames = [...entries.keys()].filter(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort((a,b) => a.localeCompare(b, undefined, { numeric:true }));
  if (!sheetNames.length) throw new Error('No worksheet was found in this workbook.');
  const sheets = [];
  for (const sheetName of sheetNames) {
    const sheet = parseXml(await readEntry(sheetName));
    const rows = new Map();
    for (const cell of sheet.getElementsByTagName('c')) {
      const ref = cell.getAttribute('r') || '';
      const letters = ref.match(/^[A-Z]+/i)?.[0] || '';
      const rowNumber = Number(ref.match(/\d+/)?.[0] || 1);
      let column = 0;
      for (const letter of letters) column = column * 26 + letter.toUpperCase().charCodeAt(0) - 64;
      column--;
      const type = cell.getAttribute('t');
      const raw = cell.getElementsByTagName('v')[0]?.textContent || '';
      const value = type === 's' ? shared[Number(raw)] || '' : type === 'inlineStr'
        ? Array.from(cell.getElementsByTagName('t'), node => node.textContent || '').join('')
        : (!type || type === 'n') && dateStyles[Number(cell.getAttribute('s') || 0)] ? excelDate(raw, date1904) : raw;
      if (column < 0 || column > 16383) continue;
      if (!rows.has(rowNumber)) rows.set(rowNumber, []);
      rows.get(rowNumber)[column] = value;
    }
    sheets.push([...rows.entries()].sort((a,b) => a[0] - b[0]).map(([,row]) => Array.from(row, v => String(v ?? '').trim())));
  }
  return sheets;
}
