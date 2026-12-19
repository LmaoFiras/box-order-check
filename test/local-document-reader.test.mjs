import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalDocumentReader, createSequentialOcr, DOCUMENT_LIMITS, fitRaster } from '../src/localDocumentReader.mjs';

const pdfFile=(size=1)=>({name:'order.pdf',type:'application/pdf',size,arrayBuffer:async()=>new ArrayBuffer(3)});
const csvFallback=lines=>lines.filter(line=>/^PO-ITEM: /.test(line)).map(line=>({itemCode:line.slice(9)}));
const layout={pdfLayoutLines:(_page,items)=>items.map(item=>item.str),parsePurchaseOrderItems:csvFallback};
function setup(pages,{limits=DOCUMENT_LIMITS}={}){
  const log={renders:[],cleans:[],canvas:[],boots:0,ocr:[],destroyed:0};
  const pdf={
    OPS:{paintImageXObject:52},
    getDocument:()=>({
      promise:Promise.resolve({
        numPages:pages.length,
        getPage:async i=>({
          async getTextContent(){return {items:pages[i-1].text.map(str=>({str}))};},
          async getOperatorList(){return {fnArray:pages[i-1].image ? [52] : []};},
          getViewport:({scale})=>({width:600*scale,height:800*scale}),
          render({canvas}){log.renders.push(i);canvas.page=i;return {promise:Promise.resolve()};},
          cleanup(){log.cleans.push(i);},
        }),
      }),
      async destroy(){log.destroyed++;},
    }),
  };
  const ocr=createSequentialOcr({makeWorker:async()=>{
    log.boots++;
    return {recognize:async canvas=>{
      log.ocr.push(canvas.page);
      return {data: {text:pages[canvas.page-1].ocr,confidence:pages[canvas.page-1].confidence}};
    },terminate:async()=>{}};
  }});
  const reader=createLocalDocumentReader({
    loadPdf:async()=>pdf, ocr, limits,
    getCanvas(width,height){const canvas={width,height,getContext(){return {};}};log.canvas.push(canvas);return canvas;},
    extractPdf:()=>null,extractOcr:()=>null,
  });
  return {reader,log};
}
test('mixed PDF reads ordered pages, respects sparse scan overlays and does not OCR normal text',async()=>{
  const {reader,log}=setup([
    {text:['PO-ITEM: A1','Ordinary selectable order text']},
    {text:['Page two of purchase order; selectable page footer only'],image:true,ocr:'PO-ITEM: A2',confidence:73},
    {text:['PO-ITEM: A3','This selectable page contains the rest of the delivery notes.']},
    {text:[],image:true,ocr:'PO-ITEM: A4',confidence:95},
  ]);
  const result=await reader.read(pdfFile(),null,layout);
  assert.equal(result.method,'Mixed PDF (text + OCR)');
  assert.equal(result.confidence,73);
  assert.deepEqual(result.lineItems.map(o=>o.itemCode),['A1','A2','A3','A4']);
  assert.deepEqual(log.ocr,[2,4]);
  assert.deepEqual(log.renders,[2,4]);
  assert.deepEqual(log.cleans,[1,2,3,4]);
  assert.equal(log.boots,1);
  assert.equal(log.destroyed,1);
  assert.ok(log.canvas.every(c=>c.width===0&&c.height===0));
  await reader.reset();
});
test('PDF and canvas limits fail before reading excessively large inputs',async()=>{
  const {reader,log}=setup([{text:[]},{text:[]}],{limits:{...DOCUMENT_LIMITS,pages:1,fileBytes:6}});
  await assert.rejects(reader.read(pdfFile(10),null,layout),/no larger/);
  await assert.rejects(reader.read(pdfFile(),null,layout),/too many pages/);
  assert.equal(log.destroyed,1);
  assert.equal(log.renders.length,0);
  const box=fitRaster(7800,6000,2.25);
  assert.ok(box.width*box.height<=DOCUMENT_LIMITS.canvasPixels);
  assert.ok(Math.max(box.width,box.height)<=DOCUMENT_LIMITS.canvasEdge);
});
test('OCR queues concurrent calls, reuses setup, releases at idle and starts fresh on reset',async()=>{
  let boots=0,stops=0,active=0,peak=0;
  const runtime=createSequentialOcr({idleMs:12,makeWorker:async()=>({
    recognize:async n=>{active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,4));active--;return n;},
    terminate:async()=>{stops++;},
    ...(boots++,{}),
  })});
  assert.deepEqual(await Promise.all([runtime.recognize(1),runtime.recognize(2),runtime.recognize(3)]),[1,2,3]);
  assert.equal(boots,1);
  assert.equal(peak,1);
  await new Promise(r=>setTimeout(r,40));
  assert.equal(stops,1);
  assert.equal(await runtime.recognize(4),4);
  assert.equal(boots,2);
  await runtime.reset();
  assert.equal(stops,2);
});
test('reset rejects stale OCR even when the worker operation never settles',async()=>{
  let resolveStarted;
  const started=new Promise(r=>{resolveStarted=r;});
  let closes=0, boots=0;
  const runtime=createSequentialOcr({makeWorker:async()=>{
    const boot=++boots;
    return{recognize:async value=>{
      if(boot===1){resolveStarted();return new Promise(()=>{});}
      return value;
    },terminate:async()=>{closes++;}};
  }});
  const reading=runtime.recognize('old');
  await started;
  const rejection=assert.rejects(reading,{name:'AbortError'});
  await runtime.reset();
  await rejection;
  assert.equal(closes,1);
  assert.equal(await runtime.recognize('new'),'new');
  await runtime.reset();
});

test('a stuck worker times out and does not block subsequent scans',async()=>{
  let boots=0,stops=0;
  const runtime=createSequentialOcr({operationTimeoutMs:12,makeWorker:async()=>{
    const boot=++boots;
    return {recognize:async n=>boot===1?new Promise(()=>{}):n,terminate:async()=>{stops++;}};
  }});
  await assert.rejects(runtime.recognize(1),/timed out/);
  assert.equal(await runtime.recognize(2),2);
  assert.equal(boots,2);
  assert.equal(stops,1);
  await runtime.reset();
});
