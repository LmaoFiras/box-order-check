import React from 'react';
import './intake-feedback.css';

const methodLabels = new Map([
  ['PDF text', 'PDF text'],
  ['Spreadsheet', 'Spreadsheet'],
  ['Scanned PDF (OCR)', 'Scanned PDF · OCR'],
  ['Image scan (OCR)', 'Image scan · OCR'],
  ['Mixed PDF (text + OCR)', 'PDF text and OCR'],
  ['PDF text + OCR', 'PDF text and OCR'],
  ['OpenAI', 'Optional AI reader'],
  ['OpenAI document reading', 'Optional AI reader'],
  ['Manual', 'Manual entry']
]);

const errorCopy = {
  duplicate: {
    title: 'This PO is already in Pure Pack Boxes.',
    body: 'Search the order desk by PO number and open the existing job cards rather than importing it again.',
    check: true
  },
  access: {
    title: 'This PO could not be saved by this account.',
    body: 'Check that you are still signed in. If the account or client assignment is the issue, ask the administrator to check it.'
  },
  'file-size': {
    title: 'This file is too large.',
    body: 'Try a smaller copy, or export the original as a PDF with selectable text. Before entering details manually, make sure you include all order lines.',
    retry: true, manual: true
  },
  'too-many-pages': {
    title: 'This PDF has too many pages to read in one import.',
    body: 'Try a shorter copy that still includes all order lines, or enter the details manually.',
    retry: true, manual: true
  },
  cancelled: {
    title: 'Import cancelled.',
    body: 'You can choose the same file again, choose a different file, or enter the details manually.',
    retry: true, manual: true
  },
  format: {
    title: 'This file format could not be imported.',
    body: 'Use a PDF, a JPG or PNG scan, or an XLSX, XLSM or CSV file.',
    retry: true, manual: true
  },
  locked: {
    title: 'Pure Pack Boxes could not open this protected document.',
    body: 'If you have permission, save an unlocked copy and choose it instead.',
    retry: true, manual: true
  },
  unreadable: {
    title: 'Pure Pack Boxes could not read this PO.',
    body: 'Try the original PDF or a clear, straight scan. You can also enter the order details yourself.',
    retry: true, manual: true
  },
  'unconfirmed-save': {
    title: 'Pure Pack Boxes could not confirm the import.',
    body: 'Check the order desk first. The server may have saved the job cards before the connection dropped.',
    check: true
  },
  rejected: {
    title: 'The server did not accept this import.',
    body: 'Ask the administrator to check the workspace or source file before trying again. Check the order desk first if you are unsure whether it was saved.',
    check: true
  },
  optionalAI: {
    title: 'The optional AI reader could not process this file.',
    body: 'Ask an administrator to check AI document reading in Settings. Local reading remains available.',
    retry: true, manual: true
  }
};

/** Maps errors to safe, fixed copy. Do not send backend messages or PDF content to the component. */
export function intakeErrorKind(error, stage = 'reading', { optionalAI = false } = {}) {
  const message = typeof error?.message === 'string' ? error.message : '';
  const status = Number(error?.status) || 0;
  const code = typeof error?.code === 'string' ? error.code.toLowerCase().replaceAll('_','-') : '';
  if (error?.name === 'AbortError' || code === 'cancelled' || code === 'aborted' || /import cancelled/i.test(message)) return 'cancelled';
  if (code === 'too-many-pages' || /too many pages|page limit|(?:pdf|files?) (?:must not exceed|has more than) [0-9]+ pages/i.test(message)) return 'too-many-pages';
  if (code === 'file-size') return 'file-size';
  if (code === 'unconfirmed-save') return 'unconfirmed-save';
  if (status === 401 || status === 403 || /cannot be assigned|assign this client|access denied/.test(message.toLowerCase())) return 'access';
  if (/already (?:exists|in boxline)|duplicate (?:purchase order|job|order)/i.test(message)) return 'duplicate';
  if (status === 413 || /too large|smaller than \d+ (?:mib|mb)|size limit|empty file/i.test(message)) return 'file-size';
  if (/passwordexception|encrypt|password|protected document/i.test((error?.name || '') + ' ' + message)) return 'locked';
  if (/format|file type|choose a pdf|file details are invalid|unsupported/i.test(message)) return 'format';
  if (stage === 'saving') return status >= 400 && status < 500 ? 'rejected' : 'unconfirmed-save';
  return optionalAI ? 'optionalAI' : 'unreadable';
}

const stageCopy = {
  reading: ['Reading the purchase order', 'Pure Pack Boxes is looking for the order details and product lines.'],
  ocr: ['Reading the scan', 'Pure Pack Boxes is recognising text from the page images. Scans can take longer than text PDFs.'],
  saving: ['Saving job cards', 'Pure Pack Boxes is recording the order and its job cards in the shared workspace.']
};
const steps = ['Read', 'Prepare cards', 'Save'];

