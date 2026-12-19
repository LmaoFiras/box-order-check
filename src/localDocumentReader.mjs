import { extractPoFromPdfPages, extractPoFromOcrText } from './extractPo.mjs';

export const DOCUMENT_LIMITS = Object.freeze({
  fileBytes: 40 * 1024 * 1024,
  pages: 60,
  canvasPixels: 10_000_000,
  ocrPages: 25,
  canvasEdge: 4096,
  ocrIdleMs: 45000,
  ocrTimeoutMs: 90000,
});
const OCR_SCALE = 2.25;
let pdfModulePromise;
function loadPdfJs() {
  if (!pdfModulePromise) {
    pdfModulePromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdf, worker]) => {
      pdf.GlobalWorkerOptions.workerSrc = worker.default;
      return pdf;
    }).catch(error => { pdfModulePromise = undefined; throw error; });
  }
  return pdfModulePromise;
}
async function makeOcrWorker(logger) {
  const { createWorker } = await import('tesseract.js');
  return createWorker('eng', 1, {
    langPath: '/tessdata',
    workerPath: '/tesseract/worker.min.js',
    corePath: '/tesseract/core',
    workerBlobURL: false,
    logger,
  });
}
function cancelError() { return new DOMException('The document read was cancelled.', 'AbortError'); }
function assertActive(signal) { if (signal.aborted) throw cancelError(); }
function safeClose(worker) { if (worker) return Promise.resolve().then(() => worker.terminate()).catch(() => {}); }
function interruptible(promise, signal, timeoutMs) {
  if (signal.aborted) return Promise.reject(cancelError());
  return new Promise((resolve, reject) => {
    const abort = () => {release();reject(cancelError());};
    const timer=timeoutMs ? setTimeout(() => {release();reject(new Error('OCR timed out. Try a clearer scan or split the document.'));},timeoutMs) : null;
    function release(){clearTimeout(timer);signal.removeEventListener('abort',abort);}
    signal.addEventListener('abort',abort,{once:true});
    Promise.resolve(promise).then(value=>{release();resolve(value);},error=>{release();reject(error);});
  });
}

export function createSequentialOcr({ makeWorker = makeOcrWorker, idleMs = DOCUMENT_LIMITS.ocrIdleMs, operationTimeoutMs = DOCUMENT_LIMITS.ocrTimeoutMs } = {}) {
  const newLane = () => ({ controller:new AbortController(), tail:Promise.resolve(), worker:null, progress:null, timer:null, waiting:0 });
  let lane = newLane();
  function stop(current) {
    clearTimeout(current.timer);
    current.controller.abort();
    current.progress=null;
    const worker=current.worker;
    current.worker=null;
    return safeClose(worker);
  }
  function reset() {
    const previous=lane;
    lane=newLane();
    return stop(previous);
  }
  function recognize(image, progress, externalSignal) {
    const current=lane;
    const signal=current.controller.signal;
    assertActive(signal);
    if(externalSignal) assertActive(externalSignal);
    clearTimeout(current.timer);
    current.waiting++;
    const operation=current.tail.then(async () => {
      assertActive(signal);
      if(externalSignal) assertActive(externalSignal);
      current.progress=progress;
      try {
        if(!current.worker) {
          let expired=false;
          const creating=Promise.resolve()
            .then(() => makeWorker(message => {if(!expired)current.progress?.(message.status,message.progress);}))
            .then(worker=>{
              if(signal.aborted||expired) { void safeClose(worker); throw cancelError(); }
              current.worker=worker;
              return worker;
            });
          try { await interruptible(creating,signal,operationTimeoutMs); }
          catch(error){expired=true;throw error;}
        }
        return await interruptible(current.worker.recognize(image),signal,operationTimeoutMs);
      } catch(error) {
        const worker=current.worker;
        current.worker=null;
        void safeClose(worker);
        throw error;
      } finally {
        current.progress=null;
      }
    });
    current.tail=operation.catch(() => {}).finally(() => {
      current.waiting--;
      if(!current.waiting && current.worker && !signal.aborted) {
        current.timer=setTimeout(() => {
          const worker=current.worker;
          current.worker=null;
          void safeClose(worker);
        },idleMs);
        current.timer.unref?.();
      }
    });
    return operation;
  }
  return {recognize,reset};
}

