import { readLayoutTables, readProseItems, readOcrItems } from './poLayouts.mjs';
import { readSemanticPo, readSemanticText } from './semanticPo.mjs';
import { customerDetailsFromRows, buyerTrnFromText, brandedBuyerFooter, brandedBuyerHeader } from './customerDetails.mjs';
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const key = value => clean(value).toLowerCase().replace(/[^a-z0-9]/g, '');
const isNumber = s => /^[\d,]+(?:\.\d+)?$/.test(s);
const quantityParts = s => /^([\d,]+(?:\.\d+)?)\s*(pcs?|pieces|nos?|units?|boxes?|cartons?|sets?|sheets?|ea(?:ch)?)$/i.exec(s);
const isUnit = s => /^(?:pcs?|pieces|nos?|units?|boxes?|cartons?|sets?|sheets?|kg|m2)$/i.test(s);
const isCode = s => /^[A-Z0-9]{2,}(?:[-/][A-Z0-9]+)+$/i.test(s);
const right = c => c.x + c.width;

export function pdfRows(items) {
  const rows = [], buckets = new Map();
  const tolerance = 3;
  for (const item of items) {
    const text=clean(item.str);
    if (!text || !item.transform) continue;
    const [,,,, x, y] = item.transform;
    if(!Number.isFinite(x)||!Number.isFinite(y)) continue;
    const bucket=Math.floor(y/tolerance);
    let row=null;
    // Only the current and adjacent vertical bins can be within tolerance.
    // Select the earliest row as before, even if the item's baseline straddles a bin.
    for(let bin=bucket-1;bin<=bucket+1;bin++){
      for(const candidate of buckets.get(bin)||[]){
        if(Math.abs(candidate.y-y)<tolerance && (!row||candidate.index<row.index)) row=candidate;
      }
    }
    if(!row){
      row={y,cells:[],index:rows.length};
      rows.push(row);
      if(!buckets.has(bucket)) buckets.set(bucket,[]);
      buckets.get(bucket).push(row);
    }
    row.cells.push({x,width:item.width||0,text});
  }
  return rows.sort((a,b)=>b.y-a.y).map(({y,cells})=>({y,cells:cells.sort((a,b)=>a.x-b.x)}));
}

