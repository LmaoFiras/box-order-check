import React, { useEffect, useState } from 'react';
import { teamApi } from './teamClient.js';

export default function ClientsPage({ onOpenOrder, onReorder, isAdmin = false, initialClientId='' }) {
  const [clients, setClients] = useState(null);
  const [selected, setSelected] = useState(initialClientId);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    teamApi.clients().then(result => { if (active) setClients(result.clients || []); })
      .catch(err => { if (active) { setError(err.message); setClients([]); } });
    return () => { active = false; };
  }, []);
  const client = clients?.find(item => item.id === selected);
  async function save(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const result = await teamApi.updateClient(client.id, {revision:client.revision, ...draft});
      setClients(current => current.map(item => item.id === client.id ? result.client : item));
      setDraft(null);
    } catch (err) { setError(err.message || 'Could not save client details.'); }
    finally { setBusy(false); }
  }
  async function openAction(action, id) {
    setBusy(true); setError('');
    try { await action(id, client); }
    catch (err) { setError(err.message || 'Could not open this order.'); }
    finally { setBusy(false); }
  }
  return <section className="panel clients-page">
    {client ? <>
      <button type="button" className="return-button" onClick={() => { setSelected(''); setDraft(null); setError(''); }}>Back to clients</button>
      <h2>{client.name}</h2>
      {draft ? <form className="client-edit" onSubmit={save}>
        {['trn','contact','address'].map((key,i) => <label key={key}>{['Tax registration number','Contact','Address'][i]}
          <input value={draft[key]} maxLength={300} onChange={event => setDraft({...draft,[key]:event.target.value})} />
        </label>)}
        <div><button type="submit" className="primary-button" disabled={busy}>Save client</button> <button type="button" className="return-button" disabled={busy} onClick={() => {setDraft(null);setError('');}}>Cancel</button></div>
      </form> : <>
        <dl className="client-details"><dt>Tax registration number</dt><dd>{client.trn || '—'}</dd><dt>Contact</dt><dd>{client.contact || '—'}</dd><dt>Address</dt><dd>{client.address || '—'}</dd></dl>
        <button type="button" className="return-button" onClick={() => { setError(''); setDraft({trn:client.trn,contact:client.contact,address:client.address}); }}>Edit client details</button>
      </>}
      <h3>Purchase order history</h3>
      {client.orders.length ? <div className="client-history">{client.orders.map(order => <div key={order.id}>
        <span><b>{order.poNumber || order.id}</b><small>{order.poDate || 'Date not recorded'} · {order.status}</small></span>
        <button type="button" className="return-button" disabled={busy} onClick={() => openAction(onOpenOrder,order.id)}>Open order</button>
        <button type="button" className="return-button" disabled={busy} onClick={() => openAction(onReorder,order.id)}>Reorder</button>
      </div>)}</div> : <p>No orders recorded.</p>}
    </> : <>
      {clients === null ? <p>Loading clients…</p> : <div className="client-grid">{clients.map(item => <button type="button" key={item.id} onClick={() => {setSelected(item.id);setError('');}}>
        <b>{item.name}</b><small>{item.orders.length} {item.orders.length === 1 ? 'order' : 'orders'}</small>
        {isAdmin && <small className="client-introducer">Added by {item.introducedByName || 'not recorded'}</small>}
      </button>)}</div>}
      {clients?.length === 0 && !error && <p>No clients recorded yet.</p>}
    </>}
    {error && <p role="alert" className="auth-error">{error}</p>}
  </section>;
}
