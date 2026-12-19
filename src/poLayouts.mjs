const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const key = value => clean(value).toLowerCase().replace(/[^a-z0-9]/g, '');
const number = value => /^\d[\d,]*(?:\.\d+)?$/.test(value ?? '') ? Number(value.replaceAll(',', '')) : NaN;
const units = 'pcs?|pieces|nos?|units?|boxes?|cartons?|ea(?:ch)?';
const d = '(\\d+(?:\\.\\d+)?)';
const dims = new RegExp('\\b' + d + '\\s*[x×*]\\s*' + d + '\\s*[x×*]\\s*' + d + '\\s*(mm|cm|millimet(?:er|re)s?|centimet(?:er|re)s?)?\\b','i');
const dimensionType = value => /\b(?:internal|inside)\b|(?:^|\W)i\.?d\.?(?:$|\W)/i.test(value) ? 'internal' : /\b(?:outside|outer|external)\b|(?:^|\W)o\.?d\.?(?:$|\W)/i.test(value) ? 'external' : '';
const mm = (parts, unit) => parts.map(p => String(Number((Number(p) * (/^c/i.test(unit || '') ? 10 : 1)).toPrecision(12)))).join(' × ') + ' mm';
const sizeOf = (value, fallbackUnit='') => {
  const found = clean(value).match(dims);
  return found && (found[4] || fallbackUnit) ? mm(found.slice(1,4), found[4] || fallbackUnit) : '';
};
const boardOf = value => (clean(value).match(/\b\d{1,2}\s*[- ]?ply\b/i)?.[0] || '');
const price = (v, divisor) => divisor > 1 ? String(Number((number(v)/divisor).toPrecision(12))) : v;
const stop = /^(?:(?:order|goods|page\s+\d+|release\s+\d+)\s+(?:subtotal|merchandise)|sub\s*total|gross\s+merchandise|terms\b|vat\b|tax\b|remarks\b|total\b|amount\s+payable|sample\b)/i;
const sku = /^[A-Z0-9]+(?:[-/][A-Z0-9]+)+$/i;
const skuStart = /^[A-Z0-9]+(?:[-/][A-Z0-9]+)+$/i;

function entry({itemCode, description, size, board, quantity, rate, amount, type='', requestedDelivery='', sourceQuantity='', priceBasis=''}) {
  return { itemCode, description, size, board, quantity, rate, amount, ...(type ? {dimensionType:type} : {}),
    ...(requestedDelivery ? {requestedDelivery} : {}), ...(sourceQuantity ? {sourceQuantity} : {}), ...(priceBasis ? {priceBasis} : {}) };
}