function nearestNumber(cells, header, withUnit = false) {
  if (!header) return null;
  const candidates = cells.filter(c=>isNumber(c.text) || withUnit && quantityParts(c.text));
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
    const q=nearestNumber(numericCells,table.qty,true);
    const rate=nearestNumber(numericCells,table.rate);
    const amountCell=nearestNumber(numericCells,table.amount);
    if (!q || !amountCell || q===amountCell || (rate && (rate===q || rate===amountCell))) continue;
    const descCells=row.cells.filter(c=>c.x>=table.desc.x-8 && c.x<table.boundary-4 && !isNumber(c.text) && !isUnit(c.text));
    if (!descCells.length) continue;
    const inlineQuantity=quantityParts(q.text);
    const unit=inlineQuantity?.[2] || row.cells.find(c=>isUnit(c.text) && (!table.unit || Math.abs(c.x-table.unit.x)<35))?.text || '';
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
      board,quantity:[inlineQuantity?.[1] || q.text,unit].filter(Boolean).join(' '),rate:rate?.text || '',amount:amountCell.text,
      production:{paperColor:description.match(/\b(brown|white)\b/i)?.[1] || '',
        printing:description.match(/\bprinted\s+['"]([^'"]+)/i)?.[1] || description.match(/\b(?:[A-Z0-9-]+\s+)?printed(?:\s+(?:carton|ctn))?\b/i)?.[0] || ''}});
  }
}

function extractPdfLayout(pages) {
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
  result.customer ||= label(['buyer','customer','buyername','customername','purchaser']);
  if (!result.customer) {
    const title=rows.find(r=>r.page===0 && r.cells.some(c=>key(c.text)==='purchaseorder'));
    const firstPage=rows.filter(r=>r.page===0);
    const supplierHeader=firstPage.findIndex(r=>r.cells.some(c=>['supplier','vendor'].includes(key(c.text))));
    const top=firstPage.slice(0,supplierHeader<0 ? 12 : supplierHeader);
    const entity=c=>/\b(?:L\.?L\.?C\.?|Ltd\.?|Limited|Inc\.?|FZCO|FZE|FZ-LLC|PJSC|L\.?L\.?P\.?)\b/i.test(c.text);
    result.customer=top.flatMap(r=>r.cells).find(entity)?.text || firstPage.filter(r=>!title || r.y>title.y).flatMap(r=>r.cells).find(entity)?.text || '';
  }
  const afterLabel=(names,match=()=>true)=>{
    for(const row of rows){
      const cell=row.cells.find(c=>names.includes(key(c.text)));
      if(!cell)continue;
      const value=rows.filter(n=>n.page===row.page&&n.y<row.y&&row.y-n.y<35).flatMap(n=>n.cells)
        .find(c=>Math.abs(c.x-cell.x)<12 && match(c.text))?.text;
      if(value)return value;
    }
    return '';
  };
  const allLines=rows.flatMap(r=>r.cells.map(c=>c.text));
  const labelNumber=allLines.map(t=>t.match(/\b(?:purchase order|confirmed p\.?o\.?|local purchase order)\s+(?:number\s+|no\.?\s+)?([A-Z0-9][A-Z0-9/\-]*\d[A-Z0-9/\-]*)\b/i)?.[1]).find(Boolean);
  result.poNumber ||= labelNumber || afterLabel(['ordernumber','ponumber','lponumber'],t=>/[A-Z]/i.test(t)&&/\d/.test(t)) || '';
  if(!result.poNumber){
    const title=rows.find(r=>r.cells.some(c=>key(c.text)==='purchaseorder'));
    const titleCell=title?.cells.find(c=>key(c.text)==='purchaseorder');
    result.poNumber=rows.filter(r=>r.page===title?.page&&r.y<title.y&&title.y-r.y<37).flatMap(r=>r.cells)
      .find(c=>c.x>=titleCell.x-10&&/^[A-Z0-9]+(?:[-/][A-Z0-9]+)+$/i.test(c.text)&&/\d/.test(c.text))?.text || '';
  }
  const dateRe=/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.-][a-z0-9][a-z0-9]{0,2}[/.-]\d{2,4}|\d{1,2}\s+[a-z]{3,9}\s+\d{4})\b/i;
  result.poDate ||= rows.find(r=>r.cells.some(c=>key(c.text)==='sent'))?.cells.map(c=>c.text.match(dateRe)?.[0]).find(Boolean) || afterLabel(['issuedate','orderdate','ordermetadata'],t=>dateRe.test(t)) || rows.find(r=>r.cells.some(c=>/\bpurchase order\s+[A-Z0-9]+[-/]/i.test(c.text)))?.cells.find(c=>dateRe.test(c.text))?.text || '';
  result.deliveryDate ||= allLines.map(t=>t.match(/\bdue\s*:\s*([^|]+)/i)?.[1]?.trim()).find(s=>s&&dateRe.test(s)) || afterLabel(['deliveryby','deliveryterms'],t=>dateRe.test(t)) || '';
  result.supplier ||= allLines.map(t=>t.match(/^(?:supplier|vendor)\s*:\s*(.+)$/i)?.[1]).find(Boolean) || afterLabel(['supplier','vendor'], t=>/[a-z]/i.test(t)) || label(['suppliername','vendorname']);

  result.deliveryAddress ||= label(['deliverylocation','delivery','shipto']);
  result.companyTrn ||= label(['trn','buyertrn','customertrn']).match(/\d{10,15}/)?.[0] || '';
  result.supplierTrn ||= label(['suppliertrn','vendortrn']).match(/\d{10,15}/)?.[0] || '';
  result.companyContact=rows.filter(r=>r.page===0).flatMap(r=>r.cells)
    .map(c=>c.text.match(/\bTel(?:ephone)?\s*:\s*([+\d][\d ]{6,}?)(?=\s*(?:Fax|$))/i)?.[1] || '').find(Boolean) || '';
  for (const row of rows) {
    const amount=row.cells.at(-1)?.text.match(/(?:[A-Z]{3}\s*)?([\d,]+\.\d{2})$/)?.[1];
    if(!amount)continue;
    const labels=row.cells.map(c=>key(c.text.replace(/:\s*(?:[A-Z]{3}\s*)?[\d,]+\.\d{2}\s*$/i,'')));
    if(labels.some(k=>/^(?:subtotalexclvat|subtotal|totalvalue(?:in[a-z]{3})?|ordersubtotal|goodssubtotal|grossmerchandise|totalbeforetax)$/.test(k))) result.totalValue=amount;
    if(labels.some(k=>/^vat(?:\d|$)|^tax(?:in[a-z]{3})?$/.test(k))) result.tax=amount;
    if(labels.some(k=>/^(?:total|nettotal|nettotalvalue(?:in[a-z]{3})?|totalordervalue|amountpayable|totalpayable|totalincludingvat)$/.test(k))) result.netTotal=amount;
  }
  result.lineItems=readLayoutTables(rows,result);
  if(!result.lineItems.length) result.lineItems=readProseItems(allLines.join('\n'));
  if(!result.lineItems.length) readTable(rows,result);
  if(result.lineItems.some(line=>line.requestedDelivery)){
    const releases=[...new Set(result.lineItems.map(line=>line.requestedDelivery).filter(Boolean))];
    if(releases.length===1) result.deliveryDate ||= releases[0];
    else result.warnings.push('This PO has multiple delivery releases. Review the delivery date on each job.');
  }

  return result.lineItems.length || result.poNumber || result.customer ? result : null;
}


