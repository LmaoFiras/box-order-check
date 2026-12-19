import React, { useEffect, useState } from 'react';
import { aiRequest } from './aiClient.mjs';

export default function AiReading() {
  const [settings, setSettings] = useState(null);
  const [key, setKey] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    aiRequest('status').then(value => { if (active) setSettings(value); })
      .catch(() => { if (active) setMessage('AI settings are unavailable.'); });
    return () => { active = false; };
  }, []);

  async function update(values) {
    setBusy(true);
    setMessage('');
    try {
      const result = await aiRequest('config', values);
      setSettings(result);
      setKey('');
      setMessage('AI reading settings saved for the workspace.');
    } catch (error) {
      setMessage(error.message || 'AI settings could not be saved.');
    } finally { setBusy(false); }
  }

  return <details className="ai-settings">
    <summary>AI document reading</summary>
    <p>Workspace setting for administrators. When enabled, new POs from administrators and salespeople are sent to OpenAI for reading. API charges apply to the configured key.</p>
    <p>The setting applies to everyone in this workspace. Local reading remains available if AI fails.</p>
    {settings && <>
      <p>{settings.configured ? 'API key configured' : 'API key not configured'}</p>
      <label className="ai-settings-key">OpenAI API key
        <input type="password" autoComplete="off" value={key} onChange={event=>setKey(event.target.value)} placeholder={settings.configured ? 'Replace key' : 'Enter key'} />
      </label>
      <button type="button" className="return-button" disabled={busy || !key.trim()} onClick={()=>update({apiKey:key})}>Save key</button>
      <label className="ai-settings-toggle">
        <input type="checkbox" checked={settings.enabled} disabled={busy || !settings.configured}
          onChange={event=>update({enabled:event.target.checked})} /> Enable AI reading for new POs
      </label>
    </>}
    {message && <p role="status">{message}</p>}
  </details>;
}
