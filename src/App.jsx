import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { generateJob, splitJobCards, dimensionConflict, hasOrderDimensionConflict, hasRequiredProductionFields, reviewJobChecks, visibleExtractionIssues } from './generateJob.mjs';
import { printSheetHtml } from './printLayout.mjs';
import JobPrintPreview from './JobPrintPreview.jsx';
import { readDocumentWithAi } from './aiClient.mjs';
import { aiRequest } from './aiClient.mjs';
import IntakeFeedback, { intakeErrorKind } from './IntakeFeedback.jsx';
import { readLocalDocument, resetLocalDocumentReader } from './localDocumentReader.mjs';
import { readSpreadsheet } from './spreadsheetReader.mjs';
import { readSpreadsheetPo } from './spreadsheet.mjs';
import { reconcilePoReads, aiReadFailed } from './poReconcile.mjs';
import { hasReadableProducts, checkIntakeFile, intakeProblem } from './intakeGuard.mjs';
import WorkQueue from './WorkQueue.jsx';
import { workItems } from './workQueue.mjs';
import { teamApi } from './teamClient.js';
import GeneratedJobReview from './GeneratedJobReview.jsx';
import WorkspaceTutorial from './WorkspaceTutorial.jsx';
import ClientsPage from './ClientsPage.jsx';
import StaffPerformance from './StaffPerformance.jsx';
import OrderSourceMenu from './OrderSourceMenu.jsx';
import HoldToConfirm from './HoldToConfirm.jsx';
import OrderActionDialog from './OrderActionDialog.jsx';
import GlobalSearch from './GlobalSearch.jsx';
import FinanceReports from './FinanceReports.jsx';
import { paymentWorkDetails } from './paymentGroups.mjs';
import { statusTone } from './statusTone.mjs';
import { matchesOrderFilter, orderFilters, workspaceOrderProgress } from './orderFilters.mjs';
import { ThemeToggle, TeamProgress, roleLabel, useTheme, useMobileMonitor } from './WorkspaceControls.jsx';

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
  ['finishedQuantity', 'Finished quantity']
];
const normalizeValue = value => value.toLowerCase().replace(/\s+/g, ' ').trim();
const numericValue = value => Number(String(value || '').replace(/[^\d.-]/g, '')) || 0;
const newLineId = () => globalThis.crypto?.randomUUID?.() || `line-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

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

async function readDocument(file, onProgress, signal) {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (['xlsx', 'xlsm', 'csv'].includes(extension)) {
    const sheets = await readSpreadsheet(file);
    const text = sheets.map(sheet => sheet.map(row => row.join(' | ')).join('\n')).join('\n');
    const extractedPo = readSpreadsheetPo(sheets);
    const fallback = parsePurchaseOrderItems(text.split(/\r?\n/));
    const lineItems = extractedPo.lineItems.length >= fallback.length ? extractedPo.lineItems : fallback;
    return { text, method: 'Spreadsheet', confidence: null, extractedPo: { ...extractedPo, lineItems }, lineItems };
  }
  return readLocalDocument(file,onProgress,{pdfLayoutLines,parsePurchaseOrderItems,signal});
}

function Icon({ children }) { return <span className="icon" aria-hidden="true">{children}</span>; }

export default function App() {
  const [theme, toggleTheme] = useTheme();
  const mobileMonitor = useMobileMonitor();
  const [orders, setOrders] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [teamUser, setTeamUser] = useState(null);
  const [authStatus, setAuthStatus] = useState('checking');
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [serverInitialized, setServerInitialized] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [teamMembers, setTeamMembers] = useState([]);
  const [teamClients, setTeamClients] = useState([]);
  const [attributionClientId, setAttributionClientId] = useState('');
  const [attributionUserId, setAttributionUserId] = useState('');
  const [isTeamAdminOpen, setIsTeamAdminOpen] = useState(false);
  const [accountAction, setAccountAction] = useState(null);
  const [isPasswordOpen, setIsPasswordOpen] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [teamAdminError, setTeamAdminError] = useState('');
  const [teamAdminBusy, setTeamAdminBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [mutationBusy, setMutationBusy] = useState(false);
  const [decision, setDecision] = useState(null);
  const [decisionError, setDecisionError] = useState('');
  const [orderAction, setOrderAction] = useState(null);
  const [printPreviewId, setPrintPreviewId] = useState('');
  const [orderActionError, setOrderActionError] = useState('');
  const [page, setPage] = useState('orders');
  const [clientFocus,setClientFocus] = useState('');
  const [paymentFocus,setPaymentFocus] = useState('');
  const [staffFocus,setStaffFocus] = useState('');
  const [settingsRequest,setSettingsRequest] = useState(0);
  const [workView, setWorkView] = useState({filter:'action',query:''});
  const [workPayments,setWorkPayments] = useState({});
  const showProgress = page === 'progress';
  const showWork = page === 'work';
  const writeInProgress = useRef(false);
  const requestVersion = useRef(0);
  const canEdit = ['admin', 'sales'].includes(teamUser?.role);
  const isAdmin = teamUser?.role === 'admin';
  const canModerate = ['admin', 'moderator'].includes(teamUser?.role);
  const parseOrders = result => (result.orders || []).filter(item => item && typeof item.id === 'string');
  const [filter, setFilter] = useState('All orders');
  const [query, setQuery] = useState('');
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [undoNotice, setUndoNotice] = useState(null);
  const [intakeExternal, setIntakeExternal] = useState(false);
  const [intakeStage, setIntakeStage] = useState('idle');
  const [intakeFailure, setIntakeFailure] = useState('');
  const [ocrPercent, setOcrPercent] = useState(null);
  const [intakeSummary, setIntakeSummary] = useState(null);
  const [batchId, setBatchId] = useState('');
  const [reportScope, setReportScope] = useState(null);
  const intakeRun = useRef(null);
  const purchaseOrderInput = useRef(null);
  const [reviewGenerated, setReviewGenerated] = useState(false);
  const [manualDraft, setManualDraft] = useState(null);
  const [storedDocumentUrls, setStoredDocumentUrls] = useState({});
  useEffect(() => () => {
    const running = intakeRun.current;
    running?.controller.abort();
    intakeRun.current = null;
    if (running) writeInProgress.current = false;
    void resetLocalDocumentReader();
  }, [teamUser?.id]);
  async function openTeamWorkspace(user) {
    if (!['admin', 'moderator', 'sales'].includes(user?.role)) throw new Error('This account has an unsupported workspace role.');
    const [result, summary] = await Promise.all([teamApi.orders(), teamApi.progress()]);
    const loaded = parseOrders(result);
    setOrders(loaded);
    setProgress(summary);
    setSelectedId(loaded.find(order=>order.status!=='Deleted')?.id || '');
    setFilter(user.role === 'moderator' ? 'Needs review' : 'All orders');
    setPage('orders');
    setBatchId('');
    setIntakeSummary(null);
    setSettingsRequest(0);setClientFocus('');setPaymentFocus('');setStaffFocus('');
    setWorkView({filter:'action',query:''});
    setTeamUser(user);
    setWorkspaceReady(true);
    setAuthStatus('ready');
  }

  function applyOrder(incoming, showUndo = false) {
    if (!incoming?.id) throw new Error('The server did not confirm this order.');
    setOrders(current => current.some(order => order.id === incoming.id)
      ? current.map(order => order.id === incoming.id ? incoming : order)
      : [incoming, ...current]);
    if (showUndo && incoming.undoWorkflow) setUndoNotice({id:incoming.id,label:incoming.undoWorkflow.label});
    else if (!incoming.undoWorkflow) setUndoNotice(current => current?.id === incoming.id ? null : current);
  }

  async function undoOrderAction(id) {
    const order = orders.find(item => item.id === id);
    if (!order?.undoWorkflow || writeInProgress.current) return;
    writeInProgress.current = true;
    requestVersion.current += 1;
    setMutationBusy(true);
    try {
      const result = await teamApi.undoWorkflow(id, order.revision);
      applyOrder(result.order);
      setUndoNotice(null);
      setSelectedId(id);
      setPage('orders');
      setFilter(result.order.status === 'Deleted' ? 'Deleted' : 'All orders');
      setQuery('');
      setBatchId('');
      setSyncError('');
      await refreshProgress();
    } catch (error) {
      setUndoNotice(null);
      setSyncError(error.message || 'The action could not be undone.');
    } finally {
      writeInProgress.current = false;
      setMutationBusy(false);
    }
  }

  async function refreshProgress() {
    try { setProgress(await teamApi.progress()); } catch {}
  }

  async function saveReviewedOrder(order) {
    if (!canEdit || writeInProgress.current) throw new Error('This order cannot be edited right now.');
    writeInProgress.current = true;
    requestVersion.current += 1;
    setMutationBusy(true);
    try {
      const data = await teamApi.updateOrder(order);
      applyOrder(data.order, true);
      setSyncError('');
      await refreshProgress();
      return data.order;
    } finally {
      writeInProgress.current = false;
      setMutationBusy(false);
    }
  }

  function manageSelectedOrder(action) {
    if (!isAdmin || !selected || writeInProgress.current) return;
    setOrderActionError('');
    setOrderAction({ action, id:selected.id, revision:selected.revision });
  }

  async function confirmOrderAction() {
    if (!isAdmin || !orderAction || writeInProgress.current) return;
    const { action, id, revision } = orderAction;
    writeInProgress.current = true;
    requestVersion.current += 1;
    setMutationBusy(true);
    setOrderActionError('');
    try {
      if (action === 'delete') {
        await teamApi.deleteOrder(id, revision);
        setOrders(current => current.filter(order => order.id !== id));
        setUndoNotice(current => current?.id === id ? null : current);
        setSelectedId(''); setFilter('All orders'); setBatchId(''); setReportScope(null); setQuery('');
      } else if (action === 'restore') {
        const result = await teamApi.restoreOrder(id,revision);
        applyOrder(result.order, true); setFilter('All orders');
      } else {
        const result = await teamApi.holdOrder(id, revision, action === 'hold');
        applyOrder(result.order, true);
      }
      setOrderAction(null);
      setSyncError('');
      await refreshProgress();
    } catch (error) {
      setOrderActionError(error.message || 'The order change was not saved.');
    } finally {
      writeInProgress.current = false;
      setMutationBusy(false);
    }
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
          setAuthError(error.message || 'Cannot connect to the Pure Pack Boxes server.');
          setAuthStatus('unavailable');
        }
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!workspaceReady || !teamUser) return;
    let active = true;
    const refreshOrders = async () => {
      if (writeInProgress.current) return;
      const sequence = ++requestVersion.current;
      try {
        const [result, summary] = await Promise.all([teamApi.orders(), teamApi.progress()]);
        if (!active || writeInProgress.current || sequence !== requestVersion.current) return;
        const remote = parseOrders(result);
        setOrders(remote);
        setProgress(summary);
        setSelectedId(current => remote.some(order => order.id === current) ? current : (remote.find(order=>order.status!=='Deleted')?.id || ''));
        setSyncError('');
      } catch (error) {
        if (!active || sequence !== requestVersion.current) return;
        if (error.status === 401 || error.status === 403) {
          setTeamUser(null);
          setOrders([]);
          setProgress(null);
          setWorkspaceReady(false);
          setAuthStatus('signedOut');
          setAuthError('Your session ended. Sign in again to continue.');
        } else {
          setSyncError('The workspace is temporarily offline. The last confirmed results are shown.');
        }
      }
    };
    const timer = window.setInterval(refreshOrders, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [workspaceReady, teamUser]);
  // Recompute on every server refresh as well as when staff switch views,
  // keeping due badges in step with the Dubai day.
  const queueItems = useMemo(() => workItems(orders, teamUser), [orders, teamUser]);
  useEffect(() => {
    if (!showWork || !isAdmin) { setWorkPayments({}); return; }
    let active=true;
    const refresh=()=>teamApi.finance().then(result=>{if (active) setWorkPayments(paymentWorkDetails(result.rows));}).catch(()=>{});
    refresh();
    const timer=window.setInterval(refresh,5000);
    return ()=>{active=false;window.clearInterval(timer);};
  },[showWork,isAdmin,teamUser?.id]);
  function openWorkOrder(id, phone = false) {
    if (!queueItems.some(item => item.id === id)) return;
    setSelectedId(id);
    setBatchId('');
    setReportScope(null);
    setFilter('All orders');
    setQuery('');
    if (!phone) setPage('orders');
    requestAnimationFrame(() => {
      const target = document.getElementById(phone ? 'monitor-details' : 'desktop-order-details');
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:'start'});
    });
  }
  function openSearchResult(result) {
    if (result.kind==='order') {
      const order=orders.find(item=>item.id===result.id);
      if (!order) return;
      setSelectedId(order.id);setBatchId('');setReportScope(null);setQuery('');setFilter(order.status==='Deleted'?'Deleted':'All orders');setPage('orders');
      requestAnimationFrame(()=>{
        const target=document.getElementById(mobileMonitor?'monitor-details':'desktop-order-details');
        target?.focus({preventScroll:true});target?.scrollIntoView({block:'start'});
      });
    } else if (result.kind==='client') {
      setClientFocus(result.id);setPage('clients');
    } else if (result.kind==='payment') {
      setPaymentFocus(result.id);setPage('payments');
    } else if (result.kind==='staff') {
      setStaffFocus(result.id);setPage('progress');
    } else if (result.kind==='page') {
      if (result.id==='settings') setSettingsRequest(value=>value+1);
      else if (result.id==='employees') void openTeamAdmin();
      else if (mobileMonitor && result.id==='work') {
        const work=document.getElementById('mobile-work');
        if (work) {work.open=true;work.scrollIntoView({block:'start'});}
      } else {
        setClientFocus('');setPaymentFocus('');setStaffFocus('');setPage(result.id);setBatchId('');setReportScope(null);setQuery('');
        if (result.id==='orders') setFilter(teamUser?.role==='moderator'?'Needs review':'All orders');
      }
    }
  }
  const orderProgress = useMemo(() => workspaceOrderProgress(orders), [orders]);
  function selectOrderFilter(next, scroll = false) {
    setFilter(next); setBatchId(''); setReportScope(null); setQuery('');
    if (scroll) {
      setPage('orders');
      requestAnimationFrame(() => document.getElementById(mobileMonitor ? 'mobile-order-section' : 'purchase-order-queue')?.scrollIntoView({block:'start', behavior:'smooth'}));
    }
  }
  function viewReportOrders(scope) {
    setReportScope(scope); setBatchId(''); setFilter('All orders'); setQuery('');
    setSelectedId(scope.ids[0] || ''); setPage('orders');
    requestAnimationFrame(() => window.scrollTo({top:0, behavior:'smooth'}));
  }
  const visibleOrders = useMemo(() => orders.filter(order => {
    const text = [order.id, order.jobOrderDetails?.lpoNumber, order.customer, order.supplier, order.product, order.companyContact, order.deliveryAddress, order.salesperson, order.ownerName].filter(Boolean).join(' ').toLowerCase();
    return (!batchId || order.sourcePoId === batchId) && (!reportScope || reportScope.ids.includes(order.id)) &&
      matchesOrderFilter(order, filter) && text.includes(query.toLowerCase());
  }), [orders, filter, query, batchId, reportScope]);
  const selected = visibleOrders.find(order => order.id === selectedId) || visibleOrders[0] || null;
  const selectedIssues = visibleExtractionIssues(selected?.issues);
  const selectedReady = selected && hasRequiredProductionFields({lineItems:orderLineItems(selected)}) &&
    !hasOrderDimensionConflict({lineItems:orderLineItems(selected)});
  const selectedChecks = selected ? reviewJobChecks({...selected, lineItems:orderLineItems(selected),
    jobOrderDetails:{customerName:selected.customer,deliveryDate:selected.due,...selected.jobOrderDetails}}, {includeEditorChecks:true}) : [];

  useEffect(() => {
    if (!selected || !isAdmin || mobileMonitor) { setStoredDocumentUrls({}); return; }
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
  }, [isAdmin, mobileMonitor, selected?.id, selected?.revision]);

  function startIntake() {
    if (intakeRun.current) { setPage('intake'); return; }
    purchaseOrderInput.current?.click();
  }

  function cancelIntake(showNotice = true) {
    const running = intakeRun.current;
    if (!running || running.phase === 'saving') return;
    intakeRun.current = null;
    running.controller.abort();
    void resetLocalDocumentReader();
    writeInProgress.current = false;
    setIntakeBusy(false);
    setOcrPercent(null);
    if (showNotice) {
      setIntakeFailure('cancelled');
      setIntakeStage('error');
    }
  }

  function openImportedBatch() {
    if (!intakeSummary) return;
    const ids = new Set(intakeSummary.ids);
    const first = orders.find(order=>ids.has(order.id));
    if (!first) { setIntakeSummary(null); return; }
    setBatchId(intakeSummary.sourcePoId || '');
    setReportScope(null);
    setSelectedId(intakeSummary.firstId && orders.some(o=>o.id===intakeSummary.firstId) ? intakeSummary.firstId : first.id);
    setQuery('');
    setFilter('All orders');
    setPage('orders');
    requestAnimationFrame(()=>document.getElementById('desktop-order-details')?.focus());
  }

  async function generateFromPurchaseOrder(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file || !canEdit || writeInProgress.current) return;
    input.value = '';
    setPage('intake');
    setIntakeSummary(null);
    const run = {controller:new AbortController(),phase:'reading'};
    const active = () => intakeRun.current === run && !run.controller.signal.aborted;
    intakeRun.current = run;
    writeInProgress.current = true;
    requestVersion.current += 1;
    setIntakeBusy(true);
    setIntakeFailure('');
    setIntakeStage('reading');
    setOcrPercent(null);
    try {
      const aiStatus = await aiRequest('status').catch(() => null);
      const useExternal = Boolean(aiStatus?.enabled && canEdit && file.size <= 14 * 1024 * 1024);
      if (!active()) return;
      setIntakeExternal(useExternal);
      checkIntakeFile(file,useExternal);
      const readLocal = () => readDocument(file, (status, progress) => {
        if (!active()) return;
        if (/recogniz|ocr|scan/i.test(String(status))) {
          run.phase = 'ocr';
          setIntakeStage('ocr');
          if (typeof progress === 'number' && Number.isFinite(progress)) setOcrPercent(Math.round(Math.min(1,Math.max(0,progress))*100));
        }
      },run.controller.signal);
      let result;
      if (useExternal) {
        const [local, ai] = await Promise.allSettled([readLocal(), readDocumentWithAi(file)]);
        if (local.status === 'fulfilled' && ai.status === 'fulfilled') result = reconcilePoReads(local.value, ai.value);
        else if (local.status === 'fulfilled') result = aiReadFailed(local.value, ai.reason?.message);
        else if (ai.status === 'fulfilled') result = ai.value;
        else throw ai.reason || local.reason;
      } else result = await readLocal();
      if (!active()) return;
      const suggestions = { ...suggestFieldsFromText(result.text),
        ...Object.fromEntries(Object.entries(result.extractedPo || {}).filter(([key, value]) => key !== 'lineItems' && value)) };
      const candidateLines = result.lineItems?.length ? result.lineItems : suggestions.lineItems;
      if (!hasReadableProducts(candidateLines)) throw intakeProblem('unreadable','No sufficiently readable product lines were found.');
      const id = `JOB-${Date.now().toString(36).toUpperCase()}-${newLineId().slice(-6).toUpperCase()}`;
      const draft = generateJob({ result, suggestions, id });
      const duplicate = draft.jobOrderDetails.lpoNumber && orders.some(order =>
        normalizeValue(order.jobOrderDetails?.lpoNumber || '') === normalizeValue(draft.jobOrderDetails.lpoNumber) &&
        normalizeValue(order.customer || '') === normalizeValue(draft.customer));
      if (duplicate) throw intakeProblem('duplicate','This customer and PO number already exist.');
      const attachment = { id: `${id}::po`, name: file.name, type: file.type };
      run.phase = 'saving';
      setIntakeStage('saving');
      await saveDocument(attachment.id, file);
      if (!active()) return;
      const cards = splitJobCards(draft).map(card => ({
        ...card, status: 'Needs review', attachments: { po: attachment }, sourceMethod: result.method
      }));
      const resultOfSave = await teamApi.createOrders(cards);
      if (!active()) return;
      const saved = resultOfSave.orders;
      if (!Array.isArray(saved) || saved.length !== cards.length || saved.some(order => !order?.id)) {
        throw intakeProblem('unconfirmed-save','The server did not confirm all job cards.');
      }
      for (const order of saved) applyOrder(order);
      setSelectedId(saved[0]?.id || '');
      setBatchId(saved[0]?.sourcePoId || '');
      setReportScope(null);
      setFilter('All orders');
      setQuery('');
      setIntakeSummary({
        ids:saved.map(order=>order.id),firstId:saved[0]?.id,
        sourcePoId:saved[0]?.sourcePoId,cardCount:saved.length,
        reviewCount:saved.filter(order=>order.status==='Needs review').length,method:result.method
      });
      setPage('orders');
      setReviewGenerated(true);
      await refreshProgress();
    } catch (error) {
      if (!active()) return;
      const kind = error.intakeCode || intakeErrorKind(error,run.phase,{optionalAI:useExternal});
      setIntakeFailure(kind);
      setIntakeStage('error');
    } finally {
      if (intakeRun.current === run) {
        intakeRun.current = null;
        writeInProgress.current = false;
        setIntakeBusy(false);
        setOcrPercent(null);
        setIntakeExternal(false);
      }
    }
  }

  function startManualDraft() {
    if (!canEdit) return;
    const id = `JOB-${Date.now().toString(36).toUpperCase()}-${newLineId().slice(-6).toUpperCase()}`;
    setManualDraft({ id, customer: '', product: '', due: '', sourceMethod: 'Manual', sourceVerified: false,
      status: 'Needs review', generatedFromPo: false, jobOrderDetails: {}, lineItems: [{ lineId: id + '-line-1', po: {}, job: {} }], issues: [] });
    setPage('orders');
  }

  async function loadClientOrder(id) {
    const result = await teamApi.orders();
    const order = parseOrders(result).find(item => item.id === id);
    if (!order) throw new Error('This order is no longer available. Refresh the client list and try again.');
    applyOrder(order);
    return order;
  }

  async function openClientOrder(id) {
    await loadClientOrder(id);
    setSelectedId(id); setPage('orders'); setBatchId(''); setReportScope(null); setFilter('All orders'); setQuery('');
  }

  async function reorderClientOrder(id, client) {
    if (!canEdit) return;
    const previous = await loadClientOrder(id);
    const nextId = `JOB-${Date.now().toString(36).toUpperCase()}-${newLineId().slice(-6).toUpperCase()}`;
    const lineItems = orderLineItems(previous).map((line,index) => {
      const po = { ...line.po, rate:'', amount:'' };
      const job = { ...line.job, currentPrice:'' };
      return { lineId:`${nextId}-line-${index+1}`, po, job, outsideConfirmed:false,
        ...(line.printDescription ? {printDescription:line.printDescription} : {}) };
    });
    setManualDraft({ id:nextId, customer:client.name, supplier:previous.supplier || '', product:previous.product,
      companyTrn:client.trn, companyContact:client.contact, customerAddress:client.address, due:'',
      sourceMethod:'Manual', sourceVerified:false, generatedFromPo:false, status:'Needs review', issues:[], lineItems,
      jobOrderDetails:{ customerName:client.name, jobNo:'', lpoNumber:'', lpoDate:'', jobDate:'', deliveryDate:'', location:'' } });
  }

  async function saveManualOrder(order) {
    if (!canEdit || writeInProgress.current) throw new Error('Another update is still in progress.');
    writeInProgress.current = true;
    requestVersion.current += 1;
    try {
      const data = await teamApi.createOrder(order);
      applyOrder(data.order);
      setSelectedId(data.order.id);
      setPage('orders');
      setBatchId('');
      setReportScope(null);
      setFilter('All orders');
      setQuery('');
      setManualDraft(null);
      await refreshProgress();
    } finally {
      writeInProgress.current = false;
    }
  }

  async function submitDecision(event) {
    event.preventDefault();
    if (!canModerate || writeInProgress.current || !decision) return;
    const reason = new FormData(event.currentTarget).get('reason')?.trim() || '';
    writeInProgress.current = true;
    requestVersion.current += 1;
    setMutationBusy(true);
    setDecisionError('');
    try {
      const result = await teamApi.decision(decision.id, { decision: decision.action, revision: decision.revision, reason });
      applyOrder(result.order, true);
      setDecision(null);
      await refreshProgress();
    } catch (error) {
      setDecisionError(error.message || 'The decision was not saved.');
    } finally {
      writeInProgress.current = false;
      setMutationBusy(false);
    }
  }

  function printJobCard() {
    if (selected.status === 'Deleted' || hasOrderDimensionConflict({ lineItems: orderLineItems(selected) })) return;
    if (selected.status === 'Needs review' && !window.confirm('This card is held for review. Print a draft?')) return;
    window.print();
  }

  async function handleTeamSignIn(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    setAuthBusy(true);
    setAuthError('');
    setAuthNotice('');
    try {
      if (!serverInitialized) {
        await teamApi.bootstrap({
          setupToken: values.setupToken,
          name: values.name,
          username: values.username,
          password: values.password
        });
        setServerInitialized(true);
      }
      const result = await teamApi.login(values.username?.trim() || values.name, values.password);
      await openTeamWorkspace(result.user);
    } catch (error) {
      setAuthError(error.message || 'Could not sign in.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function openTeamAdmin() {
    if (!isAdmin) return;
    setIsTeamAdminOpen(true);
    setTeamAdminError('');
    try {
      const [users,clients] = await Promise.all([teamApi.users(),teamApi.clients()]);
      setTeamMembers(users.users || []); setTeamClients(clients.clients || []);
      setAttributionClientId(''); setAttributionUserId('');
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
      await teamApi.createUser({ name: values.name, username: values.username, password: values.password, role: values.role });
      const result = await teamApi.users();
      setTeamMembers(result.users || []);
      form.reset();
    } catch (error) {
      setTeamAdminError(error.message || 'Could not create the employee account.');
    } finally {
      setTeamAdminBusy(false);
    }
  }

  async function changeEmployee(event) {
    event.preventDefault();
    if (!isAdmin || !accountAction) return;
    const form = event.currentTarget;
    setTeamAdminBusy(true);
    setTeamAdminError('');
    try {
      const values=new FormData(form);
      const update = {currentPassword:values.get('currentPassword'), ...(accountAction.action === 'reset' ? {password:values.get('password')} :
        {role:values.get('role')})};
      await teamApi.updateUser(accountAction.member.id, update);
      setTeamMembers((await teamApi.users()).users || []);
      setAccountAction(null);
    } catch (error) { setTeamAdminError(error.message || 'The employee account could not be updated.'); }
    finally { setTeamAdminBusy(false); }
  }

  async function setMemberActive(member, active) {
    if (!isAdmin || teamAdminBusy) return;
    setTeamAdminBusy(true); setTeamAdminError('');
    try {
      const result = await teamApi.updateUser(member.id, {active});
      setTeamMembers(current => current.map(person => person.id === member.id ? result.user : person));
    } catch (error) { setTeamAdminError(error.message || 'The employee account could not be updated.'); }
    finally { setTeamAdminBusy(false); }
  }

  async function saveClientIntroducer(event) {
    event.preventDefault();
    const client=teamClients.find(item=>item.id===attributionClientId);
    if (!isAdmin || !client || teamAdminBusy) return;
    setTeamAdminBusy(true); setTeamAdminError('');
    try {
      const result=await teamApi.updateClientIntroducer(client.id,{revision:client.revision,introducedById:attributionUserId});
      setTeamClients(current=>current.map(item=>item.id===client.id ? result.client : item));
    } catch (error) {setTeamAdminError(error.message || 'Could not update client attribution.');}
    finally {setTeamAdminBusy(false);}
  }

  async function changePassword(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setPasswordError('');
    if (values.get('newPassword') !== values.get('confirmPassword')) {
      setPasswordError('The two new passwords do not match.');
      return;
    }
    setPasswordBusy(true);
    try {
      await teamApi.changePassword({ currentPassword: values.get('currentPassword'), newPassword: values.get('newPassword') });
      await handleSignOut();
      setAuthNotice('Password changed. Sign in with your new password.');
    } catch (error) {
      setPasswordError(error.message || 'Could not change your password.');
    } finally {
      setPasswordBusy(false);
    }
  }

  async function handleSignOut() {
    cancelIntake(false);
    try { await teamApi.logout(); } catch {}
    setTeamUser(null);
    setWorkspaceReady(false);
    setAuthNotice('');
    setOrders([]);
    setSelectedId('');
    setAuthStatus('signedOut');
    setProgress(null);
    setDecision(null);
    setManualDraft(null);
    setTeamMembers([]);
    setIsPasswordOpen(false);
    setPasswordError('');
    setAccountAction(null);
    setReviewGenerated(false);
    setIntakeBusy(false);
    setBatchId('');
    setReportScope(null);
    setIntakeSummary(null);
    setIsTeamAdminOpen(false);
    setUndoNotice(null);
    setStoredDocumentUrls({});
    setPage('orders');
    setWorkView({filter:'action',query:''});
    setSyncError('');
    setQuery('');
  }

  const passwordDialog = isPasswordOpen && <div className="modal-backdrop"><form className="order-modal decision-dialog password-dialog" role="dialog" aria-modal="true" aria-labelledby="password-title" onSubmit={changePassword}>
    <div className="modal-heading"><div><h2 id="password-title">Change password</h2><p>You’ll sign in again after saving the new password.</p></div><button className="modal-close" type="button" disabled={passwordBusy} onClick={() => setIsPasswordOpen(false)} aria-label="Close">×</button></div>
    <label>Current password<input type="password" name="currentPassword" required autoComplete="current-password" autoFocus /></label>
    <label>New password<input type="password" name="newPassword" required minLength={12} autoComplete="new-password" /></label>
    <label>Confirm new password<input type="password" name="confirmPassword" required minLength={12} autoComplete="new-password" /></label>
    {passwordError && <p className="auth-error" role="alert">{passwordError}</p>}
    <div className="modal-actions"><button type="button" className="return-button" disabled={passwordBusy} onClick={() => setIsPasswordOpen(false)}>Cancel</button><button className="approve-button" type="submit" disabled={passwordBusy}>{passwordBusy ? 'Saving…' : 'Change password'}</button></div>
  </form></div>;

  if (authStatus === 'checking') {
    return <div className="auth-screen"><div className="auth-card"><div className="brand-mark">P</div><h1>Opening Pure Pack Boxes</h1><p>Connecting to your office workspace…</p></div></div>;
  }

  if (authStatus !== 'ready') {
    return <div className="auth-screen"><form className="auth-card" onSubmit={handleTeamSignIn}>
      <ThemeToggle theme={theme} toggleTheme={toggleTheme} />
      <div className="brand-mark">P</div><span className="eyebrow">PURE PACK BOXES · OFFICE WORKSPACE</span>
      <h1>{serverInitialized ? 'Welcome back' : 'Set up your workspace'}</h1>
      <p>{serverInitialized ? 'Sign in with your employee account.' : 'Create the first administrator account for this Pure Pack Boxes server.'}</p>
      {!serverInitialized ? <><label>Your name<input name="name" autoComplete="name" required maxLength={100} placeholder="Full name" /></label>
        <label>Username (optional)<input name="username" autoComplete="username" maxLength={100} placeholder="Defaults to your full name" /></label>
        <label>One-time setup token<input name="setupToken" type="password" required autoComplete="off" placeholder="Server setup token" /></label></> :
        <label>Username or full name<input name="username" required maxLength={320} autoComplete="username" placeholder="Enter your username or full name" /></label>}
      <label>Password<input name="password" type="password" required minLength={12} autoComplete={serverInitialized ? 'current-password' : 'new-password'} placeholder="At least 12 characters" /></label>
      {authError && <p className="auth-error" role="alert">{authError}</p>}{authNotice && <p className="form-feedback" role="status">{authNotice}</p>}
      <button className="primary-button auth-submit" type="submit" disabled={authBusy}>{authBusy ? 'Please wait…' : serverInitialized ? 'Sign in' : 'Create administrator'}</button>
      {authStatus === 'unavailable' && <p className="auth-help">The Pure Pack Boxes server could not be reached. Check that the office server is running.</p>}
    </form></div>;
  }

  if (mobileMonitor) {
    return <div className="mobile-monitor">
      <header className="mobile-monitor-header">
        <div><div className="mobile-brand"><span className="brand-mark">P</span><b>Pure Pack Boxes</b></div><small>READ-ONLY · {roleLabel(teamUser?.role)}</small></div>
        <div className="mobile-actions"><GlobalSearch key={teamUser.id} orders={orders} role={teamUser.role} mobile onNavigate={openSearchResult} /><WorkspaceTutorial key={teamUser.id} user={teamUser} mobile openSettingsRequest={settingsRequest} onChangePassword={() => { setPasswordError(''); setIsPasswordOpen(true); }} /><ThemeToggle theme={theme} toggleTheme={toggleTheme} /><button className="return-button" onClick={handleSignOut}>Sign out</button></div>
      </header>
      {syncError && <div className="mobile-sync-error" role="alert">{syncError}</div>}
      <TeamProgress progress={orderProgress} expanded onSelect={label=>selectOrderFilter(label,true)} filter={filter} />
      <details id="mobile-work" className="mobile-work-disclosure"><summary>My work <span>{queueItems.filter(item=>item.actionable).length} need action</span></summary>
        <WorkQueue key={teamUser.id} items={queueItems} onOpen={id=>openWorkOrder(id,true)} mobile />
      </details>
      <section className="mobile-order-section" id="mobile-order-section">
        <div className="mobile-section-title"><h2>{canModerate ? 'Workspace orders' : 'My orders'}</h2><span>{visibleOrders.length} shown</span></div>
        <label className="monitor-filter">Order status<select aria-label="Order status" value={filter} onChange={event => selectOrderFilter(event.target.value)}>{orderFilters.map(item => <option key={item}>{item}</option>)}</select></label>
        <input className="mobile-search" aria-label="Search orders"  value={query} onChange={event => setQuery(event.target.value)} placeholder="Search customer or order…" />
        <div className="mobile-order-list">
          {visibleOrders.map(order => <button key={order.id} className={order.id === selected?.id ? 'mobile-order-card selected' : 'mobile-order-card'} aria-pressed={order.id === selected?.id} onClick={() => { setSelectedId(order.id); requestAnimationFrame(() => document.getElementById('monitor-details')?.scrollIntoView({ block: 'start', behavior: 'instant' })); }}>
            <div><b>{order.customer || 'Unnamed customer'}</b><span>{order.jobOrderDetails?.jobNo || order.id}</span></div>
            <div className="mobile-order-meta"><span className={'mobile-status status-' + String(order.status || '').toLowerCase().replace(/\s+/g, '-')}>{order.status}</span><small>Due {order.due || order.jobOrderDetails?.deliveryDate || '—'}</small></div>
          </button>)}
          {!visibleOrders.length && <p className="mobile-empty">{orders.length ? 'No matching orders.' : 'There are no orders to display yet.'}</p>}
        </div>
      </section>
      {selected && <section id="monitor-details" tabIndex={-1} className="mobile-order-detail">
        <div className="mobile-section-title"><h2>Order details</h2><span>{selected.id}</span></div>
        <div className="mobile-detail-grid">
          <div><small>Customer</small><b>{selected.customer || '—'}</b></div>
          <div><small>Status</small><b>{selected.status || '—'}</b></div>
          <div><small>Delivery date</small><b>{selected.jobOrderDetails?.deliveryDate || selected.due || '—'}</b></div>
        </div>
        <h3>Product specifications</h3>
        {orderLineItems(selected).map((line, index) => <div className="mobile-product-card" key={line.lineId || index}>
          <b>{line.po?.description || line.job?.description || 'Product line ' + (index + 1)}</b>
          <div><span>PO dimensions</span><strong>{line.po?.size || '—'}</strong></div>
          <div><span>Job dimensions</span><strong>{line.job?.size || '—'}</strong></div>
          <div><span>Board / material</span><strong>{line.job?.board || line.po?.board || '—'}</strong></div>
          <div><span>Quantity</span><strong>{line.job?.quantity || line.po?.quantity || '—'}</strong></div>
        </div>)}
      </section>}
      <footer className="mobile-monitor-footer">PURE PACK BOXES · PRIVATE TEAM WORKSPACE</footer>
      {passwordDialog}
    </div>;
  }

  const heading = page === 'intake' ? 'Upload purchase order' : page === 'clients' ? 'Clients' : page === 'sales' ? 'Monthly sales' : page === 'payments' ? 'Payments' : showProgress ? 'Staff performance' : showWork ? 'My work' : teamUser.role === 'moderator' ? 'Review inbox' : 'Order desk';
  const description = page === 'intake' ? 'Upload a customer PO to create job cards from its details.' : page === 'clients' ? 'Client details and purchase order history.' : page === 'sales' ? 'Review recorded purchase order and invoice values by month.' : page === 'payments' ? 'Track private invoice details and upcoming payment dates.' : showProgress ? 'Review each employee’s recorded workload and decisions.' : showWork ? 'See who needs to act and which open orders are overdue.' : teamUser.role === 'moderator' ? 'Review and decide on salesperson job orders.' : 'Turn purchase orders into job cards and track approval.';
  return (
    <div className="app-shell desktop-workspace">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">P</div><div><strong>Pure Pack Boxes</strong><small>ORDER CONTROL</small></div></div>
        <div className="workspace-label workspace-label-row"><span>WORKSPACE</span><GlobalSearch key={teamUser.id} orders={orders} role={teamUser.role} onNavigate={openSearchResult} /></div>
        <button className={'nav-item' + (page === 'orders' ? ' active' : '')} aria-pressed={page === 'orders'} onClick={() => { setPage('orders'); selectOrderFilter(teamUser.role === 'moderator' ? 'Needs review' : 'All orders'); }}><Icon>▦</Icon> {teamUser.role === 'moderator' ? 'Review inbox' : 'Order desk'} <span className="nav-count">{orders.filter(o => o.status === 'Needs review').length}</span></button>
        <button className={'nav-item' + (showWork ? ' active' : '')} aria-pressed={showWork} aria-label="My work" onClick={() => setPage('work')}><Icon>✓</Icon> My work <span className="nav-count">{queueItems.filter(item=>item.actionable).length}</span></button>
        {isAdmin && <button className={'nav-item' + (showProgress ? ' active' : '')} aria-pressed={showProgress} onClick={() => setPage('progress')}><Icon>◫</Icon> Staff performance</button>}
        {canEdit && <button className={'nav-item' + (page === 'clients' ? ' active' : '')} aria-pressed={page === 'clients'} onClick={() => {setClientFocus('');setPage('clients');}}><Icon>▤</Icon> Clients</button>}
        {isAdmin && <><button className={'nav-item' + (page === 'sales' ? ' active' : '')} aria-pressed={page === 'sales'} onClick={() => setPage('sales')}><Icon>▥</Icon> Monthly sales</button>
          <button className={'nav-item' + (page === 'payments' ? ' active' : '')} aria-pressed={page === 'payments'} onClick={() => setPage('payments')}><Icon>◷</Icon> Payments</button></>}
          {isAdmin && <button className="nav-item" onClick={openTeamAdmin}><Icon>♙</Icon> Employee accounts</button>}
        <div className="sidebar-bottom">
          <WorkspaceTutorial key={teamUser.id} user={teamUser} openSettingsRequest={settingsRequest} onChangePassword={() => { setPasswordError(''); setIsPasswordOpen(true); }} />
          <div className="user-card"><div className="avatar">{(teamUser?.name || 'U').slice(0,2).toUpperCase()}</div><div><b>{teamUser?.name}</b><small>{roleLabel(teamUser?.role)}</small></div>
            <button type="button" className="signout-button" onClick={handleSignOut}><svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M8 4H4v12h4m5-9 3 3-3 3m-6-3h9"/></svg>Sign out</button></div>
        </div>
      </aside>

      <main className="main">
        {canEdit && <input ref={purchaseOrderInput} id="generate-po" type="file" hidden
          accept="application/pdf,image/*,.xlsx,.xlsm,.csv" disabled={intakeBusy} onChange={generateFromPurchaseOrder} />}
        <header className="workspace-header">
          <div className="page-heading">
            <div><div className="eyebrow">{new Intl.DateTimeFormat(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date()).toUpperCase()}</div><h1>{heading}</h1><p>{description}</p></div>
          </div>
          <div className="header-controls">
            <ThemeToggle theme={theme} toggleTheme={toggleTheme} />
          </div>
        </header>
        {syncError && <div className="sync-error" role="alert">{syncError}</div>}
        {undoNotice && orders.some(order=>order.id===undoNotice.id && order.undoWorkflow) && <div className="workflow-undo-notice" role="status">
          <span>Order updated.</span><button type="button" className="return-button" disabled={mutationBusy} onClick={()=>undoOrderAction(undoNotice.id)}>↶ Undo {undoNotice.label}</button>
          <button type="button" className="undo-dismiss" onClick={()=>setUndoNotice(null)} aria-label="Dismiss undo notice">×</button>
        </div>}

        <section className="page">
          {page === 'intake' && canEdit && <section className="panel intake-page" aria-labelledby="intake-title">
            <button type="button" className="return-button" disabled={intakeBusy} onClick={()=>setPage('orders')}>Back to order desk</button>
            <h2 id="intake-title">Choose a purchase order</h2>
            <section className="upload-card">
              <div className="upload-card-heading"><div><b>Customer purchase order</b><small>PDF, image or spreadsheet</small></div><button type="button" className="upload-button" disabled={intakeBusy} onClick={startIntake}>{intakeBusy ? 'Reading…' : 'Choose PO'}</button>
              </div>
            </section>
            <IntakeFeedback stage={intakeStage} percent={ocrPercent} errorKind={intakeFailure} guideId="generate-po-guide"
              onCheckOrders={()=>{setPage('orders');setBatchId('');setFilter('All orders');setQuery('');}}
              onRetry={startIntake}
              onCancel={intakeExternal ? undefined : cancelIntake} />
            <p className="modal-note">Original POs are stored privately for the administrator. Check the generated cards before review.</p>
          </section>}
          {page === 'orders' && canEdit && <div className="page-order-actions">
            <OrderSourceMenu onUpload={startIntake} onManual={startManualDraft}
              onHistory={()=>{setPage('clients');setBatchId('');setReportScope(null);setQuery('');}} />
          </div>}
          {page==='orders' && <TeamProgress progress={orderProgress} onSelect={label=>selectOrderFilter(label,true)} filter={filter} />}
          {showProgress && isAdmin && <StaffPerformance focusId={staffFocus} />}
          {page === 'clients' && canEdit && <ClientsPage key={teamUser.id+'-'+clientFocus} initialClientId={clientFocus} isAdmin={isAdmin} onOpenOrder={openClientOrder} onReorder={reorderClientOrder} />}
          {isAdmin && ['sales','payments'].includes(page) && <FinanceReports key={page+'-'+paymentFocus} page={page} focusId={page==='payments'?paymentFocus:''} onViewPurchaseOrders={viewReportOrders} />}
          {page === 'orders' && intakeSummary && <IntakeFeedback stage="success" summary={intakeSummary} onOpen={openImportedBatch} onDismiss={()=>setIntakeSummary(null)} />}
          {page === 'orders' && batchId && <div className="modal-note import-batch-scope">Showing only this PO’s imported cards. <button className="return-button" type="button" onClick={()=>{setBatchId('');setFilter('All orders');setQuery('');}}>Show all orders</button></div>}
          {page === 'orders' && reportScope && <div className="modal-note import-batch-scope">Showing purchase orders for {reportScope.month} · {reportScope.basis === 'invoice' ? 'Invoice date' : 'PO date'}. <button className="return-button" type="button" onClick={()=>selectOrderFilter('All orders')}>Show all orders</button></div>}
          {showWork && <WorkQueue key={teamUser.id} items={queueItems} onOpen={id=>openWorkOrder(id)} view={workView} onViewChange={setWorkView} paymentDetails={isAdmin?workPayments:undefined} />}
          {page === 'orders' && (!orders.length && !reportScope ? <section className="panel empty-workspace"><span className="eyebrow">ORDER DESK</span><h2>{canModerate && !canEdit ? 'No orders to review yet' : 'No orders yet'}</h2><p>{canEdit ? 'Add a customer purchase order to generate the first job card.' : 'Job orders will appear when a salesperson submits them.'}</p></section> :
          <div className="workspace-grid">
            <section className="panel queue-panel" id="purchase-order-queue">
              <div className="panel-heading queue-heading"><div><h2>{teamUser.role === 'sales' ? 'My purchase orders' : 'Purchase orders'}</h2><p>{teamUser.role === 'sales' ? 'Only your customer orders are listed here.' : 'Orders this account can access.'}</p></div></div>
              <div className="queue-layout">
                <nav className="order-filter-rail" aria-label="Order status">
                  {orderFilters.map(item => <button type="button" key={item}
                    className={'order-filter-button' + (filter === item ? ' selected' : '') + (item === 'Needs review' ? ' review-tab' : '')}
                    aria-pressed={filter === item} onClick={() => selectOrderFilter(item)}>
                    {item}{item === 'Needs review' && <span className="tab-badge">{orderProgress.statuses.needsReview}</span>}
                  </button>)}
                </nav>
                <div className="queue-results">
                  <label className="search"><span aria-hidden="true">⌕</span><input aria-label="Search orders" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search orders…" /></label>
                  <div className="order-list">
                {visibleOrders.map(order => <button key={order.id} className={'order-row order-row-tone-' + statusTone(order.status) + (selected?.id === order.id ? ' chosen' : '') + (order.status === 'Needs review' ? ' needs-review-row' : '')} aria-pressed={selected?.id === order.id} onClick={() => setSelectedId(order.id)}>
                  <div className="row-top"><span className="order-id">{order.jobOrderDetails?.jobNo || (order.generatedFromPo ? 'PO draft · '+(order.jobOrderDetails?.lpoNumber || order.id) : order.id)}</span><span className={'risk-pill order-tone-' + statusTone(order.status)}>{order.status}</span></div>
                  <strong>{order.customer}</strong><span className="product">{order.product}</span>
                  <div className="row-bottom"><span>◷ Due {order.due || 'not set'}</span><span>{order.companyContact || 'Contact not entered'}</span></div>
                </button>)}
                {visibleOrders.length === 0 && <div className="empty">No orders match this view.</div>}
                  </div>
                </div>
              </div>
              <div className="queue-footer">Showing {visibleOrders.length} of {orders.length} orders</div>
            </section>

            {selected ? <section id="desktop-order-details" tabIndex={-1} className="panel detail-panel">
              {selected.undoWorkflow && <div className="workflow-undo-inline"><span>Last workflow action</span><button type="button" className="return-button" disabled={mutationBusy} onClick={()=>undoOrderAction(selected.id)}>↶ Undo {selected.undoWorkflow.label}</button></div>}
              <div className="detail-head"><div><div className="order-id">{selected.jobOrderDetails?.jobNo || (selected.generatedFromPo ? 'PO draft · '+(selected.jobOrderDetails?.lpoNumber || selected.id) : selected.id)}</div><h2>{selected.customer}</h2><p>{selected.supplier ? `Supplier: ${selected.supplier} · ` : ''}{selected.product}</p></div><div className="print-actions">
                <button className="print-job-button" disabled={selected.status === 'Deleted' || !selectedReady} onClick={()=>setPrintPreviewId(selected.id)}>Preview print layout</button>
                <button className="print-job-button" disabled={selected.status === 'Deleted' || !selectedReady} onClick={printJobCard}>Print job card</button>
              </div></div>
              {createPortal(<div className="excel-print-root" dangerouslySetInnerHTML={{ __html: orderLineItems(selected).map(line => printSheetHtml({ ...selected, lineItems: [line] })).join('') }} />, document.getElementById('print-root') || document.body)}
              {selected.status === 'Needs review' && <div className="needs-review-banner" role="status"><span aria-hidden="true">⚑</span><div><strong>Needs review</strong><p>Check the job card before approving this order.</p></div></div>}
              {selectedIssues.length > 0 && <div className={selected.risk === 'high' ? 'issue-banner high-banner' : 'issue-banner medium-banner'}><span className="issue-symbol">!</span><div><b>{selected.risk === 'high' ? 'Order held — mismatch found' : 'Check required'}</b>{selected.generatedFromPo ? <ul>{selectedIssues.map((issue, index) => <li key={index}>{issue}</li>)}</ul> : <p>{selectedIssues[0]}</p>}</div></div>}
              {selectedIssues.length === 0 && selectedChecks.length===0 && selectedReady && <div className="pass-banner"><span>✓</span><div><b>Checks passed</b><p>{selected.generatedFromPo ? 'Job card generated from the purchase order.' : 'Purchase order and job order details match.'}</p></div></div>}
              {!selectedReady && <div className="needs-review-banner" role="status"><span aria-hidden="true">⚑</span><div><strong>Production details required</strong><p>Enter a valid quantity and box length, width and height before creating or printing the job card.</p></div></div>}
              <div className="comparison-title"><div><h3>Order comparison</h3><p>{selected.generatedFromPo ? 'Purchase order and generated job card' : 'Purchase order vs. job order'}</p></div><span className="auto-tag"><span>✳</span> AUTO-CHECKED</span></div>
              <div className="line-comparisons">
                {orderLineItems(selected).map((line, index) => {
                  const lineId = line.lineId || `${selected.id}-line-${index + 1}`;
                  return <section className="line-comparison" key={lineId}>
                  <div className="line-comparison-heading"><b>Line {index + 1}: {line.po.description || 'Product details'}</b><span>{[line.po.quantity ? `Qty ${line.po.quantity}` : '', line.po.requestedDelivery ? `Due ${line.po.requestedDelivery}` : ''].filter(Boolean).join(' · ')}</span>{line.artwork && storedDocumentUrls[`artwork-${lineId}`] && <a href={storedDocumentUrls[`artwork-${lineId}`]} target="_blank" rel="noreferrer">Open this line's artwork</a>}</div>
                  <div className="compare-table"><div className="compare-header"><span>DETAIL</span><span>PURCHASE ORDER</span><span>JOB CARD</span></div>
                    {(isAdmin ? productFields : productFields.filter(([key]) => !['rate', 'amount'].includes(key))).map(([key, label]) => {
                      const poValue = line.po[key] || '';
                      const internal = key === 'size' && line.po.dimensionType === 'internal';
                      const financialOnly = ['rate', 'amount'].includes(key);
                      const jobValue = financialOnly ? '—' : (line.job[key] || '');
                      const mismatch = !financialOnly && !internal && Boolean(poValue && jobValue && normalizeValue(poValue) !== normalizeValue(jobValue));
                      return <div className={mismatch ? 'compare-row mismatch' : 'compare-row'} key={key}><b>{label}</b><span>{poValue || '—'}{internal && poValue ? ' (internal)' : ''}</span><span>{jobValue || '—'}{mismatch && <em>Mismatch</em>}</span></div>;
                    })}
                  </div>
                  {jobProductionFields.some(([key]) => line.job[key] && (isAdmin || key !== 'currentPrice')) && <div className="job-production-summary">{jobProductionFields.filter(([key]) => line.job[key] && (isAdmin || key !== 'currentPrice')).map(([key, label]) => <div key={key} className={dimensionConflict(line).production && ['boxLength','boxWidth'].includes(key) ? 'dimension-invalid' : ''}><span>{label}</span><b>{line.job[key]}</b></div>)}</div>}
                  {(dimensionConflict(line).production || dimensionConflict(line).po) && <p className="dimension-error" role="alert">Length must be greater than or equal to width. Correct the dimensions before continuing.</p>}
                  {line.additionalDescriptionEnabled && line.additionalDescription?.trim() && <div className="line-additional-description"><b>Last-minute description · {line.additionalDescriptionBy === 'supplier' ? 'Supplier' : 'Customer'}</b><p>{line.additionalDescription}</p></div>}
                </section>;
                })}
              </div>
              {isAdmin && <div className="order-totals">
                <div><span>Payment terms</span><b>{selected.paymentTermsText || (selected.paymentDays ? `${selected.paymentDays} days` : '—')}</b></div>
                <div><span>Total value</span><b>{selected.totalValue || '—'}</b></div>
                <div><span>Tax</span><b>{selected.tax || '—'}</b></div>
                <div><span>Supplier TRN</span><b>{selected.supplierTrn || '—'}</b></div>
                <div className="net-total"><span>Net total</span><b>{selected.netTotal || '—'}</b></div>
              </div>}
              {selected.jobOrderDetails && Object.values(selected.jobOrderDetails).some(Boolean) && <section className="job-header-summary"><h3>Job card information</h3><div>{jobHeaderFields.filter(([key]) => selected.jobOrderDetails[key]).map(([key, label]) => <div key={key}><span>{label}</span><b>{selected.jobOrderDetails[key]}</b></div>)}</div></section>}
              <div className="order-contact-summary"><div><span>Delivery address</span><b>{selected.deliveryAddress || '—'}</b></div><div><span>Salesperson</span><b>{selected.salesperson || '—'}</b></div></div>
              {isAdmin ? <div className="source-note"><span>▧</span><div><b>Order source</b><small>{selected.attachments?.po || selected.attachments?.job ? `PO: ${selected.attachments?.po?.name || 'not attached'} · Job card: ${selected.attachments?.job?.name || 'not attached'}` : 'No source files attached'}</small></div>
                <div className="source-file-links">{selected.attachments?.po && storedDocumentUrls.po && <a href={storedDocumentUrls.po} target="_blank" rel="noreferrer">Open PO</a>}{selected.attachments?.job && storedDocumentUrls.job && <a href={storedDocumentUrls.job} target="_blank" rel="noreferrer">Open job card</a>}{selected.attachments?.artwork && storedDocumentUrls.artwork && <a href={storedDocumentUrls.artwork} target="_blank" rel="noreferrer">Open artwork</a>}</div>
              </div> : <p className="private-source-note">{canModerate ? 'Original files are private to administrators.' : 'Original files and payment details are private to administrators and moderators.'}</p>}
              {selected.decision?.action === 'return' && selected.decision.reason && <p className="review-reasons"><b>Returned for correction:</b> {selected.decision.reason}</p>}
              <div className="detail-bottom">
                <div className="reviewer"><div className="avatar reviewer-avatar">{(teamUser?.name || 'U').slice(0,2).toUpperCase()}</div><span><b>{teamUser?.name}</b><small>{roleLabel(teamUser?.role)}</small></span></div>
                <div className="review-actions" aria-label="Job card actions">
                  {canEdit && ['Needs review','Returned','Generated'].includes(selected.status) && <button className="return-button" onClick={() => setReviewGenerated(true)}>Edit job card</button>}
                  {canModerate && ['Needs review','Generated'].includes(selected.status) && <>
                    <button className="approve-button" disabled={mutationBusy || !selectedReady || selectedChecks.length>0} title={selectedChecks.length ? 'Complete the required checks before approval.' : undefined} onClick={() => { setDecisionError(''); setDecision({ id: selected.id, revision: selected.revision, action: 'approve' }); }}>Approve order</button>
                  </>}
                  {isAdmin && ['Approved','In production'].includes(selected.status) && <button className="approve-button" disabled={mutationBusy} onClick={() => saveReviewedOrder({ ...selected, status: selected.status === 'Approved' ? 'In production' : 'Completed' }).catch(error => setSyncError(error.message))}>{selected.status === 'Approved' ? 'Start production' : 'Mark completed'}</button>}
                  <span className={'order-state-label' + (selected.status === 'Needs review' ? ' is-review' : '')}>{selected.status}</span>
                </div>
              </div>
              {selected.status!=='Completed' && isAdmin && <details key={selected.id + ':' + selected.status} className="other-order-actions">
                <summary>Other order actions</summary>
                <div className="other-order-actions-buttons">
                  {isAdmin && (selected.status === 'Deleted' ? <button className="return-button" disabled={mutationBusy} onClick={() => manageSelectedOrder('restore')}>Restore order</button> : <>
                    {selected.status !== 'Completed' && <button className="return-button" disabled={mutationBusy} onClick={() => manageSelectedOrder(selected.status === 'On hold' ? 'resume' : 'hold')}>{selected.status === 'On hold' ? 'Resume order' : 'Put on hold'}</button>}
                    <HoldToConfirm className="delete-order-button" label="Delete order" disabled={mutationBusy} onConfirm={() => manageSelectedOrder('delete')} />
                  </>)}
                </div>
              </details>}
            </section> : <section className="panel empty-workspace"><h2>No matching orders</h2><p>Choose another status or search term to see orders.</p></section>}
          </div>)}
          <footer className="page-footer"><span>PURE PACK BOXES <b>·</b> ORDER CONTROL</span></footer>
        </section>
        {printPreviewId && selected?.id === printPreviewId && <JobPrintPreview order={selected} lines={orderLineItems(selected)} onClose={()=>setPrintPreviewId('')}
          onPrint={()=>{setPrintPreviewId('');requestAnimationFrame(printJobCard);}} />}
        {isAdmin && isTeamAdminOpen && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setIsTeamAdminOpen(false); }}>
          <div className="order-modal team-admin-modal" role="dialog" aria-modal="true" aria-labelledby="team-admin-title">
            <div className="modal-heading"><div><span className="eyebrow">WORKSPACE ACCESS</span><h2 id="team-admin-title">Employee accounts</h2><p>Each employee signs in with their own account.</p></div><button className="modal-close" type="button" onClick={() => setIsTeamAdminOpen(false)} aria-label="Close">×</button></div>
            {teamAdminError && <p className="auth-error" role="alert">{teamAdminError}</p>}
            <div className="team-member-list">{teamMembers.map(member => <div className="team-member-row" key={member.id}>
              <div className="avatar">{member.name.slice(0,2).toUpperCase()}</div><div><b>{member.name}</b><small>{member.username || member.name}</small></div>
              <span className="team-role">{roleLabel(member.role)}</span>{!member.active && <span className="member-inactive">Disabled</span>}
              {member.id !== teamUser.id && member.role !== 'admin' && <>
                <button type="button" className="return-button" disabled={teamAdminBusy} onClick={() => { setTeamAdminError(''); setAccountAction({ member, action: 'role' }); }}>Change role</button>
                <button type="button" className="return-button" disabled={teamAdminBusy} onClick={() => { setTeamAdminError(''); setAccountAction({ member, action: 'reset' }); }}>Reset password</button>
                {member.active ? <HoldToConfirm name={member.name} disabled={teamAdminBusy} onConfirm={() => setMemberActive(member, false)} /> :
                  <button type="button" className="return-button" disabled={teamAdminBusy} onClick={() => setMemberActive(member, true)}>Enable</button>}
              </>}
            </div>)}</div>
            {accountAction ? <form className="team-create-form" onSubmit={changeEmployee}>
              <h3>{accountAction.action === 'reset' ? 'Reset password for' : 'Change role for'} {accountAction.member.name}</h3>
              {accountAction.action === 'reset' && <label>New password<input name="password" type="password" minLength={12} required autoComplete="new-password" /></label>}
              {accountAction.action === 'role' && <label>Role<select name="role" defaultValue={accountAction.member.role}><option value="sales">Salesperson</option><option value="moderator">Moderator</option></select></label>}
              <label>Your administrator password<input name="currentPassword" type="password" minLength={12} required autoComplete="current-password" /></label>
              <div className="team-account-actions"><button className="return-button" type="button" disabled={teamAdminBusy} onClick={() => { setAccountAction(null); setTeamAdminError(''); }}>Cancel</button>
                <button className="primary-button" type="submit" disabled={teamAdminBusy}>Confirm change</button></div>
            </form> : <form className="team-create-form" onSubmit={handleCreateEmployee}>
              <h3>Add an employee</h3>
              <label>Full name<input name="name" required maxLength={100} placeholder="Employee name" /></label>
              <label>Username (optional)<input name="username" maxLength={100} placeholder="Defaults to full name" /></label>
              <label>Initial password<input name="password" type="password" minLength={12} autoComplete="new-password" required placeholder="At least 12 characters" /></label>
              <label>Role<select name="role" defaultValue="sales"><option value="sales">Salesperson</option><option value="moderator">Moderator</option></select></label>
              {teamAdminError && <p className="auth-error" role="alert">{teamAdminError}</p>}
              <button className="primary-button" type="submit" disabled={teamAdminBusy}>{teamAdminBusy ? 'Creating…' : 'Create employee account'}</button>
            </form>}
            <form className="team-create-form client-attribution-form" onSubmit={saveClientIntroducer}>
              <h3>Client attribution</h3>
              <label>Client<select required value={attributionClientId} onChange={event=>{
                const id=event.target.value;setAttributionClientId(id);
                setAttributionUserId(teamClients.find(item=>item.id===id)?.introducedById || '');
              }}><option value="">Select a client</option>
                {teamClients.map(client=><option key={client.id} value={client.id}>{client.name}</option>)}
              </select></label>
              <label>Added by<select value={attributionUserId} disabled={!attributionClientId} onChange={event=>setAttributionUserId(event.target.value)}>
                <option value="">Not recorded</option>{teamMembers.map(member=><option key={member.id} value={member.id}>{member.name}</option>)}
              </select></label>
              <button className="primary-button" type="submit" disabled={!attributionClientId || teamAdminBusy}>Save attribution</button>
            </form>
          </div>
        </div>}
        {passwordDialog}
        {canEdit && manualDraft && <GeneratedJobReview key={manualDraft.id} order={manualDraft} allowFinance={isAdmin} onClose={() => setManualDraft(null)} onSave={saveManualOrder} />}
        {canEdit && selected && reviewGenerated && <GeneratedJobReview key={selected.id} order={{ ...selected, lineItems: orderLineItems(selected), jobOrderDetails: { customerName: selected.customer || '', deliveryDate: selected.due || '', ...selected.jobOrderDetails } }} allowFinance={isAdmin} onClose={() => setReviewGenerated(false)} onSave={async updated => {
          await saveReviewedOrder(updated);
          setReviewGenerated(false);
        }} />}
        {orderAction && isAdmin && <OrderActionDialog action={orderAction} busy={mutationBusy} error={orderActionError}
          onCancel={()=>{if (!mutationBusy) setOrderAction(null);}} onConfirm={confirmOrderAction} />}
        {decision && canModerate && <div className="modal-backdrop">
          <form className="order-modal decision-dialog" role="dialog" aria-modal="true" aria-labelledby="decision-title" onSubmit={submitDecision}>
            <div className="modal-heading"><div><h2 id="decision-title">{decision.action === 'approve' ? 'Approve job order?' : 'Return job order'}</h2><p>{decision.action === 'approve' ? 'This moves the job into the approved queue.' : 'Tell the salesperson what needs to be corrected.'}</p></div><button type="button" className="modal-close" aria-label="Close" disabled={mutationBusy} onClick={() => setDecision(null)}>×</button></div>
            {decision.action === 'return' && <label>Reason for return<input name="reason" required autoFocus maxLength={300} placeholder="e.g. Confirm the outside dimensions" /></label>}
            {decisionError && <p role="alert" className="auth-error">{decisionError}</p>}
            <div className="modal-actions"><button type="button" className="return-button" disabled={mutationBusy} onClick={() => setDecision(null)}>Cancel</button><button className="approve-button" type="submit" disabled={mutationBusy}>{mutationBusy ? 'Saving…' : decision.action === 'approve' ? 'Confirm approval' : 'Return to salesperson'}</button></div>
          </form>
        </div>}
      </main>
    </div>
  );
}