function defaultCanvas(width,height) {
  const canvas=document.createElement('canvas');
  canvas.width=width; canvas.height=height;
  return canvas;
}
export function fitRaster(width,height,scale=1,limits=DOCUMENT_LIMITS) {
  if(!(width>0&&height>0&&Number.isFinite(width)&&Number.isFinite(height))) {
    throw new Error('The document has an invalid page or image size.');
  }
  const safeScale=Math.min(scale, limits.canvasEdge/width, limits.canvasEdge/height,
    Math.sqrt(limits.canvasPixels/(width*height)));
  return {scale:safeScale,width:Math.max(1,Math.floor(width*safeScale)),height:Math.max(1,Math.floor(height*safeScale))};
}
function clearCanvas(canvas) { if(canvas){canvas.width=0;canvas.height=0;} }

function words(text) { return text.match(/[\p{L}\p{N}]+/gu)?.length || 0; }
async function wantsOcr(page, text, pdf, items) {
  const readable=text.trim();
  if(readable.length>=140 && words(readable)>=16) {
    const points=items.filter(item=>item.str?.trim()&&item.transform).map(item=>item.transform[5]);
    const bodyHeight=points.length ? points.reduce((a,b)=>Math.max(a,b),-Infinity)-points.reduce((a,b)=>Math.min(a,b),Infinity) : Infinity;
    const pageHeight=page.getViewport({scale:1}).height;
    if(bodyHeight>pageHeight*0.22) return false;
  }
  if(!readable || words(readable)<3) return true;
  if(typeof page.getOperatorList!=='function' || !pdf.OPS) return readable.length<40;
  // A page with a selectable footer or stamp but a raster body needs OCR.
  // A short, genuinely digital page should not bootstrap the OCR worker.
  const imageOperations=new Set(Object.entries(pdf.OPS).filter(([key])=>key.startsWith('paintImage')||key.startsWith('paintJpeg')||key.startsWith('paintInlineImage')).map(([,value])=>value));
  const operators=await page.getOperatorList();
  return operators.fnArray.some(op=>imageOperations.has(op));
}

function mergeGroups(groups) {
  const merged={lineItems:[],warnings:[]};
  for(const group of groups) {
    for(const [key,value] of Object.entries(group.extractedPo||{})) {
      if(key==='warnings'||key==='lineItems'||!value) continue;
      if(!merged[key] || ['totalValue','tax','netTotal'].includes(key)) merged[key]=value;
    }
    merged.lineItems.push(...group.lineItems);
    merged.warnings.push(...(group.extractedPo?.warnings||[]));
  }
  merged.warnings=[...new Set(merged.warnings)];
  return merged;
}