export function readLayoutTables(rows, result) {
  const output=[];
  let table=null, activeDelivery='';
  const fullText=rows.flatMap(r=>r.cells.map(c=>c.text)).join('\n');
  const globalType=/\b(?:all\s+(?:sizes|dimensions)|dimensions)\s+(?:are\s+)?(?:explicitly\s+)?(?:internal|inside)\b/i.test(fullText) ? 'internal' : '';
  const pieceQty=['qty','quantity','qtypcs','qtypieces','qtynos','pcs','pieces','orderqty','orderedqty','orderquantity','totalpcs','totalpieces','units'];
  const rates=['rate','unitrate','unitprice','price','unitaed','rateaed','aedbundle','rateperbundle','priceperbundle','aedperbundle'];
  for(let i=0;i<rows.length;i++){
    const row=rows[i], cells=row.cells;
    const joined=cells.map(c=>c.text).join(' ');
    const delivery=joined.match(/\b(?:requested\s+delivery|deliver\s+by)\s*:?\s*(\d{1,2}[-/.][a-z\d]{1,3}[-/.]\d{2,4}|\d{4}-\d{2}-\d{2})/i)?.[1];
    if(delivery) activeDelivery=delivery;
    const lookup=keys=>cells.find(c=>keys.includes(key(c.text)));
    const code=lookup(['code','itemcode','productcode','material','materialcode','itemref','itemreference','sku','stockcode','productref']);
    const description=cells.find(c=>/description/.test(key(c.text))) || lookup(['boxsize','product','productname','particulars','goods']);
    const l=lookup(['lcm','lengthcm','lmm','lengthmm']),w=lookup(['wcm','widthcm','wmm','widthmm']),h=lookup(['hcm','heightcm','hmm','heightmm']);
    const qty=lookup(pieceQty);
    const rate=cells.find(c=>rates.includes(key(c.text)) || /^rate\s*\/\s*[\d,]+$/i.test(c.text));
    const amount=lookup(['lineaed','extendedaed','netvalue','linevalue','lineamount','extended','amount','linetotal','totalnet','total']);
    const bundle=lookup(['bundles','packs','cartonpacks']),per=lookup(['pcsbundle','piecesbundle','piecesperbundle','pcsperbundle','pcsperpack','piecesperpack']);
    // Leave conventional description/qty/rate tables to the existing parser
    // when there isn't an independently positioned item identifier.
    if(code && (description || (l&&w&&h)) && qty && amount && (l || ['lineaed','extendedaed','netvalue','linevalue','extended','totalnet'].includes(key(amount.text)) || key(description?.text)==='boxsize' || /\/\s*\d/.test(rate?.text||''))) {
      table={page:row.page,code,description,l,w,h,qty,rate,amount,bundle,per,
        board:lookup(['board','boardprinting','boardspecification','materialprinting']),print:lookup(['printfinish','printing','finish']),
        unit:lookup(['unit','uom','unitofmeasure']),delivery:activeDelivery};
      continue;
    }
    if(!table || table.page!==row.page) continue;
    const idCell=cells.find(c=>Math.abs(c.x-table.code.x)<18 && skuStart.test(c.text));
    if(!idCell){
      if(cells.some(c=>stop.test(c.text))) table=null;
      continue;
    }
    // Numeric columns may be right- or left-aligned (PDF spans expose both
    // edges). Restrict candidates to the intended visual column first.
    const cols=Object.values(table).filter(c=>c?.x!=null).sort((a,b)=>a.x-b.x);
    const column = header => {
      if(!header) return null;
      const lo=header.x-8, hi=(cols.find(c=>c.x>header.x+1)?.x ?? (header.x+120))-5;
      return cells.find(c=>c.x>=lo&&c.x<hi) || null;
    };
    const numeric=header=>{const cell=column(header);return cell&&Number.isFinite(number(cell.text)) ? cell.text : ''};
    const quantity=numeric(table.qty), amountText=numeric(table.amount);
    if(!quantity || !amountText) continue;
    const unitText=column(table.unit)?.text;
    const rawRate=numeric(table.rate);
    const packCount=numeric(table.bundle), perPack=numeric(table.per);
    const perThousand=number(table.rate?.text.match(/\/\s*([\d,]+)$/)?.[1] || '');
    let divisor=1, priceBasis='', sourceQuantity='';
    if(Number.isFinite(perThousand) && perThousand>1) {divisor=perThousand;priceBasis='per '+perThousand+' pieces';}
    if(table.bundle && table.per){
      sourceQuantity=[packCount,perPack].filter(Boolean).join(' × ');
      if(packCount && perPack && number(packCount)*number(perPack)!==number(quantity)) result.warnings.push('Pack conversion does not match total pieces for '+idCell.text+'.');
      if(/bundle|pack/.test(key(table.rate?.text||'')) && number(perPack)>0){divisor=number(perPack);priceBasis='per bundle';}
    }
    const parts=[column(table.description)?.text,column(table.board)?.text,column(table.print)?.text].filter(Boolean);
    for(let j=i+1;j<rows.length;j++){
      const next=rows[j];
      if(next.page!==row.page || row.y-next.y>26 || next.cells.some(c=>Math.abs(c.x-table.code.x)<18 && sku.test(c.text)) || next.cells.some(c=>stop.test(c.text))) break;
      if(table.description) parts.push(...next.cells.filter(c=>Math.abs(c.x-table.description.x)<10 && !Number.isFinite(number(c.text))).map(c=>c.text));
    }
    const descriptionText=parts.join(' ');
    const dimensionParts=[numeric(table.l),numeric(table.w),numeric(table.h)];
    const size=table.l && dimensionParts.every(Boolean) ? mm(dimensionParts,/cm$/i.test(key(table.l.text))?'cm':'mm') : sizeOf(descriptionText);
    const type=dimensionType(descriptionText) || globalType;
    if(!descriptionText && !size) continue;
    output.push(entry({itemCode:idCell.text,description:descriptionText||'Carton',size,board:boardOf(descriptionText),
      quantity:[quantity,unitText && new RegExp('^(?:'+units+')$','i').test(unitText) ? unitText : 'pcs'].join(' '),
      rate:rawRate?price(rawRate,divisor):'',amount:amountText,type,requestedDelivery:table.delivery, sourceQuantity,priceBasis}));
  }
  return output;
}

