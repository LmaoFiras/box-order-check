import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { generateJob, splitJobCards, rebuildImportedCard, enforceDimensionRule, dimensionConflict, hasOrderDimensionConflict } from './generateJob.mjs';
import { printSheetHtml } from './printLayout.mjs';
import { readDocumentWithAi } from './aiClient.mjs';
import AiReading from './AiReading.jsx';
import { teamApi } from './teamClient.js';
import { extractPoFromPdfPages } from './extractPo.mjs';
import GeneratedJobReview from './GeneratedJobReview.jsx';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createWorker } from 'tesseract.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const startingOrders = [
  {
    id: 'PO-4821', customer: 'Northstar Foods', product: 'Frozen meal carton',
    due: '18 Dec 2026', status: 'Needs review', risk: 'high', companyContact: '', companyTrn: '', supplierTrn: '', paymentDays: '',
    po: { size: '240 × 180 × 55 mm', board: 'E-flute, 3-ply', quantity: '12,000 pcs', delivery: '18 Dec 2026' },
    job: { size: '240 × 180 × 55 mm', board: 'E-flute, 5-ply', quantity: '12,000 pcs', delivery: '18 Dec 2026' },
    issues: ['Board specification differs: PO says 3-ply; job card says 5-ply.']
  },
  {
    id: 'PO-4819', customer: 'Al Noor Pharmacy', product: 'Medicine shipper box',
    due: '19 Dec 2026', status: 'Needs review', risk: 'medium', companyContact: '', companyTrn: '', supplierTrn: '', paymentDays: '',
    po: { size: '320 × 220 × 160 mm', board: 'B-flute, 5-ply', quantity: '4,000 pcs', delivery: '19 Dec 2026' },
    job: { size: '320 × 220 × 160 mm', board: 'B-flute, 5-ply', quantity: '4,000 pcs', delivery: '19 Dec 2026' },
    issues: ['Delivery date on the scanned PO is low confidence. Confirm against the original.']
  },
  {
    id: 'PO-4817', customer: 'Cedar Home', product: 'Retail shipping carton',
    due: '21 Dec 2026', status: 'Approved', risk: 'low', companyContact: '', companyTrn: '', supplierTrn: '', paymentDays: '',
    po: { size: '400 × 300 × 250 mm', board: 'BC-flute, 5-ply', quantity: '2,500 pcs', delivery: '21 Dec 2026' },
    job: { size: '400 × 300 × 250 mm', board: 'BC-flute, 5-ply', quantity: '2,500 pcs', delivery: '21 Dec 2026' },
    issues: []
  },
  {
    id: 'PO-4812', customer: 'Gulf Garden', product: 'Produce tray',
    due: '23 Dec 2026', status: 'In production', risk: 'low', companyContact: '', companyTrn: '', supplierTrn: '', paymentDays: '',
    po: { size: '360 × 260 × 120 mm', board: 'B-flute, 3-ply', quantity: '8,000 pcs', delivery: '23 Dec 2026' },
    job: { size: '360 × 260 × 120 mm', board: 'B-flute, 3-ply', quantity: '8,000 pcs', delivery: '23 Dec 2026' },
    issues: []
  }
];

