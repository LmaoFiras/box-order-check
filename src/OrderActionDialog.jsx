import React, { useEffect, useRef } from 'react';

const copy = {
  hold: ['Put order on hold?', 'This order will be paused until an administrator resumes it.', 'Put on hold'],
  resume: ['Resume order?', 'The order will return to its previous status.', 'Resume order'],
  restore: ['Restore order?', 'The order will return to its previous status.', 'Restore order'],
  delete: ['Permanently delete order?', 'This job card will be removed from the workspace forever. This cannot be undone. Shared files and other job cards will be kept.', 'Delete permanently']
};

export default function OrderActionDialog({ action, busy, error, onCancel, onConfirm }) {
  const dialog = useRef(null);
  const cancel = useRef(null);
  useEffect(() => {
    const previous = document.activeElement;
    cancel.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  function onKeyDown(event) {
    if (event.key === 'Escape' && !busy) { event.preventDefault(); onCancel(); }
    if (event.key !== 'Tab') return;
    const buttons = [...(dialog.current?.querySelectorAll('button:not(:disabled)') || [])];
    if (!buttons.length) { event.preventDefault(); return; }
    if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons.at(-1).focus(); }
    else if (!event.shiftKey && document.activeElement === buttons.at(-1)) { event.preventDefault(); buttons[0].focus(); }
  }
  const [title, description, confirm] = copy[action.action];
  return <div className="modal-backdrop">
    <div ref={dialog} className="order-modal decision-dialog" role="alertdialog" aria-modal="true"
      aria-labelledby="order-action-title" aria-describedby="order-action-description" onKeyDown={onKeyDown}>
      <h2 id="order-action-title">{title}</h2>
      <p id="order-action-description">{description}</p>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button ref={cancel} type="button" className="return-button" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className={action.action === 'delete' ? 'delete-order-button' : 'approve-button'}
          disabled={busy} onClick={onConfirm}>{busy ? 'Saving…' : confirm}</button>
      </div>
    </div>
  </div>;
}