export function createLocalDocumentReader({
  loadPdf=loadPdfJs, ocr=createSequentialOcr(), getCanvas=defaultCanvas,
  decodeImage=typeof createImageBitmap==='function' ? file=>createImageBitmap(file) : null,
  limits=DOCUMENT_LIMITS, extractPdf=extractPoFromPdfPages, extractOcr=extractPoFromOcrText,
}={}) {
  let current=new AbortController();
  function reset() {
    const previous=current;
    current=new AbortController();
    previous.abort();
    return ocr.reset();
  }
  async function read(file,onProgress,{pdfLayoutLines,parsePurchaseOrderItems}={}) {
    const signal=current.signal;
    if(file.size>limits.fileBytes) throw new Error(`Choose a document no larger than ${Math.floor(limits.fileBytes/1024/1024)} MB.`);
    const isPdf=file.type==='application/pdf'||/\.pdf$/i.test(file.name||'');
    if(!isPdf&&!/^image\//i.test(file.type||'')) throw new Error('Choose a PDF or image file.');
    const fallback=lines=>parsePurchaseOrderItems?.(lines)||[];
    const safeProgress=(stage,progress)=>{ if(!signal.aborted) onProgress?.(stage,progress); };
    const record=(group,extractedPo)=>({extractedPo,lineItems:extractedPo?.lineItems?.length ? extractedPo.lineItems : fallback(group.flatMap(page=>page.lines))});
    if(!isPdf) {
      let bitmap,canvas;
      try {
    if(!decodeImage) throw new Error('This browser cannot safely read images. Open Pure Pack Boxes in a current desktop browser, or convert the image to PDF.');
        bitmap=await decodeImage(file);
        assertActive(signal);
        const box=fitRaster(bitmap.width,bitmap.height,1,limits);
        canvas=getCanvas(box.width,box.height);
        canvas.getContext('2d').drawImage(bitmap,0,0,box.width,box.height);
        const {data}=await ocr.recognize(canvas,safeProgress,signal);
        assertActive(signal);
        const text=data.text||'';
        return {text,method:'Image scan (OCR)',confidence:Math.round(data.confidence||0),
          ...record([{lines:text.split(/\r?\n/)}],extractOcr(text))};
      } finally { bitmap?.close(); clearCanvas(canvas); }
    }

    let loading;
    let destruction;
    const destroy=()=>{
      if(loading && !destruction) destruction=Promise.resolve().then(()=>loading.destroy()).catch(()=>{});
      return destruction;
    };
    const abort=()=>{ void destroy(); };
    try {
      const pdf=await loadPdf();
      assertActive(signal);
      if(typeof pdfLayoutLines!=='function') throw new Error('The PDF layout reader is unavailable.');
      const bytes=await file.arrayBuffer();
      assertActive(signal);
      loading=pdf.getDocument({data:new Uint8Array(bytes)});
      signal.addEventListener('abort',abort,{once:true});
      const document=await loading.promise;
      if(document.numPages>limits.pages) throw new Error(`This PDF has too many pages. Split it into documents of ${limits.pages} pages or fewer.`);
      const pages=[],confidences=[];
      for(let pageNumber=1;pageNumber<=document.numPages;pageNumber++){
        assertActive(signal);
        const page=await document.getPage(pageNumber);
        let canvas;
        try{
          const {items}=await page.getTextContent();
          const lines=pdfLayoutLines(page,items);
          if(await wantsOcr(page,lines.join('\n'),pdf,items)){
            assertActive(signal);
            if(confidences.length>=limits.ocrPages) throw new Error(`This PDF has too many scanned pages. Split it into documents with ${limits.ocrPages} scanned pages or fewer.`);
            const original=page.getViewport({scale:1});
            const box=fitRaster(original.width,original.height,OCR_SCALE,limits);
            const viewport=page.getViewport({scale:box.scale});
            canvas=getCanvas(box.width,box.height);
            const render=page.render({canvas,canvasContext:canvas.getContext('2d'),viewport});
            const cancelRender=()=>{render.cancel?.();};
            signal.addEventListener('abort',cancelRender,{once:true});
            try { await render.promise; } finally { signal.removeEventListener('abort',cancelRender); }
            assertActive(signal);
            const {data}=await ocr.recognize(canvas,safeProgress,signal);
            assertActive(signal);
            confidences.push(Number(data.confidence)||0);
            pages.push({type:'ocr',lines:String(data.text||'').split(/\r?\n/)});
          }else{
            pages.push({type:'text',lines,items});
          }
        } finally {
          clearCanvas(canvas);
          page.cleanup?.();
        }
        safeProgress('reading pages',pageNumber/document.numPages);
      }
      assertActive(signal);
      const groups=[];
      for(const page of pages){
        if(groups.at(-1)?.type!==page.type) groups.push({type:page.type,pages:[]});
        groups.at(-1).pages.push(page);
      }
      const parsed=groups.map(({type,pages:group})=>record(group,type==='text' ? extractPdf(group.map(p=>p.items)) :
        extractOcr(group.flatMap(p=>p.lines).join('\n'))));
      const text=pages.flatMap(p=>p.lines).join('\n').trim();
      const method=groups.length>1 ? 'Mixed PDF (text + OCR)' : confidences.length ? 'Scanned PDF (OCR)' : 'PDF text';
      const confidence=confidences.length ? Math.round(Math.min(...confidences)) : null;
      if(parsed.length===1) return {text,method,confidence,...parsed[0]};
      const extractedPo=mergeGroups(parsed);
      if(parsed.some(group=>group.lineItems.length===0)) extractedPo.warnings.push('One or more page groups did not yield product lines. Check all source pages.');
      return {text,method,confidence,extractedPo,lineItems:extractedPo.lineItems};
    } catch(error) {
      if(signal.aborted) throw cancelError();
      throw error;
    } finally {
      signal.removeEventListener('abort',abort);
      await destroy();
    }
  }
  return {read,reset};
}

const defaultReader=createLocalDocumentReader();
export const readLocalDocument=defaultReader.read;
export const resetLocalDocumentReader=defaultReader.reset;
