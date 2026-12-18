const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const key = value => clean(value).toLowerCase().replace(/[^a-z0-9]/g, '');
const isNumber = s => /^[\d,]+(?:\.\d+)?$/.test(s);
const isUnit = s => /^(?:pcs?|pieces|nos?|units?|boxes?|cartons?|sets?|sheets?|kg|m2)$/i.test(s);
const isCode = s => /^[A-Z0-9]{2,}(?:[-/][A-Z0-9]+)+$/i.test(s);
const right = c => c.x + c.width;

export function pdfRows(items) {
  const rows = [];
  for (const item of items) {
    if (!clean(item.str) || !item.transform) continue;
    const [,,,, x, y] = item.transform;
    let row = rows.find(r => Math.abs(r.y - y) < 3);
    if (!row) { row = { y, cells: [] }; rows.push(row); }
    row.cells.push({ x, width: item.width || 0, text: clean(item.str) });
  }
  return rows.sort((a,b) => b.y-a.y).map(row => ({...row,cells:row.cells.sort((a,b)=>a.x-b.x)}));
}

function nearestNumber(cells, header) {
  if (!header) return null;
  const candidates = cells.filter(c=>isNumber(c.text));
  candidates.sort((a,b)=>Math.abs(right(a)-right(header))-Math.abs(right(b)-right(header)));
  return candidates[0] && Math.abs(right(candidates[0])-right(header)) < 50 ? candidates[0] : null;
}

