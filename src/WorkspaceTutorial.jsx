import React, { useEffect, useRef, useState } from 'react';
import { teamApi } from './teamClient.js';
import { tutorialSteps, tutorialVersion } from './tutorial.mjs';
import AiReading from './AiReading.jsx';
import './workspace-tutorial.css';

export default function WorkspaceTutorial({ user, mobile, onChangePassword, openSettingsRequest=0 }) {
  const storageKey = `boxline-tutorial-${user.id}-v${tutorialVersion}`;
  const [mode, setMode] = useState(() => {
    if (user.tutorialVersion >= tutorialVersion) return null;
    try { if (localStorage.getItem(storageKey)) return null; } catch {}
    return 'tutorial';
  });
  const [step, setStep] = useState(0);
  const dialog = useRef(null);
  const heading = useRef(null);
  const settings = useRef(null);
  const steps = tutorialSteps(user.role, mobile);
  const index = Math.min(step, steps.length - 1);
  const [title, description] = steps[index];
  const isTour = mode === 'tutorial';
  const last = index === steps.length - 1;
  const saved = useRef(user.tutorialVersion >= tutorialVersion);
  const lastSettingsRequest=useRef(openSettingsRequest);
  useEffect(()=>{
    if (openSettingsRequest!==lastSettingsRequest.current) {
      lastSettingsRequest.current=openSettingsRequest;
      if (openSettingsRequest) setMode('settings');
    }
  },[openSettingsRequest]);

  function remember() {
    try { localStorage.setItem(storageKey, '1'); } catch {}
    if (!saved.current) {
      void teamApi.dismissTutorial().then(() => { saved.current = true; }).catch(() => {
        // Keep the local dismissal even if the shared workspace is offline.
      });
    }
  }

  useEffect(() => {
    const modal = dialog.current;
    if (!mode || !modal) return;
    if (!modal.open) modal.showModal();
    heading.current?.focus();
  }, [mode, index]);

  function close() {
    if (isTour) remember();
    dialog.current?.close();
    setMode(null);
    settings.current?.focus();
  }

  return <>
    <button type="button" ref={settings} className={mobile ? 'return-button tutorial-mobile-settings' : 'nav-item'} onClick={() => setMode('settings')}>
      {!mobile && <span className="icon" aria-hidden="true">⚙</span>}Settings
    </button>
    {mode && <dialog ref={dialog} className="workspace-tutorial" aria-labelledby="workspace-tutorial-title"
      onCancel={event => { event.preventDefault(); close(); }}>
      {isTour ? <>
        <header className="tutorial-header">
          <span className="tutorial-kicker">PURE PACK BOXES QUICK TOUR</span>
          <span className="tutorial-count">Step {index + 1} of {steps.length}</span>
        </header>
        <div className="tutorial-progress" aria-hidden="true">{steps.map((item, i) => <i key={item[0]} data-done={i <= index} />)}</div>
        <div className="tutorial-body">
          <h2 id="workspace-tutorial-title" ref={heading} tabIndex={-1}>{title}</h2>
          <p>{description}</p>
        </div>
        <footer className="tutorial-footer">
          <button className="return-button" type="button" onClick={close}>Skip tutorial</button>
          <div className="tutorial-nav">
            {index > 0 && <button className="return-button" type="button" onClick={() => setStep(index - 1)}>Back</button>}
            <button className="primary-button" type="button" onClick={last ? close : () => setStep(index + 1)}>{last ? 'Finish' : 'Next'}</button>
          </div>
        </footer>
      </> : <>
        <div className="tutorial-body tutorial-settings-body">
          <h2 id="workspace-tutorial-title" ref={heading} tabIndex={-1}>Settings</h2>
          <div className="settings-section-heading"><h3>Getting started</h3>
            <button type="button" className="primary-button" onClick={() => { setStep(0); setMode('tutorial'); }}>Start tutorial</button>
          </div>
          <p>Take the Pure Pack Boxes tutorial again whenever you need a refresher.</p>
          <div className="settings-password"><button type="button" className="return-button" onClick={() => { close(); onChangePassword(); }}>Change password</button></div>
          {user.role === 'admin' && <AiReading />}
        </div>
        <footer className="tutorial-footer">
          <button type="button" className="return-button" onClick={close}>Close settings</button>
        </footer>
      </>}
    </dialog>}
  </>;
}