const itemFields = [
  ['itemCode', 'Item code'],
  ['description', 'Description'],
  ['size', 'Dimensions'],
  ['board', 'Board / material'],
  ['quantity', 'Quantity'],
  ['rate', 'Rate / unit price'],
  ['amount', 'Line amount']
];
const productFields = itemFields.filter(([key]) => key !== 'itemCode');
const jobFields = productFields.filter(([key]) => !['rate', 'amount'].includes(key));
const comparedFields = jobFields;
const jobHeaderFields = [
  ['customerName', 'Customer on job card'], ['jobNo', 'Job number'], ['lpoNumber', 'LPO number on job card'],
  ['lpoDate', 'LPO date'], ['jobDate', 'Job card date'],
  ['location', 'Production / delivery location'], ['deliveryDate', 'Delivery date']
];
const jobProductionFields = [
  ['boxLength', 'Box length (OD mm)'], ['boxWidth', 'Box width (OD mm)'], ['boxHeight', 'Box height (OD mm)'],
  ['sheetWidth', 'Sheet width (mm)'], ['sheetLength', 'Sheet length (mm)'],
  ['score1', 'Scoring size 1 (mm)'], ['score2', 'Scoring size 2 (mm)'], ['score3', 'Scoring size 3 (mm)'],
  ['paperColor', 'Paper color'], ['flute', 'Flute'], ['ply', 'Ply'], ['paperCombination', 'Paper combination'],
  ['joint', 'Joint'], ['printing', 'Printing'], ['colorCount', 'Number of colours'], ['deliveryMode', 'Delivery mode'],
  ['finishedQuantity', 'Finished quantity'], ['startingTime', 'Starting time'], ['endingTime', 'Ending time'], ['currentPrice', 'Current price']
];
const jobProductFields = jobFields.filter(([key]) => !['size'].includes(key));
const blankJobDetails = () => Object.fromEntries(jobHeaderFields.map(([key]) => [key, '']));
const blankJobSpecs = () => Object.fromEntries(jobProductionFields.map(([key]) => [key, '']));
const normalizeValue = value => value.toLowerCase().replace(/\s+/g, ' ').trim();
const numericValue = value => Number(String(value || '').replace(/[^\d.-]/g, '')) || 0;
const newLineId = () => globalThis.crypto?.randomUUID?.() || `line-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const OCR_LANGUAGE_PATH = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0';

function emptyLineItem() {
  const blank = Object.fromEntries(itemFields.map(([key]) => [key, '']));
  return { lineId: newLineId(), po: { ...blank }, job: { ...blank, ...blankJobSpecs() }, additionalDescriptionEnabled: false, additionalDescriptionBy: 'customer', additionalDescription: '' };
}

function orderLineItems(order) {
  if (order.lineItems?.length) return order.lineItems;
  const legacy = side => ({
    itemCode: '', description: order.product || '',
    size: order[side]?.size || '', board: order[side]?.board || '',
    quantity: order[side]?.quantity || '',
    rate: order[side]?.rate || '', amount: order[side]?.amount || ''
  });
  return [{ po: legacy('po'), job: legacy('job') }];
}

function pdfLayoutLines(page, items) {
  const rows = [];
  for (const item of items.filter(entry => entry.str?.trim())) {
    const y = item.transform?.[5] || 0;
    let row = rows.find(entry => Math.abs(entry.y - y) <= 2);
    if (!row) { row = { y, items: [] }; rows.push(row); }
    row.items.push({ x: item.transform?.[4] || 0, width: item.width || 0, text: item.str.trim() });
  }
  return rows.sort((a, b) => b.y - a.y)
    .map(row => {
      const items = row.items.sort((a, b) => a.x - b.x);
      let line = '';
      let previous = null;
      for (const item of items) {
        if (!item.text.trim()) continue;
        const gap = previous ? item.x - (previous.x + (previous.width || 0)) : 0;
        line += `${previous ? gap >= 8 ? ' | ' : ' ' : ''}${item.text}`;
        previous = item;
      }
      return line.replace(/\s+/g, ' ').trim();
    })
    .filter(Boolean);
}

function parseColumnDeliveryAddress(lines) {
  const normalize = value => value.toLowerCase().replace(/[^a-z]/g, '');
  for (let index = 0; index < lines.length; index++) {
    const headers = lines[index].split(/\s*\|\s*/).map(normalize);
    const addressColumn = headers.findIndex(cell => ['deliverto', 'deliveryaddress', 'shipto', 'destination'].includes(cell));
    if (addressColumn < 0) continue;
    const addressParts = [];
    for (let row = index + 1; row < Math.min(lines.length, index + 6); row++) {
      const cells = lines[row].split(/\s*\|\s*/).map(cell => cell.trim());
      if (cells.length <= addressColumn) break;
      const wholeRow = cells.join(' ');
      const value = cells[addressColumn];
      if (/\b(?:TRN|tax\s+registration|contact|e-?mail)\b/i.test(wholeRow) || /@/.test(wholeRow)) break;
      if (value && !/^(?:-+|\[.*\])$/.test(value)) addressParts.push(value);
    }
    if (addressParts.length) return addressParts.join(', ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

function parsePurchaseOrderItems(lines) {
  const pipeItems = parsePipeDelimitedItems(lines);
  if (pipeItems.length) return pipeItems;
  const collected = [];
  let inTable = false;
  for (const line of lines) {
    const match = line.match(/^\s*(\d{1,3})\s+([A-Z0-9][A-Z0-9/-]{2,})\s+(.+)$/i);
    const looksLikeMaterialDescription = match && /^(?:ply|flute|kraft|brown|white|sheet|box|carton|board)$/i.test(match[2]);
    if (match && !looksLikeMaterialDescription) { collected.push({ serial: match[1], itemCode: match[2], text: match[3] }); inTable = true; }
    else if (/^(?:total|discount|tax|input\s+vat|net total|amount in words|delivery terms|remarks|note|prepared by|approved by|for\b)\b/i.test(line.trim())) inTable = false;
    else if (inTable) {
      collected[collected.length - 1].text += ` ${line}`;
    }
  }
  const structuredItems = collected.map(item => {
    const text = item.text.replace(/\s+/g, ' ').trim();
    const amount = text.match(/\b(NOS|PCS?|UNITS?|BOXES?)\s+([\d,]+(?:\.\d+)?)\s+([\d,.]+)\s+([\d,.]+)/i);
    const quantity = amount?.[2] || '';
    const description = amount ? text.slice(0, amount.index).trim() : text;
    const size = description.match(/\b\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*mm\b/i)?.[0] || '';
    const board = description.match(/\b\d+\s*[- ]?ply\b/i)?.[0] || '';
    return { itemCode: item.itemCode, description, size, board, quantity, rate: amount?.[3] || '', amount: amount?.[4] || '' };
  }).filter(item => item.description && item.quantity && item.rate && item.amount);
  return structuredItems.length ? structuredItems : parseScannedProductLines(lines);
}

function parsePipeDelimitedItems(lines) {
  const normalizeHeader = value => value.toLowerCase().replace(/[^a-z]/g, '');
  const numericCell = value => /^\s*(?=.*\d)[\d,]+(?:\.\d+)?\s*$/.test(value || '');
  let columns = null;
  let current = null;
  const items = [];
  const flush = () => {
    if (!current) return;
    const description = current.description.join(' ').replace(/\s+/g, ' ').trim();
    if (description && current.quantity && current.rate && current.amount) {
      const size = description.match(/\b\d+(?:[.,]\d+)?\s*[x×*]\s*\d+(?:[.,]\d+)?\s*[x×*]\s*\d+(?:[.,]\d+)?\s*(?:mm)?\b/i)?.[0] || '';
      const board = description.match(/\b\d+\s*[- ]?ply\b/i)?.[0] || '';
      items.push({ itemCode: '', description, size, board, quantity: current.quantity, rate: current.rate, amount: current.amount });
    }
    current = null;
  };

  for (const rawLine of lines) {
    const line = String(rawLine || '').trim();
    if (!line) continue;
    if (/^(?:sub\s*total|total\b|vat\b|discount\b|amount\s+chargeable|terms?\s*&\s*conditions|prepared\s+by|approved\s+by|accepted\s+by)\b/i.test(line)) {
      flush();
      columns = null;
      continue;
    }
    const cells = line.split(/\s*\|\s*/).map(cell => cell.trim());
    const headers = cells.map(normalizeHeader);
    const qtyIndex = headers.findIndex(cell => ['qty', 'quantity'].includes(cell));
    const rateIndex = headers.findIndex(cell => cell === 'rate' || cell === 'unitrate');
    const amountIndex = headers.findIndex(cell => cell === 'amount');
    const descriptionIndex = headers.findIndex(cell => cell.includes('description'));
    if (qtyIndex >= 0 && rateIndex >= 0 && amountIndex >= 0 && descriptionIndex >= 0) {
      const unitIndex = headers.findIndex(cell => cell === 'unit');
      columns = { qtyIndex, rateIndex, amountIndex, descriptionIndex, unitIndex, count: cells.length };
      continue;
    }
    // PDF text extraction can split or corrupt column headings. Recover a product
    // row from its serial number, unit, and numeric cells instead of trusting headers.
    const rowUnitIndex = cells.findIndex(cell => /^(?:pcs?|pieces|nos?|units?|boxes?|cartons?)$/i.test(cell));
    if (/^\d{1,3}$/.test(cells[0]) && rowUnitIndex > 1 && rowUnitIndex + 1 < cells.length) {
      const rowQtyIndex = rowUnitIndex - 1;
      const rowRateIndex = rowUnitIndex + 1;
      const numericIndexesAfterRate = cells.map((cell, index) => numericCell(cell) && index > rowRateIndex ? index : -1).filter(index => index >= 0);
      const rowAmountIndex = numericIndexesAfterRate.at(-1);
      const quantityValue = cells[rowQtyIndex] || '';
      const rate = cells[rowRateIndex] || '';
      const amount = rowAmountIndex >= 0 ? cells[rowAmountIndex] : '';
      if (numericCell(quantityValue) && numericCell(rate) && numericCell(amount)) {
        flush();
        current = {
          description: cells.slice(1, rowQtyIndex).filter(Boolean),
          quantity: `${quantityValue} ${cells[rowUnitIndex]}`,
          rate,
          amount
        };
        columns = { qtyIndex: rowQtyIndex, rateIndex: rowRateIndex, amountIndex: rowAmountIndex, descriptionIndex: 1, unitIndex: rowUnitIndex, count: cells.length };
        continue;
      }
    }
    if (!columns) continue;
    const isSerialRow = /^\d{1,3}$/.test(cells[0]) && cells.length >= columns.count - 1;
    if (isSerialRow) {
      flush();
      // Some PDF extractors split the QTY header differently from the data row.
      // The unit column is stable, so take the numeric cell immediately before it.
      const quantityIndex = columns.unitIndex > 0 ? columns.unitIndex - 1 : columns.qtyIndex;
      let quantityValue = cells[quantityIndex] || '';
      const unit = columns.unitIndex >= 0 ? cells[columns.unitIndex] : '';
      const rate = cells[columns.rateIndex] || '';
      const amount = cells[columns.amountIndex] || '';
      if (numericCell(quantityValue) && numericCell(rate) && numericCell(amount)) {
        const description = cells[columns.descriptionIndex] || '';
        current = { description: description ? [description] : [], quantity: `${quantityValue}${unit ? ` ${unit}` : ''}`, rate, amount };
      }
      continue;
    }
    if (!current) continue;
    if (/^(?:rate|discount|vat|amount|standard|\[?\d+(?:\.\d+)?%?\]?)$/i.test(cells[0])) continue;
    const continuation = cells.length < columns.count ? cells[0] : cells[columns.descriptionIndex];
    if (continuation && !/^[A-Z]{1,8}-\d{2,}$/i.test(continuation)) current.description.push(continuation);
  }
  flush();
  return items;
}

function parseScannedProductLines(lines) {
  const cleaned = lines.map(line => String(line || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const starts = [];
  cleaned.forEach((line, index) => {
    if (/^(?:\d{1,2}[.)]?\s+)?\d{1,2}\s*[- ]?ply\b/i.test(line)) starts.push(index);
  });
  if (!starts.length) return [];

  const stopLine = /^(?:input\s+vat|vat\b|tax\b|total\b|net\s+total|amount\s+chargeable|uae\s+dirham|authori[sz]ed\s+signatory|this\s+is\s+a\s+computer)/i;
  const moneyText = cleaned.join(' ');
  const rateAndAmount = starts.length === 1 ? moneyText.match(/\b([\d,]+\.\d{2})\s*\(?\s*(?:nos|pcs?|units?)\s+([\d,]+\.\d{2})\b/i) : null;
  const explicitQuantity = starts.length === 1 ? moneyText.match(/\b(?:qty|quantity)\s*[:#=-]?\s*([\d,]+)\s*(nos|pcs?|units?)\b/i)
    || moneyText.match(/\b([\d,]+)\s*(nos|pcs?|units?)\s+[\d,]+\.\d{2}\b/i) : null;
  const rate = rateAndAmount?.[1] || '';
  const amount = rateAndAmount?.[2] || '';
  let quantity = explicitQuantity ? `${explicitQuantity[1]} ${explicitQuantity[2]}` : '';

  return starts.map((start, itemIndex) => {
    const nextStart = starts[itemIndex + 1] ?? cleaned.length;
    const block = [];
    for (let index = start; index < nextStart && block.length < 12; index++) {
      if (index > start && stopLine.test(cleaned[index])) break;
      const line = cleaned[index];
      if (!/^(?:\||[|_\- ]{3,}|Flee\b|Amount\s+Chargeable|UAE\s+Dirham|authori[sz]ed|this\s+is\s+a\s+computer)/i.test(line)) block.push(line);
    }
    const description = block.join(' · ');
    const sheetSize = description.match(/\b(?:sheet\s+size\s+(?:FD\s*)?)?(\d{3,5})\s*[x×*]\s*(\d{3,5})\s*mm\b/i);
    const ply = description.match(/\b\d{1,2}\s*[- ]?ply\b/i)?.[0] || '';
    const flute = description.match(/\b[A-Z]{1,2}\s*[- ]?flute\b/i)?.[0] || '';
    const gsm = description.match(/\bGSM\s*\d{2,4}\b/i)?.[0] || '';
    const board = [ply, flute, gsm].filter(Boolean).join(', ');
    return {
      itemCode: '', description,
      size: sheetSize ? `${sheetSize[1]} × ${sheetSize[2]} mm` : '',
      board, quantity, rate, amount
    };
  }).filter(item => item.description);
}

function openDocumentStore() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('boxline-document-store', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('documents', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveDocument(id, file) {
  const reader = new FileReader();
  const dataUrl = await new Promise((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
  const dataBase64 = dataUrl.split(',')[1] || '';
  await teamApi.uploadFile({
    id,
    name: file.name,
    type: file.type || 'application/octet-stream',
    dataBase64
  });
}

async function loadDocument(id) {
  const blob = await teamApi.loadFile(id);
  return { id, name: '', type: blob.type, blob };
}

function suggestFieldsFromText(text) {
  const flat = text.replace(/\s+/g, ' ').trim();
  const dimensions = flat.match(/\b\d+(?:[.,]\d+)?\s*(?:mm|cm)?\s*[x×*]\s*\d+(?:[.,]\d+)?\s*(?:mm|cm)?\s*[x×*]\s*\d+(?:[.,]\d+)?\s*(?:mm|cm)?\b/i)?.[0] || '';
  const board = flat.match(/\b(?:[A-Z]{1,3}[- ]?flute(?:\s*[,;/]?\s*\d+\s*[- ]?ply)?|\d+\s*[- ]?ply)\b/i)?.[0]?.trim() || flat.match(/\b(?:board|material|paper)\s*[:=-]\s*([^.;]{3,40})/i)?.[1]?.trim() || '';
  const quantity = flat.match(/\b(?:qty|quantity|order quantity)\s*[:#=-]?\s*([\d,]+(?:\.\d+)?)\s*(?:pcs?|pieces|units|cartons|boxes)?/i)?.[1] || flat.match(/\b([\d,]+(?:\.\d+)?)\s*(pcs?|pieces|units|cartons|boxes)\b/i)?.[0] || '';
  const datePattern = '(?:\\b(?:0?[1-9]|[12]\\d|3[01])[-/.](?:0?[1-9]|1[0-2])[-/.](?:\\d{2}|\\d{4})\\b|\\b\\d{4}[-/.](?:0?[1-9]|1[0-2])[-/.](?:0?[1-9]|[12]\\d|3[01])\\b|\\b(?:0?[1-9]|[12]\\d|3[01])\\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\s+\\d{2,4}\\b)';
  const delivery = flat.match(new RegExp(`(?:delivery\\s+date|due\\s+date|due\\s+on|required\\s+by|dated|delivery|due|ship)[^\\d]{0,24}(${datePattern})`, 'i'))?.[1] || flat.match(new RegExp(datePattern, 'i'))?.[0] || '';
  const salesperson = flat.match(/\b(?:salesperson|sales person|sales rep|sales representative|account manager)\s*[:|=-]*\s*([A-Z][A-Z .'-]{2,50})/i)?.[1]?.trim() || '';
  const headerLines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const deliveryAddress = parseColumnDeliveryAddress(headerLines) || flat.match(/\b(?:delivery\s+address|ship\s*to|deliver\s*to|destination)\s*[:|]*\s*([A-Z0-9][A-Z0-9 ,.\-/#]{1,80}?)(?=\s+(?:terms?\s+of\s+delivery|delivery\s+terms?|mode\s*\/\s*terms?|payment|dated|due\s+on|supplier|country|TRN|contact|$)|$)/i)?.[1]?.replace(/[|:]/g, '').trim() || '';
  const companyLinePattern = /\b(?:L\.?L\.?C\.?|LLC|Limited|Ltd\.?|Inc\.?|Industr(?:y|ies))\b/i;
  const buyerCompanyIndex = headerLines.findIndex(line => companyLinePattern.test(line) && !/supplier/i.test(line));
  const supplierLabelIndex = headerLines.findIndex(line => /^supplier\s*$/i.test(line));
  const supplierCompanyIndex = supplierLabelIndex > -1
    ? headerLines.findIndex((line, index) => index > supplierLabelIndex && companyLinePattern.test(line))
    : headerLines.findIndex((line, index) => index > buyerCompanyIndex && companyLinePattern.test(line));
  const supplierIndex = supplierLabelIndex > -1 ? supplierLabelIndex : supplierCompanyIndex;
  const buyerText = supplierCompanyIndex > -1 ? headerLines.slice(0, supplierCompanyIndex).join(' ') : flat;
  const supplierText = supplierCompanyIndex > -1 ? headerLines.slice(supplierCompanyIndex).join(' ') : flat;
  const cleanCompanyCell = value => {
    const cell = String(value || '').split('|')[0].replace(/[|:]/g, '').replace(/\s+P\s+U\s+R\s+C\s+H\s+A\s+S\s+E\s+O\s+R\s+D\s+E\s+R\b.*$/i, '').trim();
    return cell.match(/^(.+?\b(?:L\.?L\.?C\.?|LLC|Limited|Ltd\.?|Inc\.?)\b)/i)?.[1]?.trim() || cell;
  };
  const buyerCompany = cleanCompanyCell(buyerCompanyIndex > -1 ? headerLines[buyerCompanyIndex] : headerLines.slice(0, 8).find(line => /\b(?:L\.?L\.?C\.?|LLC|Limited|Ltd\.?|Inc\.?|Industr(?:y|ies))\b/i.test(line) && !/supplier/i.test(line)) || '');
  const supplierLine = headerLines.find(line => /supplier\s*name/i.test(line)) || '';
  const supplier = cleanCompanyCell(supplierLine.match(/supplier\s*name\s*[:|]*\s*(.+?)(?:\s+PO\s+Ord\.?\s+Date|$)/i)?.[1] || (supplierCompanyIndex > -1 ? headerLines[supplierCompanyIndex] : supplierIndex > -1 ? headerLines.slice(supplierIndex + 1).find(line => line && !/^(?:industrial area|emirate|country|trn|contact)\b/i.test(line)) : '') || '');
  const companyContact = buyerText.match(/\b(?:Tel|telephone|company phone|contact)\s*[:;=]?\s*([+\d][\d ()-]{5,}\d)/i)?.[1]?.trim() || '';
  const companyTrn = buyerText.match(/\bTRN\s*#?\s*[:=]?\s*(\d{10,15})/i)?.[1] || '';
  const supplierTrn = supplierText.match(/\bTRN\s*#?\s*[:|=]?\s*(\d{10,15})/i)?.[1] || '';
  const paymentDays = flat.match(/\b(?:Payment\s+Terms?\s*[:|=\s]*)?(\d{1,3})\s*days?\b/i)?.[1] || '';
  const explicitTotal = flat.match(/\bTotal\s+Value(?:\s+In\s+[A-Z]{3})?[^\d]{0,20}([\d,]+\.\d{2})/i)?.[1] || '';
  const subtotal = flat.match(/\bSub\s*total\b[^\d]{0,35}([\d,]+\.\d{2})/i)?.[1] || '';
  const explicitTax = flat.match(/\bTax(?:\s+In\s+[A-Z]{3})?[^\d]{0,20}([\d,]+\.\d{2})/i)?.[1] || '';
  const vatLine = flat.match(/\bVAT\s*[|: ]*(?:AED\s*)?([\d,]+\.\d{2})/i)?.[1] || '';
  const chargeable = flat.match(/\bAmount\s+Chargeable(?:\s+\(in\s+words\))?.{0,250}?\bAED\s*([\d,]+\.\d{2})/i)?.[1] || '';
  const vatRate = flat.match(/\b(?:Input\s+)?VAT\s*(\d+(?:\.\d+)?)\s*%/i)?.[1] || '';
  const labeledNetTotal = flat.match(/\bNet\s+Total\s+Value(?:\s+In\s+[A-Z]{3})?[^\d]{0,20}([\d,]+\.\d{2})/i)?.[1] || '';
  const labeledOrderTotal = flat.match(/\bTotal\s*[|: ]*(?:AED\s*)?([\d,]+\.\d{2})/i)?.[1] || '';
  const netTotal = labeledNetTotal || chargeable || labeledOrderTotal;
  const tax = explicitTax || vatLine || (netTotal && vatRate ? (numericValue(netTotal) * Number(vatRate) / (100 + Number(vatRate))).toFixed(2) : '');
  const totalValue = explicitTotal || subtotal || (netTotal && tax ? (numericValue(netTotal) - numericValue(tax)).toFixed(2) : '');
  const customer = flat.match(/\b(?:customer|buyer)\s*[:=-]\s*([A-Z][A-Z0-9 &.,'-]{2,60})/i)?.[1]?.trim() || buyerCompany;
  const product = flat.match(/\b(?:product|description|item)\s*[:=-]\s*([A-Z0-9][A-Z0-9 &.,'/-]{2,48})/i)?.[1]?.trim() || '';
  const lineItems = parsePurchaseOrderItems(headerLines);
  return { fields: { size: dimensions, board, quantity, delivery }, customer, buyerCompany, supplier, companyContact, companyTrn, supplierTrn, paymentDays, deliveryAddress, salesperson, totalValue, tax, netTotal, product, lineItems };
}

async function readSpreadsheet(file) {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (extension === 'csv') {
    const text = await file.text();
    const rows = text.split(/\r?\n/).map(line => line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(cell => cell.replace(/^"|"$/g, '').replace(/""/g, '"')));
    return rows.map(row => row.join(' | ')).join('\n');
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
  const sheetName = [...entries.keys()].find(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name));
  if (!sheetName) throw new Error('No worksheet was found in this workbook.');
  const sheet = new DOMParser().parseFromString(await readEntry(sheetName), 'application/xml');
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
    const value = type === 's' ? shared[Number(raw)] || '' : type === 'inlineStr' ? Array.from(cell.getElementsByTagName('t'), node => node.textContent || '').join('') : raw;
    if (!rows.has(rowNumber)) rows.set(rowNumber, []);
    rows.get(rowNumber)[column] = value;
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row.map(value => String(value ?? '').trim()).join(' | ')).join('\n');
}

function parseJobOrderText(text) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const isLabel = value => /^(?:customer(?:\s+name)?|job\s*(?:no|number)|lpo\s*(?:no|number|date)|purchase\s+order\s*(?:no|number)|job\s+date|date|location|delivery\s+date|description|quantity|qty|length|width|height|od\s*size|box\s*size|sheet\s*size|scoring\s*size|brown|white|flute|ply|paper\s*comb(?:ination)?|join|joint|printing|no\.?\s*of\s*colours?|number\s+of\s+colours?|delivery\s+mode|finished\s+qty|starting\s+time|ending\s+time|current\s+price)\s*:?[\s]*$/i.test(value.trim());
  const findValue = labels => {
    const labelPattern = new RegExp(`^(?:${labels.join('|')})$`, 'i');
    const inlinePattern = new RegExp(`^((?:${labels.join('|')}))\\s*[:=-]\\s*(.+)$`, 'i');
    for (let index = 0; index < lines.length; index++) {
      const cells = lines[index].split('|').map(part => part.trim());
      for (let cellIndex = 0; cellIndex < cells.length; cellIndex++) {
        const cell = cells[cellIndex];
        const inline = cell.match(inlinePattern)?.[2]?.trim();
        if (inline && !isLabel(inline)) return inline;
        if (!labelPattern.test(cell.replace(/\s*[:=-]\s*$/, '').trim())) continue;
        const nextCell = cells.slice(cellIndex + 1).find(value => value && !isLabel(value));
        if (nextCell) return nextCell;
        const nextRow = lines[index + 1]?.split('|').map(part => part.trim()) || [];
        const nextRowValue = nextRow[cellIndex];
        if (nextRowValue && !isLabel(nextRowValue)) return nextRowValue;
      }
    }
    return '';
  };
  const header = {
    customerName: findValue(['customer\\s+name', 'customer']),
    jobNo: findValue(['job\\s*(?:no|number)']),
    lpoNumber: findValue(['lpo\\s*(?:no|number)', 'purchase\\s+order\\s*(?:no|number)']),
    lpoDate: findValue(['lpo\\s+date']),
    jobDate: findValue(['job\\s+date', '(?<!lpo\\s)date']),
    location: findValue(['location']),
    deliveryDate: findValue(['delivery\\s+date'])
  };
  const line = {
    description: findValue(['description']),
    quantity: findValue(['quantity', 'qty']),
    boxLength: findValue(['length']), boxWidth: findValue(['width']), boxHeight: findValue(['height']),
    sheetWidth: '', sheetLength: '', score1: '', score2: '', score3: '',
    paperColor: findValue(['paper\\s+color', 'brown\\s*\\/\\s*white']),
    flute: findValue(['flute']), ply: findValue(['ply']), paperCombination: findValue(['paper\\s+comb(?:ination)?']),
    joint: findValue(['join', 'joint']), printing: findValue(['printing']), colorCount: findValue(['no\\.?\\s+of\\s+colours?', 'number\\s+of\\s+colours?']),
    deliveryMode: findValue(['delivery\\s+mode']), finishedQuantity: findValue(['finished\\s+qty']),
    startingTime: findValue(['starting\\s+time']), endingTime: findValue(['ending\\s+time']), currentPrice: findValue(['current\\s+price'])
  };
  const od = findValue(['od\\s+size', 'box\\s+size']);
  if (od) {
    line.size = od;
    const numbers = od.match(/\d+(?:\.\d+)?/g) || [];
    [line.boxLength, line.boxWidth, line.boxHeight] = numbers;
  }
  const scoring = lines.find(lineText => /scoring\s+size/i.test(lineText));
  const scoringIndex = scoring ? lines.indexOf(scoring) : -1;
  if (scoringIndex >= 0 && lines[scoringIndex + 1]) {
    const numbers = lines[scoringIndex + 1].match(/\d+(?:\.\d+)?/g) || [];
    [line.score1, line.score2, line.score3] = numbers;
  }
  const colorHeaderIndex = lines.findIndex(lineText => /\bbrown\b/i.test(lineText) && /\bwhite\b/i.test(lineText));
  if (colorHeaderIndex >= 0 && lines[colorHeaderIndex + 1]) {
    const headers = lines[colorHeaderIndex].split('|').map(value => value.trim().toLowerCase());
    const values = lines[colorHeaderIndex + 1].split('|').map(value => value.trim());
    const brownIndex = headers.findIndex(value => value === 'brown');
    const whiteIndex = headers.findIndex(value => value === 'white');
    const brownSelected = brownIndex >= 0 && /(?:✓|✔|☑|\byes\b|\btrue\b|^x$)/i.test(values[brownIndex] || '');
    const whiteSelected = whiteIndex >= 0 && /(?:✓|✔|☑|\byes\b|\btrue\b|^x$)/i.test(values[whiteIndex] || '');
    if (brownSelected && whiteSelected) line.paperColor = 'Brown / White';
    else if (brownSelected) line.paperColor = 'Brown';
    else if (whiteSelected) line.paperColor = 'White';
  }
  const pinLine = lines.findIndex(lineText => /\bpin\b/i.test(lineText));
  if (pinLine >= 0) {
    const pinCells = lines[pinLine].split('|').map(value => value.trim());
    const pinIndex = pinCells.findIndex(value => /^pin$/i.test(value));
    const pinMarked = pinIndex >= 0 && /(?:✓|✔|☑|\byes\b|\btrue\b|^x$)/i.test(pinCells[pinIndex + 1] || '');
    if (pinMarked) line.joint = 'Pin';
  }
  const sheet = findValue(['sheet\\s+size']);
  if (sheet) {
    const numbers = sheet.match(/\d+(?:\.\d+)?/g) || [];
    [line.sheetWidth, line.sheetLength] = numbers;
  }
  const boardParts = [line.paperCombination, line.flute && `${line.flute} flute`, line.ply && `${line.ply} ply`].filter(Boolean);
  if (boardParts.length) line.board = boardParts.join(', ');
  const dimensions = [line.boxLength, line.boxWidth, line.boxHeight].filter(Boolean);
  if (!line.size && dimensions.length === 3) line.size = dimensions.join(' × ') + ' mm';
  return { header, line };
}

async function readDocument(file, onProgress) {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (['xlsx', 'xlsm', 'csv'].includes(extension)) {
    const text = await readSpreadsheet(file);
    return { text, method: 'Spreadsheet', confidence: null, lineItems: parsePurchaseOrderItems(text.split(/\r?\n/)) };
  }
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!isPdf && !file.type.startsWith('image/')) throw new Error('Choose a PDF or image file.');
  let pages = [];
  let pdf;
  if (isPdf) {
    pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const lines = pdfLayoutLines(page, content.items);
      pages.push({ page, items: content.items, lines, text: lines.join('\n') });
    }
    const searchableText = pages.map(item => item.text).join('\n').trim();
    if (searchableText.length >= 40) {
      const extractedPo = extractPoFromPdfPages(pages.map(p => p.items));
      return { text: searchableText, method: 'PDF text', confidence: null, extractedPo,
        lineItems: extractedPo?.lineItems?.length ? extractedPo.lineItems : parsePurchaseOrderItems(pages.flatMap(item => item.lines)) };
    }
  }
  const worker = await createWorker('eng', 1, {
    langPath: OCR_LANGUAGE_PATH,
    logger: message => onProgress?.(message.status, message.progress)
  });
  try {
    const results = [];
    if (isPdf) {
      for (const { page } of pages) {
        const viewport = page.getViewport({ scale: 1.45 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
        const recognition = await worker.recognize(canvas);
        results.push({ text: recognition.data.text, confidence: recognition.data.confidence });
      }
    } else {
      const recognition = await worker.recognize(file);
      results.push({ text: recognition.data.text, confidence: recognition.data.confidence });
    }
    const text = results.map(result => result.text).join('\n');
    return {
      text,
      method: isPdf ? 'Scanned PDF (OCR)' : 'Image scan (OCR)',
      confidence: results.length ? Math.round(results.reduce((sum, result) => sum + result.confidence, 0) / results.length) : 0,
      lineItems: parsePurchaseOrderItems(text.split(/\r?\n/))
    };
  } finally {
    await worker.terminate();
  }
}

function Icon({ children }) { return <span className="icon" aria-hidden="true">{children}</span>; }

export default function App() {
  const [orders, setOrders] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [teamUser, setTeamUser] = useState(null);
  const [authStatus, setAuthStatus] = useState('checking');
  const [authError, setAuthError] = useState('');
  const [serverInitialized, setServerInitialized] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [teamMembers, setTeamMembers] = useState([]);
  const [isTeamAdminOpen, setIsTeamAdminOpen] = useState(false);
  const [teamAdminError, setTeamAdminError] = useState('');
  const [teamAdminBusy, setTeamAdminBusy] = useState(false);
  const orderSnapshotRef = useRef(null);
  const syncQueueRef = useRef(Promise.resolve());
  const syncInProgressRef = useRef(false);
  const ordersRef = useRef(orders);
  ordersRef.current = orders;
  const [filter, setFilter] = useState('All orders');
  const [query, setQuery] = useState('');
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [useAi, setUseAi] = useState(false);
  const [intakeError, setIntakeError] = useState('');
  const [reviewGenerated, setReviewGenerated] = useState(false);
  const [sourceFiles, setSourceFiles] = useState({ po: null, job: null });
  const [lineArtworkFiles, setLineArtworkFiles] = useState({});
  const [readStatus, setReadStatus] = useState({});
  const [recognizedText, setRecognizedText] = useState({});
  const [documentQuality, setDocumentQuality] = useState({});
  const [lineItems, setLineItems] = useState(() => [emptyLineItem()]);
  const [jobOrderDetails, setJobOrderDetails] = useState(blankJobDetails);
  const [orderTotals, setOrderTotals] = useState({ totalValue: '', tax: '', netTotal: '' });
  const [storedDocumentUrls, setStoredDocumentUrls] = useState({});
  async function openTeamWorkspace(user) {
    const result = await teamApi.orders();
    const loaded = (result.orders || []).map(rebuildImportedCard).map(enforceDimensionRule);
    orderSnapshotRef.current = JSON.parse(JSON.stringify(loaded));
    setOrders(loaded);
    setSelectedId(loaded[0]?.id || '');
    setTeamUser(user);
    setWorkspaceReady(true);
    setAuthStatus('ready');
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const health = await teamApi.health();
        if (!active) return;
        setServerInitialized(Boolean(health.initialized));
        try {
          const session = await teamApi.me();
          if (active) await openTeamWorkspace(session.user);
        } catch (error) {
          if (error.status !== 401) throw error;
          if (active) setAuthStatus('signedOut');
        }
      } catch (error) {
        if (active) {
          setAuthError(error.message || 'Cannot connect to the Boxline server.');
          setAuthStatus('unavailable');
        }
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!workspaceReady || !teamUser) return;
    const next = JSON.parse(JSON.stringify(orders));
    syncQueueRef.current = syncQueueRef.current.then(async () => {
      syncInProgressRef.current = true;
      try {
        const previous = orderSnapshotRef.current || [];
        const previousById = new Map(previous.map(order => [order.id, order]));
        const nextById = new Map(next.map(order => [order.id, order]));
        for (const order of next) {
          const old = previousById.get(order.id);
          if (!old) await teamApi.createOrder(order);
          else if (JSON.stringify(old) !== JSON.stringify(order)) await teamApi.updateOrder(order);
        }
        for (const old of previous) {
          if (!nextById.has(old.id)) await teamApi.deleteOrder(old.id);
        }
        orderSnapshotRef.current = next;
        setSyncError('');
      } finally {
        syncInProgressRef.current = false;
      }
    }).catch(error => {
      syncInProgressRef.current = false;
      setSyncError(error.message || 'Could not sync changes to the office server.');
    });
  }, [orders, workspaceReady, teamUser]);

  useEffect(() => {
    if (!workspaceReady || !teamUser) return;
    let active = true;
    const refreshOrders = async () => {
      if (syncInProgressRef.current) return;
      try {
        const result = await teamApi.orders();
        if (!active || syncInProgressRef.current) return;
        const remote = (result.orders || []).map(rebuildImportedCard).map(enforceDimensionRule);
        const baseline = orderSnapshotRef.current || [];
        const local = ordersRef.current;
        const localUnchanged = JSON.stringify(local) === JSON.stringify(baseline);
        const remoteChanged = JSON.stringify(remote) !== JSON.stringify(baseline);
        if (remoteChanged && localUnchanged) {
          orderSnapshotRef.current = JSON.parse(JSON.stringify(remote));
          setOrders(remote);
          setSelectedId(current => remote.some(order => order.id === current) ? current : (remote[0]?.id || ''));
          setSyncError('');
        } else if (remoteChanged && !localUnchanged) {
          setSyncError('Another employee has updated orders. Your unsaved changes were kept; refresh after saving your work.');
        }
      } catch (error) {
        if (active) setSyncError(error.message || 'Could not refresh orders from the office server.');
      }
    };
    const timer = window.setInterval(refreshOrders, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [workspaceReady, teamUser]);
  const selected = orders.find(order => order.id === selectedId) || orders[0];
  const visibleOrders = useMemo(() => orders.filter(order => {
    const matchesFilter = filter === 'All orders' || (filter === 'Needs review' ? order.status === 'Needs review' : order.status === filter);
    const text = (order.id + order.customer + order.supplier + order.product + order.companyContact + order.deliveryAddress + order.salesperson).toLowerCase();
    return matchesFilter && text.includes(query.toLowerCase());
  }), [orders, filter, query]);

  useEffect(() => {
    if (!selected) return;
    let active = true;
    const urls = {};
    setStoredDocumentUrls({});
    async function loadUrls() {
      for (const prefix of ['po', 'job', 'artwork']) {
        const attachment = selected.attachments?.[prefix];
        if (!attachment) continue;
        const stored = await loadDocument(attachment.id);
        if (stored) urls[prefix] = URL.createObjectURL(stored.blob);
      }
      for (const [index, line] of (selected.lineItems || []).entries()) {
        if (!line.artwork) continue;
        const stored = await loadDocument(line.artwork.id);
        const lineId = line.lineId || `${selected.id}-line-${index + 1}`;
        if (stored) urls[`artwork-${lineId}`] = URL.createObjectURL(stored.blob);
      }
      if (active) setStoredDocumentUrls({ ...urls });
      else Object.values(urls).forEach(URL.revokeObjectURL);
    }
    loadUrls().catch(() => {});
    return () => { active = false; Object.values(urls).forEach(URL.revokeObjectURL); };
  }, [selected?.id, selected?.attachments, selected?.lineItems]);

  async function handleDocumentUpload(prefix, event) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    if (prefix.startsWith('artwork:')) {
      const lineId = prefix.slice('artwork:'.length);
      setLineArtworkFiles(current => ({ ...current, [lineId]: file }));
      setReadStatus(current => ({ ...current, [prefix]: `${file.name} · attached to this product line` }));
      return;
    }
    setSourceFiles(current => ({ ...current, [prefix]: file }));
    setReadStatus(current => ({ ...current, [prefix]: `${file.name} · reading document…` }));
    try {
      const result = await readDocument(file, (status, progress) => {
        if (status === 'recognizing text') {
          setReadStatus(current => ({ ...current, [prefix]: `${file.name} · reading text ${Math.round(progress * 100)}%` }));
        }
      });
      const suggestions = { ...suggestFieldsFromText(result.text),
        ...Object.fromEntries(Object.entries(result.extractedPo || {}).filter(([key, value]) => key !== 'lineItems' && value)) };
      const extractedJob = prefix === 'job' ? result.jobOrderDetails ? { header: result.jobOrderDetails, line: {} } : parseJobOrderText(result.text) : null;
      if (extractedJob) {
        setJobOrderDetails(current => Object.fromEntries(jobHeaderFields.map(([key]) => [key, current[key] || extractedJob.header[key] || ''])));
      }
      if (result.lineItems?.length) suggestions.lineItems = result.lineItems;
      if (prefix === 'job' && extractedJob && Object.values(extractedJob.line).some(Boolean)) {
        suggestions.lineItems = suggestions.lineItems.length ? suggestions.lineItems.map(item => ({ ...extractedJob.line, ...item })) : [{ ...extractedJob.line }];
      }
      setDocumentQuality(current => ({ ...current, [prefix]: { method: result.method, confidence: result.confidence } }));
      let count = 0;
      if (suggestions.lineItems.length) {
        setLineItems(current => {
          const size = Math.max(current.length, suggestions.lineItems.length);
          return Array.from({ length: size }, (_, index) => {
            const existing = current[index] || emptyLineItem();
            const suggested = suggestions.lineItems[index];
            return suggested ? { ...existing, [prefix]: { ...existing[prefix], ...suggested } } : existing;
          });
        });
        count = suggestions.lineItems.length;
      } else {
        const inputMappings = [['size', suggestions.fields.size], ['board', suggestions.fields.board], ['quantity', suggestions.fields.quantity]];
        for (const [key, value] of inputMappings) {
          if (!value) continue;
          setLineItems(current => current.map((line, index) => index === 0 ? { ...line, [prefix]: { ...line[prefix], [key]: value } } : line));
        }
      }
      if (prefix === 'po') {
        for (const [name, value] of [['customer', suggestions.customer], ['supplier', suggestions.supplier], ['companyContact', suggestions.companyContact], ['companyTrn', suggestions.companyTrn], ['supplierTrn', suggestions.supplierTrn], ['paymentDays', suggestions.paymentDays], ['deliveryAddress', suggestions.deliveryAddress], ['salesperson', suggestions.salesperson], ['due', suggestions.fields.delivery]]) {
          const input = document.querySelector(`[name="${name}"]`);
          if (input && value && !input.value) input.value = value;
        }
        setOrderTotals(current => ({
          totalValue: current.totalValue || suggestions.totalValue,
          tax: current.tax || suggestions.tax,
          netTotal: current.netTotal || suggestions.netTotal
        }));
      }
      setRecognizedText(current => ({ ...current, [prefix]: result.text }));
      const confidenceText = result.confidence == null ? '' : ` · OCR confidence ${result.confidence}%`;
      const suggestionText = suggestions.lineItems.length ? `${count} product lines suggested` : result.method.includes('OCR') ? 'no reliable product lines detected; enter and review them manually' : `${count} fields suggested`;
      setReadStatus(current => ({ ...current, [prefix]: `${file.name} · ${result.method}${confidenceText} · ${suggestionText}. Review before saving.` }));
    } catch (error) {
      setReadStatus(current => ({ ...current, [prefix]: `${file.name} · ${error.message || 'Could not read this file. Enter its details manually.'}` }));
    }
  }

  async function generateFromPurchaseOrder(event) {
    const file = event.currentTarget.files?.[0];
    if (!file || intakeBusy) return;
    setIntakeBusy(true);
    setIntakeError('');
    setReadStatus({});
    try {
      const result = useAi ? await readDocumentWithAi(file) : await readDocument(file, (status, progress) => {
        if (status === 'recognizing text') {
          setReadStatus({ po: `Reading scanned text ${Math.round(progress * 100)}%` });
        }
      });
      const suggestions = { ...suggestFieldsFromText(result.text),
        ...Object.fromEntries(Object.entries(result.extractedPo || {}).filter(([key, value]) => key !== 'lineItems' && value)) };
      const id = `JOB-${Date.now().toString(36).toUpperCase()}-${newLineId().slice(-6).toUpperCase()}`;
      const job = generateJob({ result, suggestions, id });
      const duplicate = job.jobOrderDetails.lpoNumber && orders.some(order =>
        normalizeValue(order.jobOrderDetails?.lpoNumber || '') === normalizeValue(job.jobOrderDetails.lpoNumber) &&
        normalizeValue(order.customer || '') === normalizeValue(job.customer));
      if (duplicate) {
        setIntakeError('This customer and PO number already exist. Open the existing order to avoid a duplicate job.');
        return;
      }
      const attachment = { id: `${id}::po`, name: file.name, type: file.type };
      await saveDocument(attachment.id, file);
      const newOrders = splitJobCards(job).map(card => ({ ...card, attachments: { po: attachment }, sourceMethod: result.method }));
      setOrders(current => [...newOrders, ...current]);
      setSelectedId(newOrders[0].id);
      setFilter('All orders');
      setQuery('');
      setIsAddOpen(false);
    } catch (error) {
      setIntakeError(error.message || 'The PO could not be read or saved. Please try again.');
    } finally {
      setIntakeBusy(false);
      setReadStatus({});
      event.target.value = '';
    }
  }

  function updateStatus(status) {
    if (teamUser?.role === 'operator') return;
    if (status === 'Approved' && hasOrderDimensionConflict({ lineItems: orderLineItems(selected) })) return;
    setOrders(current => current.map(order => order.id === selected.id ? enforceDimensionRule({ ...order, status, ...(status === 'Approved' ? { risk: 'low', issues: [] } : {}) }) : order));
  }


  async function createOrder(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    const itemDifferences = [];
    const completenessWarnings = [];
    let calculatedSubtotal = 0;
    lineItems.forEach((line, index) => {
      for (const [key, label] of comparedFields) {
        const poValue = (line.po[key] || '').trim();
        const jobValue = (line.job[key] || '').trim();
        if (key === 'itemCode' || key === 'description') {
          if (poValue && jobValue && normalizeValue(poValue) !== normalizeValue(jobValue)) itemDifferences.push(`Line ${index + 1}: ${label} differs (PO: ${poValue}; job card: ${jobValue}).`);
          continue;
        }
        if (!poValue || !jobValue) {
          completenessWarnings.push(`Line ${index + 1}: ${label} is missing from the ${!poValue && !jobValue ? 'purchase order and job card' : !poValue ? 'purchase order' : 'job card'}. Confirm before production.`);
        } else if (normalizeValue(poValue) !== normalizeValue(jobValue)) {
          itemDifferences.push(`Line ${index + 1}: ${label} differs (PO: ${poValue}; job card: ${jobValue}).`);
        }
      }
      const quantity = numericValue(line.po.quantity);
      const rate = numericValue(line.po.rate);
      const amount = numericValue(line.po.amount);
      if (!line.po.rate.trim()) completenessWarnings.push(`Line ${index + 1}: rate is missing from the purchase order.`);
      if (!line.po.amount.trim()) completenessWarnings.push(`Line ${index + 1}: line amount is missing from the purchase order.`);
      if (line.po.amount.trim()) calculatedSubtotal += amount;
      if (quantity && rate && amount && Math.abs(quantity * rate - amount) > 0.01) {
        itemDifferences.push(`Line ${index + 1}: quantity × rate does not match the entered line amount.`);
      }
      if (line.additionalDescriptionEnabled && line.additionalDescription?.trim()) {
        const source = line.additionalDescriptionBy === 'supplier' ? 'supplier' : 'customer';
        completenessWarnings.push(`Line ${index + 1}: last-minute description from the ${source} needs review before production.`);
      }
    });
    if (jobOrderDetails.customerName && values.customer && normalizeValue(jobOrderDetails.customerName) !== normalizeValue(values.customer)) {
      itemDifferences.push(`Customer on the job card differs from the purchase order (${jobOrderDetails.customerName} vs ${values.customer}).`);
    }
    const totalValue = orderTotals.totalValue.trim() || (calculatedSubtotal ? calculatedSubtotal.toFixed(2) : '');
    const tax = orderTotals.tax.trim();
    const calculatedNetTotal = totalValue && tax ? (numericValue(totalValue) + numericValue(tax)).toFixed(2) : '';
    const expectedNetTotal = orderTotals.netTotal.trim();
    const netTotal = calculatedNetTotal || expectedNetTotal;
    if (!totalValue) completenessWarnings.push('Order total value is missing.');
    if (!tax) completenessWarnings.push('Tax amount is missing. Enter 0 if no tax applies.');
    if (!values.paymentDays.trim()) completenessWarnings.push('Payment term duration is missing.');
    if (!values.companyContact.trim()) completenessWarnings.push('Company contact number is missing.');
    if (!values.companyTrn.trim()) completenessWarnings.push('Company TRN is missing.');
    if (!values.deliveryAddress.trim()) completenessWarnings.push('Delivery address is missing. Confirm the destination on the purchase order.');
    if (!values.salesperson.trim()) completenessWarnings.push('Salesperson is missing. Enter the person who received this order.');
    if (totalValue && calculatedSubtotal && Math.abs(numericValue(totalValue) - calculatedSubtotal) > 0.01) {
      itemDifferences.push('Order total value does not match the sum of the product line amounts.');
    }
    if (calculatedNetTotal && expectedNetTotal && Math.abs(numericValue(expectedNetTotal) - numericValue(calculatedNetTotal)) > 0.01) {
      itemDifferences.push('Net total does not equal total value plus tax.');
    }
    const qualityWarnings = Object.entries(documentQuality)
      .filter(([,quality]) => quality?.confidence != null && quality.confidence < 80)
      .map(([prefix,quality]) => `${prefix === 'po' ? 'Purchase order' : 'Job order'} OCR confidence is low (${quality.confidence}%). Check the source file.`);
    const issues = [...itemDifferences, ...completenessWarnings, ...qualityWarnings];
    const id = `ORD-${Date.now().toString(36).toUpperCase()}`;
    const attachments = Object.fromEntries(['po','job'].map(prefix => [prefix, sourceFiles[prefix] ? { id: `${id}::${prefix}`, name: sourceFiles[prefix].name, type: sourceFiles[prefix].type } : null]));
    const savedLineItems = lineItems.map((line, index) => {
      const file = lineArtworkFiles[line.lineId];
      return {
        ...line,
        artwork: file ? { id: `${id}::line-${index + 1}::artwork`, name: file.name, type: file.type } : null
      };
    });
    try {
      for (const prefix of ['po','job']) if (sourceFiles[prefix]) await saveDocument(attachments[prefix].id, sourceFiles[prefix]);
      for (let index = 0; index < savedLineItems.length; index++) {
        const file = lineArtworkFiles[lineItems[index].lineId];
        if (file && savedLineItems[index].artwork) await saveDocument(savedLineItems[index].artwork.id, file);
      }
    } catch {
      window.alert('The files could not be saved in this browser. Please try again or continue with manual entry.');
      return;
    }
    const newOrder = {
      id, customer: values.customer.trim(), supplier: values.supplier.trim(), product: lineItems.length === 1 ? lineItems[0].po.description || lineItems[0].po.itemCode : `${lineItems.length} product lines`,
      jobOrderDetails: { ...jobOrderDetails },
      due: values.due.trim(), companyContact: values.companyContact.trim(), companyTrn: values.companyTrn.trim(), supplierTrn: values.supplierTrn.trim(), paymentDays: values.paymentDays.trim(), deliveryAddress: values.deliveryAddress.trim(), salesperson: values.salesperson.trim(),
      totalValue, tax, netTotal,
      status: issues.length ? 'Needs review' : 'Approved', risk: itemDifferences.length ? 'high' : issues.length ? 'medium' : 'low', attachments,
      lineItems: savedLineItems.map(line => ({ ...line, po: { ...line.po }, job: { ...line.job } })), issues
    };
    setOrders(current => [enforceDimensionRule(newOrder), ...current]);
    setSelectedId(newOrder.id);
    setFilter('All orders');
    setQuery('');
    setIsAddOpen(false);
    setSourceFiles({ po: null, job: null });
    setLineArtworkFiles({});
    setReadStatus({});
    setRecognizedText({});
    setDocumentQuality({});
    setLineItems([emptyLineItem()]);
    setJobOrderDetails(blankJobDetails());
    setOrderTotals({ totalValue: '', tax: '', netTotal: '' });
    form.reset();
  }

  function updateLineItem(index, side, key, value) {
    setLineItems(current => current.map((line, lineIndex) => {
      if (lineIndex !== index) return line;
      const updated = { ...line[side], [key]: value };
      if (side === 'job' && ['boxLength', 'boxWidth', 'boxHeight'].includes(key)) {
        const dimensions = [updated.boxLength, updated.boxWidth, updated.boxHeight];
        if (dimensions.every(Boolean)) updated.size = `${dimensions.join(' × ')} mm`;
      }
      return { ...line, [side]: updated };
    }));
  }

  function copyPurchaseOrderToJobCard(index) {
    setLineItems(current => current.map((line, lineIndex) => {
      if (lineIndex !== index) return line;
      const dimensions = String(line.po.size || '').match(/\d+(?:\.\d+)?/g) || [];
      return { ...line, job: {
        ...line.job,
        description: line.po.description || line.job.description,
        size: line.po.size || line.job.size,
        board: line.po.board || line.job.board,
        quantity: line.po.quantity || line.job.quantity,
        ...(dimensions.length >= 3 ? { boxLength: dimensions[0], boxWidth: dimensions[1], boxHeight: dimensions[2] } : {})
      } };
    }));
  }

  function printJobCard() {
    if (hasOrderDimensionConflict({ lineItems: orderLineItems(selected) })) return;
    if (selected.status === 'Needs review' && !window.confirm('This card is held for review. Print a draft?')) return;
    window.print();
  }

  function updateLineNote(index, key, value) {
    setLineItems(current => current.map((line, lineIndex) => lineIndex === index ? { ...line, [key]: value } : line));
  }

  function removeLineItem(index) {
    const lineId = lineItems[index]?.lineId;
    setLineItems(current => current.filter((_, row) => row !== index));
    setLineArtworkFiles(current => { const next = { ...current }; delete next[lineId]; return next; });
    setReadStatus(current => { const next = { ...current }; delete next[`artwork:${lineId}`]; return next; });
  }

  async function handleTeamSignIn(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    setAuthBusy(true);
    setAuthError('');
    try {
      if (!serverInitialized) {
        await teamApi.bootstrap({
          setupToken: values.setupToken,
          name: values.name,
          email: values.email,
          password: values.password
        });
        setServerInitialized(true);
      }
      const result = await teamApi.login(values.email, values.password);
      await openTeamWorkspace(result.user);
    } catch (error) {
      setAuthError(error.message || 'Could not sign in.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function openTeamAdmin() {
    setTeamAdminError('');
    try {
      const result = await teamApi.users();
      setTeamMembers(result.users || []);
      setIsTeamAdminOpen(true);
    } catch (error) {
      setTeamAdminError(error.message || 'Could not load employee accounts.');
    }
  }

  async function handleCreateEmployee(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    setTeamAdminBusy(true);
    setTeamAdminError('');
    try {
      await teamApi.createUser({ name: values.name, email: values.email, password: values.password, role: values.role });
      const result = await teamApi.users();
      setTeamMembers(result.users || []);
      form.reset();
    } catch (error) {
      setTeamAdminError(error.message || 'Could not create the employee account.');
    } finally {
      setTeamAdminBusy(false);
    }
  }

  async function handleSignOut() {
    try { await teamApi.logout(); } catch {}
    setTeamUser(null);
    setWorkspaceReady(false);
    setOrders([]);
    setSelectedId('');
    setAuthStatus('signedOut');
    orderSnapshotRef.current = null;
  }

  if (authStatus === 'checking') {
    return <div className="auth-screen"><div className="auth-card"><div className="brand-mark">B</div><h1>Opening Boxline</h1><p>Connecting to your office workspace…</p></div></div>;
  }

  if (authStatus !== 'ready') {
    return <div className="auth-screen"><form className="auth-card" onSubmit={handleTeamSignIn}>
      <div className="brand-mark">B</div><span className="eyebrow">BOXLINE · OFFICE WORKSPACE</span>
      <h1>{serverInitialized ? 'Welcome back' : 'Set up your workspace'}</h1>
      <p>{serverInitialized ? 'Sign in with your employee account.' : 'Create the first administrator account for this Boxline server.'}</p>
      {!serverInitialized && <><label>Your name<input name="name" autoComplete="name" required placeholder="Full name" /></label><label>One-time setup token<input name="setupToken" type="password" required autoComplete="off" placeholder="Server setup token" /></label></>}
      <label>Email address<input name="email" type="email" required autoComplete="username" placeholder="name@company.com" /></label>
      <label>Password<input name="password" type="password" required minLength={12} autoComplete={serverInitialized ? 'current-password' : 'new-password'} placeholder="At least 12 characters" /></label>
      {authError && <p className="auth-error" role="alert">{authError}</p>}
      <button className="primary-button auth-submit" type="submit" disabled={authBusy}>{authBusy ? 'Please wait…' : serverInitialized ? 'Sign in' : 'Create administrator'}</button>
      {authStatus === 'unavailable' && <p className="auth-help">The Boxline server could not be reached. Check that the office server is running.</p>}
    </form></div>;
  }

  if (!selected) {
    return <div className="app-shell"><aside className="sidebar"><div className="brand"><div className="brand-mark">B</div><div><strong>boxline</strong><small>ORDER CONTROL</small></div></div><div className="sidebar-bottom"><div className="user-card"><div className="avatar">{(teamUser?.name || 'U').slice(0,2).toUpperCase()}</div><div><b>{teamUser?.name}</b><small>{teamUser?.role}</small></div></div><button className="nav-item" onClick={handleSignOut}>Sign out</button></div></aside><main className="main"><header className="topbar"><div className="breadcrumbs">Workspace <span>›</span><b>Order desk</b></div><div className="top-actions"><span className="sync"><i /> Connected to office server</span></div></header><section className="empty-workspace"><span className="eyebrow">ORDER CONTROL</span><h1>No orders yet</h1><p>Your shared workspace is ready. Upload the first customer purchase order to generate a job card.</p><label className="upload-button empty-upload" htmlFor="first-po">Choose purchase order</label><input id="first-po" type="file" accept="application/pdf,image/*,.xlsx,.xlsm,.csv" onChange={generateFromPurchaseOrder} />{intakeBusy && <p>Reading purchase order…</p>}{intakeError && <p className="auth-error">{intakeError}</p>}</section></main></div>;
  }

  return (
    <>
    <div className="mobile-monitor">
      <header className="mobile-monitor-header">
        <div><div className="mobile-brand"><span className="brand-mark">B</span><b>boxline</b></div><small>OWNER MONITORING · {teamUser?.name}</small></div>
        <button onClick={handleSignOut}>Sign out</button>
      </header>
      {syncError && <div className="mobile-sync-error">{syncError}</div>}
      <div className="mobile-monitor-stats">
        <div><b>{orders.length}</b><small>Total orders</small></div>
        <div><b>{orders.filter(order => order.status === 'Needs review').length}</b><small>Needs review</small></div>
        <div><b>{orders.filter(order => order.status === 'In production').length}</b><small>In production</small></div>
      </div>
      <section className="mobile-order-section">
        <div className="mobile-section-title"><h2>Orders</h2><span>{visibleOrders.length} shown</span></div>
        <input className="mobile-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search customer or order…" />
        <div className="mobile-order-list">
          {visibleOrders.map(order => <button key={order.id} className={order.id === selected.id ? 'mobile-order-card selected' : 'mobile-order-card'} onClick={() => setSelectedId(order.id)}>
            <div><b>{order.customer || 'Unnamed customer'}</b><span>{order.id}</span></div>
            <div className="mobile-order-meta"><span className={'mobile-status status-' + String(order.status || '').toLowerCase().replace(/\s+/g, '-')}>{order.status}</span><small>Due {order.due || '—'}</small></div>
          </button>)}
          {!visibleOrders.length && <p className="mobile-empty">No matching orders.</p>}
        </div>
      </section>
      <section className="mobile-order-detail">
        <div className="mobile-section-title"><h2>Order details</h2><span>{selected.id}</span></div>
        <div className="mobile-detail-grid">
          <div><small>Customer</small><b>{selected.customer || '—'}</b></div>
          <div><small>Supplier</small><b>{selected.supplier || '—'}</b></div>
          <div><small>Status</small><b>{selected.status || '—'}</b></div>
          <div><small>Delivery date</small><b>{selected.jobOrderDetails?.deliveryDate || selected.due || '—'}</b></div>
          <div><small>Contact</small><b>{selected.companyContact || '—'}</b></div>
          <div><small>Salesperson</small><b>{selected.salesperson || '—'}</b></div>
          <div className="mobile-wide"><small>Delivery address</small><b>{selected.deliveryAddress || '—'}</b></div>
        </div>
        {selected.attachments?.po && storedDocumentUrls.po && <a className="mobile-document-link" href={storedDocumentUrls.po} target="_blank" rel="noreferrer">Open original purchase order ↗</a>}
        <h3>Product specifications</h3>
        {(orderLineItems(selected) || []).map((line, index) => <div className="mobile-product-card" key={line.lineId || index}>
          <b>{line.po?.description || line.job?.description || 'Product line ' + (index + 1)}</b>
          <div><span>PO dimensions</span><strong>{line.po?.size || '—'}</strong></div>
          <div><span>Job dimensions</span><strong>{line.job?.size || '—'}</strong></div>
          <div><span>Board / material</span><strong>{line.job?.board || line.po?.board || '—'}</strong></div>
          <div><span>Quantity</span><strong>{line.job?.quantity || line.po?.quantity || '—'}</strong></div>
        </div>)}
        {selected.issues?.length > 0 && <div className="mobile-issues"><b>Items requiring attention</b>{selected.issues.map((issue, index) => <p key={index}>{issue}</p>)}</div>}
      </section>
      <footer className="mobile-monitor-footer">BOXLINE · PRIVATE OFFICE WORKSPACE</footer>
    </div>
    <div className="app-shell desktop-workspace">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">B</div><div><strong>boxline</strong><small>ORDER CONTROL</small></div></div>
        <div className="workspace-label">WORKSPACE</div>
        <button className="nav-item active"><Icon>▦</Icon> Order desk <span className="nav-count">{orders.filter(o => o.status === 'Needs review').length}</span></button>
        {['admin', 'manager'].includes(teamUser?.role) && <button className="nav-item" onClick={openTeamAdmin}><Icon>♙</Icon> Employees</button>}
        <button className="nav-item"><Icon>◫</Icon> Production board</button>
        <button className="nav-item"><Icon>▤</Icon> Customers</button>
        <div className="sidebar-bottom">
          <div className="company-card"><span className="online-dot" /> <div><b>{selected.customer || 'Company details'}</b><small>Contact: {selected.companyContact || 'not entered'}</small><small>TRN: {selected.companyTrn || 'not entered'}</small></div></div>
          <div className="user-card"><div className="avatar">{(teamUser?.name || "U").slice(0,2).toUpperCase()}</div><div><b>{teamUser?.name}</b><small>{teamUser?.role}</small></div><button className="more" onClick={handleSignOut}>Sign out</button></div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="breadcrumbs">Operations <span>/</span> <b>Order desk</b></div>
          <div className="top-actions"><span className="sync"><i /> All changes saved</span><button className="icon-button" aria-label="Notifications">♧<b className="notification-dot" /></button><div className="avatar top-avatar">{(teamUser?.name || "U").slice(0,2).toUpperCase()}</div></div>
        </header>
        {syncError && <div className="sync-error" role="alert">{syncError}</div>}

        <section className="page">
          <div className="page-heading">
            <div><div className="eyebrow">TUESDAY, 17 DECEMBER 2026</div><h1>Order desk</h1><p>Generate job cards from purchase orders and track production checks.</p></div>
            <button className="primary-button" onClick={() => { setIntakeError(''); setIsAddOpen(true); }}><span>＋</span> Add purchase order</button>
          </div>

          <div className="stats">
            <div className="stat-card"><div className="stat-label">OPEN ORDERS <span className="stat-icon">▤</span></div><strong>{orders.length.toString().padStart(2, '0')}</strong><small><b className="neutral">Across both factories</b></small></div>
            <div className="stat-card alert-stat"><div className="stat-label">NEEDS REVIEW <span className="stat-icon alert-icon">⚑</span></div><strong>{orders.filter(o => o.status === 'Needs review').length.toString().padStart(2, '0')}</strong><small><b className="red-text">Held from production</b></small></div>
            <div className="stat-card"><div className="stat-label">APPROVED <span className="stat-icon green-icon">✓</span></div><strong>{orders.filter(o => o.status === 'Approved').length.toString().padStart(2, '0')}</strong><small><b className="green-text">Ready for production</b></small></div>
            <div className="stat-card"><div className="stat-label">IN PRODUCTION <span className="stat-icon blue-icon">◷</span></div><strong>{orders.filter(o => o.status === 'In production').length.toString().padStart(2, '0')}</strong><small><b className="blue-text">Across both factories</b></small></div>
          </div>

          <div className="workspace-grid">
            <section className="panel queue-panel">
              <div className="panel-heading queue-heading"><div><h2>Purchase orders</h2><p>Incoming work across both factories</p></div><button className="filter-button">Latest first⌄</button></div>
              <div className="queue-toolbar">
                <div className="tabs">{['All orders', 'Needs review', 'Generated', 'Approved', 'In production'].map(item => <button key={item} className={filter === item ? 'tab selected' : 'tab'} onClick={() => setFilter(item)}>{item}{item === 'Needs review' && <span className="tab-badge">{orders.filter(o => o.status === item).length}</span>}</button>)}</div>
                <label className="search"><span>⌕</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search orders..." /></label>
              </div>
              <div className="order-list">
                {visibleOrders.map(order => <button key={order.id} className={selectedId === order.id ? 'order-row chosen' : 'order-row'} onClick={() => setSelectedId(order.id)}>
                  <div className="row-top"><span className="order-id">{order.id}</span><span className={order.risk === 'high' ? 'risk-pill high' : order.risk === 'medium' ? 'risk-pill medium' : 'risk-pill low'}>{order.status === 'Needs review' ? order.risk === 'high' ? 'High risk' : 'Review' : order.status}</span></div>
                  <strong>{order.customer}</strong><span className="product">{order.product}</span>
                  <div className="row-bottom"><span>◷ Due {order.due.slice(0, 6)}</span><span>{order.companyContact || 'Contact not entered'}</span></div>
                </button>)}
                {visibleOrders.length === 0 && <div className="empty">No orders match this view.</div>}
              </div>
              <div className="queue-footer">Showing {visibleOrders.length} of {orders.length} orders <button>View all orders →</button></div>
            </section>

            <section className="panel detail-panel">
              <div className="detail-head"><div><div className="order-id">{selected.id}</div><h2>{selected.customer}</h2><p>{selected.supplier ? `Supplier: ${selected.supplier} · ` : ''}{selected.product}</p></div><button className="print-job-button" disabled={hasOrderDimensionConflict({ lineItems: orderLineItems(selected) })} onClick={printJobCard}>Print job card</button></div>
              {createPortal(<div className="excel-print-root" dangerouslySetInnerHTML={{ __html: orderLineItems(selected).map(line => printSheetHtml({ ...selected, lineItems: [line] })).join('') }} />, document.getElementById('print-root') || document.body)}
              {selected.issues.length > 0 && <div className={selected.risk === 'high' ? 'issue-banner high-banner' : 'issue-banner medium-banner'}><span className="issue-symbol">!</span><div><b>{selected.risk === 'high' ? 'Order held — mismatch found' : 'Check required'}</b>{selected.generatedFromPo ? <ul>{selected.issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul> : <p>{selected.issues[0]}</p>}</div></div>}
              {selected.issues.length === 0 && <div className="pass-banner"><span>✓</span><div><b>Checks passed</b><p>{selected.generatedFromPo ? 'Job card generated from the purchase order.' : 'Purchase order and job order details match.'}</p></div></div>}
              <div className="comparison-title"><div><h3>Order comparison</h3><p>{selected.generatedFromPo ? 'Purchase order and generated job card' : 'Purchase order vs. job order'}</p></div><span className="auto-tag"><span>✳</span> AUTO-CHECKED</span></div>
              <div className="line-comparisons">
                {orderLineItems(selected).map((line, index) => {
                  const lineId = line.lineId || `${selected.id}-line-${index + 1}`;
                  return <section className="line-comparison" key={lineId}>
                  <div className="line-comparison-heading"><b>Line {index + 1}: {line.po.description || 'Product details'}</b><span>{line.po.quantity ? `Qty ${line.po.quantity}` : ''}</span>{line.artwork && storedDocumentUrls[`artwork-${lineId}`] && <a href={storedDocumentUrls[`artwork-${lineId}`]} target="_blank" rel="noreferrer">Open this line's artwork</a>}</div>
                  <div className="compare-table"><div className="compare-header"><span>DETAIL</span><span>PURCHASE ORDER</span><span>JOB CARD</span></div>
                    {productFields.map(([key, label]) => {
                      const poValue = line.po[key] || '';
                      const financialOnly = ['rate', 'amount'].includes(key);
                      const jobValue = financialOnly ? '—' : (line.job[key] || '');
                      const mismatch = !financialOnly && Boolean(poValue && jobValue && normalizeValue(poValue) !== normalizeValue(jobValue));
                      return <div className={mismatch ? 'compare-row mismatch' : 'compare-row'} key={key}><b>{label}</b><span>{poValue || '—'}</span><span>{jobValue || '—'}{mismatch && <em>Mismatch</em>}</span></div>;
                    })}
                  </div>
                  {jobProductionFields.some(([key]) => line.job[key]) && <div className="job-production-summary">{jobProductionFields.filter(([key]) => line.job[key]).map(([key, label]) => <div key={key} className={dimensionConflict(line).production && ['boxLength','boxWidth'].includes(key) ? 'dimension-invalid' : ''}><span>{label}</span><b>{line.job[key]}</b></div>)}</div>}
                  {(dimensionConflict(line).production || dimensionConflict(line).po) && <p className="dimension-error" role="alert">Length must be greater than or equal to width. Correct the dimensions before continuing.</p>}
                  {line.additionalDescriptionEnabled && line.additionalDescription?.trim() && <div className="line-additional-description"><b>Last-minute description · {line.additionalDescriptionBy === 'supplier' ? 'Supplier' : 'Customer'}</b><p>{line.additionalDescription}</p></div>}
                </section>;
                })}
              </div>
              <div className="order-totals">
                <div><span>Payment terms</span><b>{selected.paymentDays ? `${selected.paymentDays} days` : '—'}</b></div>
                <div><span>Total value</span><b>{selected.totalValue || '—'}</b></div>
                <div><span>Tax</span><b>{selected.tax || '—'}</b></div>
                <div><span>Supplier TRN</span><b>{selected.supplierTrn || '—'}</b></div>
                <div className="net-total"><span>Net total</span><b>{selected.netTotal || '—'}</b></div>
              </div>
              {selected.jobOrderDetails && Object.values(selected.jobOrderDetails).some(Boolean) && <section className="job-header-summary"><h3>Job card information</h3><div>{jobHeaderFields.filter(([key]) => selected.jobOrderDetails[key]).map(([key, label]) => <div key={key}><span>{label}</span><b>{selected.jobOrderDetails[key]}</b></div>)}</div></section>}
              <div className="order-contact-summary"><div><span>Delivery address</span><b>{selected.deliveryAddress || '—'}</b></div><div><span>Salesperson</span><b>{selected.salesperson || '—'}</b></div></div>
              <div className="source-note"><span>▧</span><div><b>Order source</b><small>{selected.attachments?.po || selected.attachments?.job ? `PO: ${selected.attachments?.po?.name || 'not attached'} · Job card: ${selected.attachments?.job?.name || 'not attached'}` : 'No source files attached'}</small></div>
                <div className="source-file-links">{selected.attachments?.po && storedDocumentUrls.po && <a href={storedDocumentUrls.po} target="_blank" rel="noreferrer">Open PO</a>}{selected.attachments?.job && storedDocumentUrls.job && <a href={storedDocumentUrls.job} target="_blank" rel="noreferrer">Open job card</a>}{selected.attachments?.artwork && storedDocumentUrls.artwork && <a href={storedDocumentUrls.artwork} target="_blank" rel="noreferrer">Open artwork</a>}</div>
              </div>
              <div className="detail-bottom"><div className="reviewer"><div className="avatar reviewer-avatar">AM</div><span><b>Signed in as {teamUser?.name}</b><small>{teamUser?.role} · Office workspace</small></span></div>
                {selected.generatedFromPo ? <div className="review-actions"><button className="approve-button" onClick={() => setReviewGenerated(true)}>Review / edit card</button></div> : selected.status === 'Needs review' ? (teamUser?.role === 'operator' ? <div className="approved-label">Awaiting manager approval</div> : <div className="review-actions"><button className="return-button" onClick={() => updateStatus('Returned')}>Return</button><button className="approve-button" disabled={hasOrderDimensionConflict({ lineItems: orderLineItems(selected) })} onClick={() => updateStatus('Approved')}>Approve order <span>→</span></button></div>) : <div className="approved-label">✓ {selected.status}</div>}
              </div>
            </section>
          </div>
          <footer className="page-footer"><span>BOXLINE <b>·</b> ORDER CONTROL</span><span><i /> OFFICE SERVER · {teamUser?.role?.toUpperCase()}</span></footer>
        </section>
        {isTeamAdminOpen && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setIsTeamAdminOpen(false); }}>
          <div className="order-modal team-admin-modal" role="dialog" aria-modal="true" aria-labelledby="team-admin-title">
            <div className="modal-heading"><div><span className="eyebrow">WORKSPACE ACCESS</span><h2 id="team-admin-title">Employee accounts</h2><p>Each employee signs in with their own account.</p></div><button className="modal-close" type="button" onClick={() => setIsTeamAdminOpen(false)} aria-label="Close">×</button></div>
            <div className="team-member-list">{teamMembers.map(member => <div className="team-member-row" key={member.id}><div className="avatar">{member.name.slice(0,2).toUpperCase()}</div><div><b>{member.name}</b><small>{member.email}</small></div><span className="team-role">{member.role}</span><span className={member.active ? 'member-active' : 'member-inactive'}>{member.active ? 'Active' : 'Disabled'}</span></div>)}</div>
            {teamUser?.role === 'admin' ? <form className="team-create-form" onSubmit={handleCreateEmployee}>
              <h3>Add an employee</h3>
              <label>Full name<input name="name" required maxLength={100} placeholder="Employee name" /></label>
              <label>Email address<input name="email" type="email" required placeholder="employee@company.com" /></label>
              <label>Temporary password<input name="password" type="password" minLength={12} required placeholder="At least 12 characters" /></label>
              <label>Role<select name="role" defaultValue="operator"><option value="operator">Operator</option><option value="manager">Manager</option></select></label>
              {teamAdminError && <p className="auth-error" role="alert">{teamAdminError}</p>}
              <button className="primary-button" type="submit" disabled={teamAdminBusy}>{teamAdminBusy ? 'Creating…' : 'Create employee account'}</button>
            </form> : <p className="modal-note">Only an administrator can create employee accounts.</p>}
            {teamAdminError && teamUser?.role !== 'admin' && <p className="auth-error">{teamAdminError}</p>}
          </div>
        </div>}
        {reviewGenerated && <GeneratedJobReview key={selected.id} order={selected} onClose={() => setReviewGenerated(false)} onSave={updated => {
          setOrders(current => current.map(order => order.id === updated.id ? updated : order));
          setReviewGenerated(false);
        }} />}
        {isAddOpen && <div className="modal-backdrop" onMouseDown={event => { if (!intakeBusy && event.target === event.currentTarget) setIsAddOpen(false); }}>
          <div className="order-modal intake-modal" role="dialog" aria-modal="true" aria-labelledby="intake-title">
            <div className="modal-heading"><div><span className="eyebrow">NEW INTAKE</span><h2 id="intake-title">Generate a job card</h2><p>Upload the customer purchase order. Boxline will extract its details and create the job card automatically.</p></div><button className="modal-close" type="button" disabled={intakeBusy} onClick={() => setIsAddOpen(false)} aria-label="Close">×</button></div>
              <AiReading enabled={useAi} setEnabled={setUseAi} />
              <section className="upload-card">
              <div className="upload-card-heading"><div><b>Customer purchase order</b><small>PDF, image, XLSX or CSV</small></div><label className="upload-button" htmlFor="generate-po">{intakeBusy ? 'Reading…' : 'Choose PO'}</label>
                <input id="generate-po" type="file" accept="application/pdf,image/*,.xlsx,.xlsm,.csv" disabled={intakeBusy} onChange={generateFromPurchaseOrder} />
              </div>
              <div className="upload-status" role="status">{intakeBusy ? readStatus.po || 'Reading the purchase order and generating the job card…' : 'Generation starts when you select the file.'}</div>
            </section>
            {intakeError && <p role="alert" className="modal-note">{intakeError}</p>}
            <div className="modal-note">The original PO is saved with the generated job card. Missing or uncertain specifications are marked for review before production.</div>
          </div>
        </div>}
      </main>
    </div>
    </>
  );
}