function readTable(rows, result) {
  let table = null;
  for (let i=0; i<rows.length; i++) {
    const row=rows[i], keys=row.cells.map(c=>key(c.text));
    const find = names => row.cells[keys.findIndex(k=>names.includes(k))];
    const desc = row.cells[keys.findIndex(k=>k.includes('description') || ['product','productname','itemname','goods'].includes(k))];
    const qty = find(['qty','quantity','orderqty','orderedqty','orderquantity']);
    const amount = find(['amount','lineamount','linetotal','total']);
    if (desc && qty && amount) {
      const serial=find(['slno','sno','srno','serialno','no','']);
      const code=find(['itemcode','productcode','code','stockcode']);
      const unit=find(['unit','uom','unitofmeasure']);
      const rate=find(['rate','unitrate','unitprice','price']);
      const boundary=Math.min(...[unit,qty,rate,amount].filter(c=>c && c.x>desc.x+5).map(c=>c.x));
      table={page:row.page,y:row.y,desc,qty,amount,serial,code,unit,rate,boundary};
      continue;
    }
    if (!table || row.page!==table.page || row.y>=table.y) continue;
    const serialMatch = c => isNumber(c.text) && Math.abs((c.x+c.width/2)-(table.serial.x+table.serial.width/2))<18;
    const serialCell=table.serial ? row.cells.find(serialMatch) : null;
    if (table.serial && !serialCell) continue;
    const numericCells=row.cells.filter(c=>c!==serialCell && c.x>table.desc.x+5);
    const q=nearestNumber(numericCells,table.qty);
    const rate=nearestNumber(numericCells,table.rate);
    const amountCell=nearestNumber(numericCells,table.amount);
    if (!q || !amountCell || q===amountCell || (rate && (rate===q || rate===amountCell))) continue;
    const descCells=row.cells.filter(c=>c.x>=table.desc.x-8 && c.x<table.boundary-4 && !isNumber(c.text) && !isUnit(c.text));
    if (!descCells.length) continue;
    const unit=row.cells.find(c=>isUnit(c.text) && (!table.unit || Math.abs(c.x-table.unit.x)<35))?.text || '';
    if (!unit) result.warnings.push('A product row has no unit. Confirm quantity and price against the PO.');
    const parts=descCells.map(c=>c.text);
    let itemCode=table.code ? row.cells.find(c=>Math.abs(c.x-table.code.x)<22)?.text || '' : '';
    for (let j=i+1;j<rows.length;j++) {
      const next=rows[j];
      if (next.page!==row.page || row.y-next.y>55) break;
      if ((table.serial && next.cells.some(serialMatch)) || next.cells.some(c=>/^(?:totalvalue|subtotal|nettotal)/.test(key(c.text)))) break;
      parts.push(...next.cells.filter(c=>c.x>=table.desc.x-8 && c.x<table.boundary-4 && !isNumber(c.text) && !isUnit(c.text)).map(c=>c.text));
    }
    if (!itemCode) itemCode=parts.find(isCode) || '';
    const description=parts.filter(p=>p!==itemCode).join(' ');
    const size=description.match(/\b\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*(?:mm)?\b/i)?.[0] || '';
    const board=[description.match(/\b\d+\s*[- ]?ply\b/i)?.[0],description.match(/\b(?:brown|white)\b/i)?.[0],
      description.match(/\b(?:[A-Z]{1,2}\s*[- ]?flute|[ABC]\s*\+\s*[ABC])\b/i)?.[0]].filter(Boolean).join(', ');
    result.lineItems.push({itemCode,description,size:size ? size.replace(/\s*([x×*])\s*/gi,' × ').replace(/\s*mm$/i,'').trim()+' mm' : '',
      board,quantity:[q.text,unit].filter(Boolean).join(' '),rate:rate?.text || '',amount:amountCell.text,
      production:{paperColor:description.match(/\b(brown|white)\b/i)?.[1] || '',
        printing:description.match(/\bprinted\s+['"]([^'"]+)/i)?.[1] || description.match(/\b(?:[A-Z0-9-]+\s+)?printed(?:\s+(?:carton|ctn))?\b/i)?.[0] || ''}});
  }
}

export function extractPoFromPdfPages(pages) {
  const rows=pages.flatMap((page,index)=>pdfRows(page).map(row=>({...row,page:index})));
  const result={customer:'',supplier:'',poNumber:'',poDate:'',deliveryDate:'',deliveryAddress:'',paymentDays:'',
    companyTrn:'',supplierTrn:'',companyContact:'',totalValue:'',tax:'',netTotal:'',lineItems:[],warnings:[]};
  const label=names=>{
    for (const row of rows) {
      const index=row.cells.findIndex(c=>names.includes(key(c.text)));
      const following=index>=0 ? row.cells.slice(index+1).find(c=>!/^[\s:#=|.-]+$/.test(c.text)) : null;
      if (following && !/^(?:date|reference|status|payment terms|delivery date|po number)$/i.test(following.text)) return following.text;
      for (const cell of row.cells) {
        const inline=cell.text.match(/^(.{2,35}?)\s*[:#]\s*(.+)$/);
        if (inline && names.includes(key(inline[1]))) return clean(inline[2]);
      }
    }
    return '';
  };
  result.poNumber=label(['ponumber','pono','lponumber','lpono','purchaseordernumber','purchaseorderno','purordno','purordnumber']);
  result.poDate=label(['podate','lpodate','poorddate','purchaseorderdate','date']);
  result.deliveryDate=label(['deliverydate','duedate','requiredby','shipdate']);
  result.paymentDays=label(['paymentterms','paymentterm']).match(/\b(\d{1,3})\s*days?\b/i)?.[1] || '';
  const section=rows.find(r=>r.cells.some(c=>key(c.text)==='vendor') && r.cells.some(c=>key(c.text)==='deliverto'));
  if (section) {
    const vendorX=section.cells.find(c=>key(c.text)==='vendor').x;
    const deliveryX=section.cells.find(c=>key(c.text)==='deliverto').x;
    const next=rows.filter(r=>r.page===section.page && r.y<section.y && r.y>section.y-48);
    const left=next.map(r=>r.cells.filter(c=>c.x>=vendorX-4 && c.x<deliveryX-10).map(c=>c.text).join(' ')).filter(Boolean);
    const rightSide=next.map(r=>r.cells.filter(c=>c.x>=deliveryX-4).map(c=>c.text).join(' ')).filter(Boolean);
    result.supplier=left[0] || '';
    result.customer=(rightSide[0] || '').split(/\s*[·|]\s*/)[0];
    result.deliveryAddress=rightSide.find(s=>/\b(?:street|industrial|road|area|ajman|sharjah|dubai|uae|emirates)\b/i.test(s) && !/^TRN\b/i.test(s)) || '';
    result.supplierTrn=left.join(' ').match(/\bTRN\s*:?\s*(\d{10,15})/i)?.[1] || '';
    result.companyTrn=rightSide.join(' ').match(/\bTRN\s*:?\s*(\d{10,15})/i)?.[1] || '';
  }
  result.customer ||= label(['buyer','customer','buyername','customername']);
  if (!result.customer) {
    const title=rows.find(r=>r.page===0 && r.cells.some(c=>key(c.text)==='purchaseorder'));
    result.customer=rows.filter(r=>r.page===0 && (!title || r.y>title.y)).flatMap(r=>r.cells)
      .find(c=>/\b(?:L\.?L\.?C\.?|Ltd\.?|Limited|Inc\.?)\b/i.test(c.text))?.text || '';
  }
  result.supplier ||= label(['suppliername','vendorname']);
  result.deliveryAddress ||= label(['deliverylocation','delivery','shipto']);
  result.companyTrn ||= label(['trn','buyertrn','customertrn']).match(/\d{10,15}/)?.[0] || '';
  result.supplierTrn ||= label(['suppliertrn','vendortrn']).match(/\d{10,15}/)?.[0] || '';
  result.companyContact=rows.filter(r=>r.page===0).flatMap(r=>r.cells)
    .map(c=>c.text.match(/\bTel(?:ephone)?\s*:\s*([+\d][\d ]{6,}?)(?=\s*(?:Fax|$))/i)?.[1] || '').find(Boolean) || '';
  for (const row of rows) {
    const first=key(row.cells[0].text);
    const amount=row.cells.at(-1)?.text.match(/(?:[A-Z]{3}\s*)?([\d,]+\.\d{2})$/)?.[1];
    if (!amount) continue;
    if (first==='subtotalexclvat' || first==='subtotal' || /^totalvalue(?:in[a-z]{3})?$/.test(first)) result.totalValue=amount;
    if (first==='vat' || /^tax(?:in[a-z]{3})?$/.test(first)) result.tax=amount;
    if (first==='total' || first==='nettotal' || /^nettotalvalue(?:in[a-z]{3})?$/.test(first)) result.netTotal=amount;
  }
  readTable(rows,result);
  return result.lineItems.length || result.poNumber || result.customer ? result : null;
}
