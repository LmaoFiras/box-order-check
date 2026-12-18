import React, { useEffect, useState } from 'react';
import { aiRequest } from './aiClient.mjs';

export default function AiReading({ enabled, setEnabled, canConfigure = false }) {
  const [configured, setConfigured] = useState(false);
  const [key, setKey] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    aiRequest('status').then(s => setConfigured(s.configured)).catch(() => setMessage('AI service is unavailable.'));
  }, []);
  async function configure() {
    try {
      await aiRequest('config', { apiKey: key });
      setKey(''); setConfigured(true); setMessage('AI key configured for this server session.');
    } catch (error) { setMessage(error.message); }
  }
  return <section className="upload-card">
    <label><input type="checkbox" checked={enabled} disabled={!configured && !canConfigure} onChange={e => setEnabled(e.target.checked)} /> Use OpenAI to read this PO</label>
    <p>When enabled, the uploaded PO is sent to OpenAI and API charges may apply.</p>
    {!configured && canConfigure && <div><input type="password" aria-label="OpenAI API key" placeholder="OpenAI API key" value={key} onChange={e => setKey(e.target.value)} />
      <button type="button" onClick={configure} disabled={!key.trim()}>Configure key</button></div>}
    {!configured && !canConfigure && <small>AI reading has not been configured by an administrator. Standard local extraction remains available.</small>}
    {message && <small role="status">{message}</small>}
  </section>;
}