export function readProseItems(text) {
  const lines=String(text||'').split(/\r?\n/).map(clean).filter(Boolean);
  const output=[];
  let item=null;
  const header=/^([A-Z0-9]+(?:[-/][A-Z0-9]+)+)\s*\|\s*([^|]+)$/i;
  const orderLine=new RegExp('^([\\d,]+)\\s+('+units+')\\s*@\\s*(?:[A-Z]{3}\\s*)?([\\d,.]+)\\s*(?:each|per\\s+(?:'+units+'))?\\s*=\\s*(?:[A-Z]{3}\\s*)?([\\d,.]+)\\s*$','i');
  function flush(){
    if(item?.quantity && item.description && item.size)output.push(entry(item));
    item=null;
  }
  for(const line of lines){
    const m=line.match(header);
    if(m && !/^p\.?o\.?\b/i.test(m[2]) && !/^\d/.test(m[2])) {
      flush(); item={itemCode:m[1],description:m[2],size:'',board:'',type:''}; continue;
    }
    if(!item)continue;
    if(stop.test(line)){flush();continue;}
    const quantity=line.match(orderLine);
    if(quantity){item.quantity=quantity[1]+' '+quantity[2];item.rate=quantity[3];item.amount=quantity[4];continue;}
    const size=sizeOf(line);
    if(size){item.size=size;item.board=boardOf(line);item.type=dimensionType(line);item.description+=' '+line.replace(/^box\s*:/i,'').trim();}
  }
  flush();
  return output;
}

export function readOcrItems(text) {
  const lines=String(text||'').split(/\r?\n/).map(clean).filter(Boolean);
  const output=[];
  let started=false,item=null;
  const rowPattern=new RegExp('^(?:\\d{1,3}[.)]?\\s+)?([A-Z0-9]{1,12}(?:[-/][A-Z0-9]{1,14})+)\\s+(.+?)\\s+('+units+')\\s+([\\d,]+)\\s+([\\d,.]+)\\s+([\\d,.]+)(?:\u0020.*)?$','i');
  function flush(){
    if(item)output.push(entry({...item,description:[item.description,...item.parts].join(' ')}));
    item=null;
  }
  for(const line of lines){
    const hasRate=/\b(?:rate|price)\b/i.test(line);
    const hasIdentity=/\b(?:code|particulars|description)\b/i.test(line);
    const hasNumericHeading=/\b(?:qty|quantity|value|amount)\b/i.test(line);
    if(!started && hasRate && hasIdentity && hasNumericHeading){started=true;continue;}
    if(!started)continue;
    if(stop.test(line)){flush();started=false;continue;}
    const m=line.match(rowPattern);
    if(m){flush();item={itemCode:m[1],description:m[2],size:'',board:boardOf(m[2]),quantity:m[4]+' '+m[3],rate:m[5],amount:m[6],parts:[]};continue;}
    if(item && item.parts.length<4){
      const size=sizeOf(line);
      if(size && !item.size){item.size=size;item.type=dimensionType(line);}
      item.parts.push(line);
    }
  }
  flush();
  return output;
}