function Actions({ children }) {
  return <div className="intake-feedback-actions">{children}</div>;
}

export default function IntakeFeedback({ stage = 'idle', percent, errorKind, summary, guideId, onRetry, onManual, onOpen, onDismiss, onCheckOrders, onCancel }) {
  if (stage === 'success') {
    const count = Number.isSafeInteger(summary?.cardCount) && summary.cardCount > 0 ? summary.cardCount : 0;
    if (!count) return null;
    const held = Number.isSafeInteger(summary.reviewCount) ? Math.min(count, Math.max(0, summary.reviewCount)) : null;
    const method = methodLabels.get(summary.method) || 'Document reader';
    return <section className="intake-feedback intake-feedback-success" aria-label="Import results">
      <div className="intake-feedback-content" role="status">
        <h3>{count === 1 ? '1 job card saved' : `${count} job cards saved`}</h3>
        <p>Read with: <strong>{method}</strong>. {held === count
          ? 'Check the details before sending for approval.'
          : held === null
            ? 'Open the cards to check their details and status.'
            : held === 0
              ? 'Open the cards to check their status.'
              : `${held} ${held === 1 ? 'card still needs' : 'cards still need'} review.`}</p>
      </div>
      {(onOpen || onDismiss) && <Actions>
        {onOpen && <button type="button" className="intake-feedback-main" onClick={onOpen}>{count === 1 ? 'Review imported card' : 'Review imported cards'}</button>}
        {onDismiss && <button type="button" onClick={onDismiss} aria-label="Dismiss import results">Dismiss</button>}
      </Actions>}
    </section>;
  }

  if (stage === 'error') {
    const kind = errorKind === 'size' ? 'file-size' : errorKind === 'saving' ? 'unconfirmed-save' : errorKind;
    const copy = Object.hasOwn(errorCopy, kind) ? errorCopy[kind] : errorCopy.unreadable;
    const cancelled = kind === 'cancelled';
    return <section className={cancelled ? "intake-feedback" : "intake-feedback intake-feedback-error"} aria-label={cancelled ? 'Import cancelled' : 'Import problem'}>
      <div className="intake-feedback-content" role={cancelled ? 'status' : 'alert'}>
        <h3>{copy.title}</h3>
        <p>{copy.body}</p>
      </div>
      <Actions>
        {copy.check && onCheckOrders && <button type="button" className="intake-feedback-main" onClick={onCheckOrders}>Check order desk</button>}
        {copy.retry && onRetry && <button type="button" className="intake-feedback-main" onClick={onRetry}>{cancelled ? 'Choose a file' : 'Choose another file'}</button>}
        {copy.manual && onManual && <button type="button" onClick={onManual}>Enter details manually</button>}
      </Actions>
    </section>;
  }

  if (Object.hasOwn(stageCopy, stage)) {
    const [title, body] = stageCopy[stage];
    const activeSteps = stage === 'saving' ? 2 : 0;
    const ocrPercent = stage === 'ocr' && typeof percent === 'number' && Number.isFinite(percent)
      ? Math.round(Math.min(100, Math.max(0, percent))) : null;
    return <section className="intake-feedback intake-feedback-busy" aria-label="Import progress">
      <div className="intake-feedback-content" role="status"><h3>{title}</h3><p>{body}</p></div>
      <ol className="intake-feedback-steps">
        {steps.map((step, index) => <li key={step} aria-current={index === activeSteps ? 'step' : undefined} data-stage={index === activeSteps ? 'current' : index < activeSteps ? 'done' : 'next'}><span aria-hidden="true">{index < activeSteps ? '✓' : index + 1}</span>{step}</li>)}
      </ol>
      {ocrPercent !== null && <div className="intake-feedback-meter">
        <progress max="100" value={ocrPercent} aria-label="Text recognition on current page" />
        <span aria-hidden="true">{ocrPercent}%</span>
      </div>}
      {stage !== 'saving' && onCancel && <Actions><button type="button" onClick={onCancel}>Cancel import</button></Actions>}
    </section>;
  }

  return <aside className="intake-feedback intake-feedback-guide" id={guideId} aria-label="Purchase order upload guide">
    <div className="intake-feedback-content">
      <h3>For a better import</h3>
        <p>Choose one file under 20 MB. A PDF with selectable text is fastest; a clear JPG or PNG scan, XLSX, XLSM or CSV also works.</p>
    </div>
    {onManual && <Actions><button type="button" onClick={onManual}>Enter PO details manually</button></Actions>}
  </aside>;
}
