import { summarizePrintDescription } from './printDescription.mjs';
import { printCompanyName, printCompanyLocation } from './company.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function dateText(value) {
  const text = clean(value);
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
  return iso ? iso[3] + '/' + iso[2] + '/' + iso[1] : text;
}

// Cell boundaries and blank rows follow the supplied job-card sheet.
export function printSheetHtml(order) {
  const h = order.jobOrderDetails || {};
  const line = order.lineItems?.[0] || {};
  const j = line.job || {};
  const p = line.po || {};
  const grid = [], masks = [], borders = [], text = [];
  const background = '#fafafa';
  const rule = (target,x1,y1,x2,y2,color='#cfcfcf',width=1) =>
    target.push('<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="'+color+'" stroke-width="'+width+'"/>');
  const box = (x,y,w,height) =>
    borders.push('<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+height+'" fill="none" stroke="#222" stroke-width="1.5"/>');
  const strong = (x1,y1,x2,y2,width=1.5) => rule(borders,x1,y1,x2,y2,'#222',width);
  const mask = (x,y,w,height) => masks.push('<rect x="'+(x+2)+'" y="'+(y+2)+'" width="'+(w-4)+'" height="'+(height-4)+'" fill="'+background+'"/>');
  // Estimate the width conservatively before fitting unusually long values.
  const widthOf = (s,size) => [...s].reduce((n,c)=>n + (/[ilI1.,:;!|' ]/.test(c) ? .34 : /[MW@%]/.test(c) ? .9 : .62)*size,0);
  function cell(x,y,w,height,value,{center=false,size=28,normal=false,underline=false,pad=6,merge=true}={}) {
    const valueText = clean(value);
    if (!valueText) return;
    if (merge) mask(x,y,w,height);
    const available = w-2*pad;
    const fit = widthOf(valueText,size)>available ? ' textLength="'+available+'" lengthAdjust="spacingAndGlyphs"' : '';
    text.push('<text x="'+(center ? x+w/2 : x+pad)+'" y="'+(y+height/2)+'" font-family="Arial, sans-serif" font-size="'+size+'" font-weight="'+(normal?'400':'700')+'" fill="#111" dominant-baseline="middle" text-anchor="'+(center?'middle':'start')+'"'+(underline?' text-decoration="underline"':'')+fit+'>'+escape(valueText)+'</text>');
  }
  for (const y of [0,44,88,132,176,220,264,308,350,390,430,470,513,551,596,640,725,812,857,901,946,989,1034,1078,1121,1165,1205,1248,1293,1337,1380,1422,1430])
    rule(grid,0,y,1600,y);
  for (const x of [0,265,520,655,785,880,1107,1345,1523,1599]) rule(grid,x,0,x,1430);
  strong(0,132,1600,132);
  cell(0,0,1600,44,printCompanyName,{center:true,size:30,underline:true});
  cell(0,44,1600,44,printCompanyLocation,{center:true,size:30,underline:true});
  cell(0,88,1600,44,'JOB CARD',{center:true,size:30,underline:true});

  cell(0,176,265,44,'Customer name  :'); cell(265,176,842,44,h.customerName);
  cell(1107,176,238,44,'Job No  :'); cell(1345,176,255,44,h.jobNo);
  cell(0,264,265,44,'LPO NO          :'); cell(265,264,390,44,h.lpoNumber);
  cell(655,264,165,44,'LPO Date :'); cell(820,264,287,44,dateText(h.lpoDate));
  cell(1107,264,238,44,'Date    :'); cell(1345,264,255,44,dateText(h.jobDate));

  cell(0,350,265,40,'Description   :');
  const description = summarizePrintDescription(line.printDescription ?? j.description ?? p.description ?? '');
  const words = description.split(/\s+/).filter(Boolean), lines = [];
  let current = '';
  for (const word of words) {
    if (current && widthOf(current+' '+word,28)>830) { lines.push(current); current=word; }
    else current += (current?' ':'')+word;
  }
  if (current) lines.push(current);
  cell(265,350,842,40,lines[0]);
  if (lines[1]) cell(265,390,842,40,lines.slice(1).join(' '),{size:26});
  else if (p.size) {
    const outside = line.outsideConfirmed || /\b(?:OD|outer|outside|external)\b/i.test(p.description || '');
    cell(265,390,842,40,(outside?'OD Size :- ':'PO Size :- ')+p.size,{size:26});
  }
  const itemCode = p.itemCode || j.itemCode;
  if (itemCode) cell(265,430,842,40,'Item Code :- '+itemCode,{size:27});
  cell(1107,350,238,40,'Location :'); cell(1345,350,255,40,h.location,{size:26});
  cell(0,470,265,43,'Delivery Date  :'); cell(265,470,390,43,dateText(h.deliveryDate || order.due));

  box(0,551,655,89);
  cell(0,551,265,89,'Quantity       :');
  const quantity = clean(j.quantity || p.quantity).replace(/\s*(NOS|pcs)$/i,' Pcs');
  cell(265,551,390,89,quantity,{center:true});
  const colour = clean(j.paperColor);
  for (const [x,w,title,value] of [[655,130,'Brown',/brown|both/i.test(colour)?'✓':''],
    [785,95,'White',/white|both/i.test(colour)?'✓':''],[880,227,'Flute',j.flute]]) {
    box(x,551,w,89); strong(x,596,x+w,596);
    cell(x,551,w,45,title,{center:true,size:27}); cell(x,596,w,44,value,{center:true});
  }

  for (const [x,w,title,value] of [[265,255,'Length',j.boxLength],[520,135,'Width',j.boxWidth],[655,130,'Height',j.boxHeight]]) {
    box(x,640,w,172); strong(x,725,x+w,725);
    cell(x,640,w,85,title,{center:true}); cell(x,725,w,87,value,{center:true,size:30});
  }
  const outside = line.outsideConfirmed || /\b(?:OD|outer|outside|external)\b/i.test(p.description || '');
  cell(0,725,265,45,'Box Size   MM'); cell(0,770,265,42,outside?'OD :':'PO :');
  cell(0,812,265,45,'Sheet Size  :');
  for (const [x,w,value] of [[520,135,j.sheetWidth],[655,130,j.sheetLength]]) {
    box(x,812,w,45); cell(x,812,w,45,value,{center:true});
  }
  cell(880,770,227,42,'SCORING SIZE',{size:27});
  for (const [x,w,value] of [[880,227,j.score1],[1107,238,j.score2],[1345,178,j.score3]]) {
    box(x,812,w,45); cell(x,812,w,45,value,{center:true});
  }

  cell(0,901,265,45,'Paper Comb :');
  for (const [x,w] of [[265,255],[520,135],[655,130],[785,95],[880,227]]) box(x,901,w,45);
  cell(265,901,842,45,j.paperCombination,{center:true,size:25});
  cell(1345,901,178,45,'PLY',{center:true}); box(1523,901,77,45);
  cell(1523,901,77,45,j.ply,{center:true});

  cell(0,989,265,45,'Join :'); box(265,989,390,89);
  strong(520,989,520,1078); strong(265,1034,655,1034);
  cell(265,989,255,45,'GLUE',{center:true}); cell(265,1034,255,44,'PIN',{center:true});
  const joint = clean(j.joint);
  if (/glue|both/i.test(joint)) cell(520,989,135,45,'✓',{center:true});
  if (/pin|both/i.test(joint)) cell(520,1034,135,44,'✓',{center:true});

  cell(0,1121,265,44,'Printing  :');
  cell(265,1121,400,44,j.printing,{center:true,size:26});
  for (const y of [1165,1205,1248,1293]) strong(265,y,665,y,3);
  cell(1107,1121,238,44,'No. of colours  :',{size:25});
  cell(1345,1121,178,44,j.colorCount,{center:true}); strong(1345,1165,1523,1165,2);
  cell(1107,1205,238,43,'Delivery Mode :',{size:25});
  cell(1345,1205,205,43,j.deliveryMode,{center:true,size:24}); strong(1345,1248,1550,1248,2);
  cell(0,1337,265,43,'Finished Qty :');
  cell(265,1337,400,43,j.finishedQuantity,{center:true});
  for (const y of [1380,1422]) strong(265,y,665,y,3);

  return '<section class="excel-print-page"><svg xmlns="http://www.w3.org/2000/svg" class="excel-job-sheet" viewBox="0 0 1600 1430" role="img" aria-label="Job card print sheet">'+
    '<rect width="1600" height="1430" fill="'+background+'"/>'+grid.join('')+masks.join('')+borders.join('')+text.join('')+'</svg></section>';
}