function extractOcrLayout(text) {
  const lineItems=readOcrItems(text);
  if(!lineItems.length)return null;
  const lines=String(text).split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const pick=re=>lines.map(t=>t.match(re)?.[1]).find(Boolean) || '';
  const poNumber=pick(/\b(?:l\.?p\.?o\.?|p\.?o\.?)\s*(?:no\.?|number)\s*[:#]?\s*([A-Z0-9]+(?:[-/][A-Z0-9]+)+)\b/i);
  const poDate=pick(/\b(?:dated|p\.?o\.? date)\s*:\s*(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})/i);
  const deliveryDate=pick(/\b(?:required|delivery date|due date)\s*:\s*(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})/i);
  const customer=lines.find(s=>/\b(?:LLC|FZCO|LIMITED|LTD)\b/i.test(s)) || '';
  const supplierIndex=lines.findIndex(s=>/^supplier\b/i.test(s));
  const supplier=supplierIndex<0 ? '' : lines[supplierIndex+1]?.match(/^(.+?\b(?:LLC|FZCO|LIMITED|LTD)\b)/i)?.[1] || '';
  const totalValue=pick(/\b(?:basic amount|sub\s*total|total before tax)\s*[:=]?\s*(?:[A-Z]{3}\s*)?([\d,]+\.\d{2})\b/i);
  const tax=pick(/\b(?:vat|tax)\s*(?:@?\s*[\d.]+\s*%)?\s*[:=]?\s*(?:[A-Z]{3}\s*)?([\d,]+\.\d{2})\b/i);
  const netTotal=pick(/\b(?:final amount|total payable|amount payable)\s*[:=]?\s*(?:[A-Z]{3}\s*)?([\d,]+\.\d{2})\b/i);
  return {poNumber,poDate,deliveryDate,customer,supplier,totalValue,tax,netTotal,lineItems,warnings:[]};
}

// Keep the layout reader's stronger fields and use the general reader to recover
// missing fields or additional rows. Only combine row fields when they match.
function combineLocalReads(layout, general) {
  if (!layout) return general;
  if (!general) return layout;
  const a = layout.lineItems || [], b = general.lineItems || [];
  const useGeneral = b.length > a.length;
  const primary = useGeneral ? general : layout;
  const secondary = useGeneral ? layout : general;
  const merged = { ...secondary, ...Object.fromEntries(Object.entries(primary)
    .filter(([, value]) => value !== '' && value != null)) };
  merged.warnings = [...new Set([...(primary.warnings || []), ...(secondary.warnings || []),
    ...(useGeneral ? ['Confirm all extracted product rows against the PO.'] : [])])];
  const numeric = value => {
    const match = String(value || '').match(/^\s*([\d,]+(?:\.\d+)?)/);
    return match ? Number(match[1].replace(/,/g, '')) : null;
  };
  merged.lineItems = (primary.lineItems || []).map((line, index) => {
    const other = secondary.lineItems?.[index];
    if (!other || a.length !== b.length) return line;
    const sameCode = line.itemCode && other.itemCode && key(line.itemCode) === key(other.itemCode);
    const sameAmounts = numeric(line.quantity) !== null && numeric(line.quantity) === numeric(other.quantity) &&
      numeric(line.amount) !== null && numeric(line.amount) === numeric(other.amount);
    if (!sameCode && !sameAmounts) return line;
    return { ...Object.fromEntries(Object.entries(other).filter(([, value]) => value !== '' && value != null)),
      ...Object.fromEntries(Object.entries(line).filter(([, value]) => value !== '' && value != null)) };
  });
  return merged;
}

export function extractPoFromPdfPages(pages) {
  const rows = pages.flatMap((page, index) => pdfRows(page).map(row => ({ ...row, page: index })));
  const result = combineLocalReads(extractPdfLayout(pages), readSemanticPo(rows));
  if (!result || (!result.lineItems?.length && !result.poNumber && !result.customer)) return null;
  const details = customerDetailsFromRows(rows);
  if (details) {
    if (details.companyTrn) result.companyTrn = details.companyTrn;
    else if (result.companyTrn === result.supplierTrn) result.companyTrn = '';
    if (details.companyContact) result.companyContact = details.companyContact;
    if (details.customerAddress) result.customerAddress = details.customerAddress;
  }
  return result;
}

export function extractPoFromOcrText(text) {
  const layout = extractOcrLayout(text);
  const general = readSemanticText(text);
  const result = combineLocalReads(layout, general);
  if (!result || (!result.lineItems?.length && !result.poNumber && !result.customer)) return null;
  // Prefer an explicitly labeled buyer over the first legal name in OCR text.
  if (general.customer) result.customer = general.customer;
  const buyerTrn = buyerTrnFromText(text);
  if (buyerTrn) result.companyTrn = buyerTrn;
  else if (result.companyTrn === result.supplierTrn) result.companyTrn = '';
  const branded = { ...brandedBuyerFooter(text, result.customer), ...brandedBuyerHeader(text, result.customer) };
  for (const field of ['companyContact', 'customerAddress']) if (!result[field] && branded[field]) result[field] = branded[field];
  return result;
}
