const escape = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Coordinates follow the supplied spreadsheet image, with the same cells on every card.
export function printSheetHtml(order) {
  const h = order.jobOrderDetails || {};
  const line = order.lineItems?.[0] || {};
  const j = line.job || {};
  const p = line.po || {};
  const outsideKnown = line.outsideConfirmed || /\b(?:OD|outer|outside|external)\b/i.test(p.description || '');
  const parts = ['<svg xmlns="http://www.w3.org/2000/svg" class="excel-job-sheet" viewBox="0 0 1600 1466" role="img" aria-label="Job card print sheet">',
    '<rect width="1600" height="1466" fill="#fafafa"/>'];
  const rule = (x1,y1,x2,y2, color='#cfcfcf', width=1) =>
    parts.push('<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="'+color+'" stroke-width="'+width+'"/>');
  const box = (x,y,w,height) => parts.push('<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+height+'" fill="none" stroke="#222" stroke-width="1.5"/>');
  const label = (x,y,value,{center=false, normal=false, underline=false, size=28, fit=0}={}) => {
    if (value === undefined || value === null || value === '' || value === false) return;
    parts.push('<text x="'+x+'" y="'+y+'" font-family="Arial, sans-serif" font-size="'+size+'" font-weight="'+(normal?'400':'700')+'" fill="#111" dominant-baseline="middle" text-anchor="'+(center?'middle':'start')+'"'+(underline?' text-decoration="underline"':'')+(fit && String(value).length > 44 ? ' textLength="'+fit+'" lengthAdjust="spacingAndGlyphs"' : '')+'>'+escape(value)+'</text>');
  };
  for (const y of [0,45,90,135,180,225,270,315,360,400,440,480,525,570,612,657,702,790,835,879,924,969,1014,1059,1104,1149,1194,1239,1284,1329,1374,1419,1465]) rule(0,y,1600,y);
  for (const x of [0,272,533,671,805,903,1062,1304,1487,1599]) rule(x,135,x,1465);
  rule(0,135,1600,135,'#222',1.5);
  label(800,24,order.supplier,{center:true,underline:true,size:30});
  label(800,69,order.supplierLocation,{center:true,underline:true,size:30});
  label(800,113,'JOB CARD',{center:true,underline:true,size:30});
  label(5,203,'Customer name  :'); label(278,203,h.customerName);
  label(1067,203,'Job No  :'); label(1310,203,h.jobNo);
  label(5,294,'LPO NO          :'); label(278,294,h.lpoNumber);
  label(676,294,'LPO Date :'); label(842,294,h.lpoDate);
  label(1067,294,'Date     :'); label(1310,294,h.jobDate);
  label(5,382,'Description   :');
  const description = j.description || p.description || '';
  const words = description.split(/\s+/); const lines = []; let current = '';
  for (const word of words) {
    if (current && (current+' '+word).length > 57) { lines.push(current); current = word; }
    else current += (current?' ':'') + word;
  }
  if (current) lines.push(current);
  label(278,382,lines[0] || '',{fit:765});
  if (lines[1]) label(278,421,lines.slice(1).join(' '),{size:26});
  else if (p.size) label(278,421,(line.outsideConfirmed || /\b(?:OD|outer|outside|external)\b/i.test(p.description || '') ? 'OD Size :- ' : 'PO Size :- ')+p.size);
  label(278,460,'Item Code :- '+(p.itemCode || j.itemCode || ''));
  label(1067,382,'Location :'); label(1310,382,h.location);
  label(5,505,'Delivery Date  :'); label(278,505,h.deliveryDate || order.due);
  box(1062,525,425,45); box(1062,570,425,42); box(1062,612,425,45);
 rule(1304,525,1304,657,'#222',1.5);
 label(1067,548,'Starting Time :-',{normal:true}); label(1310,548,j.startingTime,{normal:true,size:26});
 label(1067,591,'Ending Time :-',{normal:true}); label(1310,591,j.endingTime,{normal:true,size:26});
 label(1067,634,'Current Price :-',{normal:true}); label(1396,634,j.currentPrice,{center:true,normal:true,size:27});
 box(0,570,671,87); label(15,615,'Quantity       :');
 label(472,615,String(j.quantity || p.quantity || '').replace(/\s*(NOS|pcs)$/i,' Pcs'),{center:true});
 for (const [x,w,title,value] of [[671,134,'Brown',/brown/i.test(j.paperColor||'')?'✓':''],[805,98,'White',/white/i.test(j.paperColor||'')?'✓':''],[903,159,'Flute',j.flute]]) {
   box(x,570,w,87); rule(x,612,x+w,612,'#222',1.5);
   label(x+w/2,591,title,{center:true}); label(x+w/2,634,value,{center:true});
 }
 for (const [x,w,title,value] of [[272,261,'Length',j.boxLength],[533,138,'Width',j.boxWidth],[671,134,'Height',j.boxHeight]]) {
   box(x,657,w,133); rule(x,702,x+w,702,'#222',1.5);
   label(x+w/2,680,title,{center:true}); label(x+w/2,748,value,{center:true,size:30});
 }
 label(5,726,'Box Size   MM'); label(5,771,outsideKnown ? 'OD :' : 'PO :');
 label(5,813,'Sheet Size  :'); box(533,790,138,45); box(671,790,134,45);
 label(602,813,j.sheetWidth,{center:true}); label(738,813,j.sheetLength,{center:true});
 label(908,768,'SCORING SIZE');
 for (const [x,w,value] of [[903,159,j.score1],[1062,242,j.score2],[1304,183,j.score3]]) {
   box(x,790,w,45); label(x+w/2,813,value,{center:true});
 }
 label(5,902,'Paper Comb :');
 for (const [x,w] of [[272,261],[533,138],[671,134],[805,98],[903,159]]) box(x,879,w,45);
 label(667,902,j.paperCombination,{center:true,size:24});
 label(1395,902,'PLY',{center:true}); box(1487,879,113,45); label(1543,902,j.ply,{center:true});
 label(5,995,'Join :'); box(272,969,399,90); rule(533,969,533,1059,'#222',1.5); rule(272,1014,671,1014,'#222',1.5);
 label(402,992,'GLUE',{center:true}); label(402,1037,'PIN',{center:true});
 if (/glue/i.test(j.joint||'')) label(602,992,'✓',{center:true});
 if (/pin/i.test(j.joint||'')) label(602,1037,'✓',{center:true});
 label(5,1127,'Printing  :'); label(472,1127,j.printing,{center:true});
 for (const y of [1149,1190,1235,1280,1370,1415,1460]) rule(277,y,682,y,'#111',3);
 label(1067,1127,'No. of colours  :'); rule(1304,1149,1487,1149,'#111',2);
 label(1395,1127,j.colorCount,{center:true});
 label(1067,1220,'Delivery Mode :'); rule(1308,1235,1512,1235,'#111',2);
 label(1405,1215,j.deliveryMode,{center:true,size:24});
 label(5,1349,'Finished Qty :'); label(472,1349,j.finishedQuantity,{center:true});
 parts.push('</svg>');
 return '<section class="excel-print-page">'+parts.join('')+'</section>';
}
