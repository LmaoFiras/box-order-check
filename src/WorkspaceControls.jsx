import React, { useEffect, useState } from 'react';


export const roleLabel = role => ({ admin: 'Administrator', moderator: 'Moderator', sales: 'Salesperson' })[role] || 'Team member';
const themeKey = 'boxline-theme';
function storedTheme() {
  try {
    const current = window.localStorage.getItem(themeKey);
    if (current === 'light' || current === 'dark') return current;
  } catch {}
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
export function useTheme() {
  const [theme, setTheme] = useState(storedTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { window.localStorage.setItem(themeKey, theme); } catch {}
  }, [theme]);
  return [theme, () => setTheme(current => current === 'dark' ? 'light' : 'dark')];
}

export function ThemeToggle({ theme, toggleTheme }) {
  return <button type="button" className="theme-toggle theme-switch" role="switch" aria-checked={theme==='dark'} aria-label="Dark mode" onClick={toggleTheme}>
    <span className="theme-switch-track" aria-hidden="true"><span /></span><span>Dark mode</span>
  </button>;
}

export function useMobileMonitor() {
  const query = '(max-width: 760px), (max-width: 1024px) and (hover: none) and (pointer: coarse)';
  const [mobile, setMobile] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMobile(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return mobile;
}

const summaryCards = [
  ['total', 'Total orders', 'All orders across the team', '▤'],
  ['needsReview', 'Needs review', 'Awaiting an order decision', '⚑'],
  ['inProduction', 'In production', 'Work already started', '◷'],
  ['returned', 'Returned', 'Sent back for corrections', '↩'],
  ['completed', 'Completed', 'Finished orders', '✓']
];
export function TeamProgress({ progress, expanded = false, title = 'Team progress', onSelect, filter }) {
  const statuses = progress?.statuses || {};
  return <section className={'team-progress' + (expanded ? ' is-expanded' : '')} aria-label={title}>
    <div className="progress-heading"><div><h2>{title}</h2><p>Company totals. No client names, documents, or payment details.</p></div></div>
    <div className="stats">{summaryCards.slice(0, expanded ? summaryCards.length : 3).map(([key, label, detail, icon]) =>
      onSelect ? <button type="button" className={'stat-card stat-' + key} key={key} aria-label={'Show ' + label + (label.endsWith('orders') ? '' : ' orders')}
        aria-pressed={filter === (key==='total'?'All orders':label)} onClick={() => onSelect(key==='total'?'All orders':label)}>
        <span className="stat-label">{label}<span className="stat-icon" aria-hidden="true">{icon}</span></span>
        <strong>{typeof statuses[key] === 'number' ? statuses[key] : '—'}</strong><small>{detail}</small></button> :
      <div className={'stat-card stat-' + key} key={key}><div className="stat-label">{label}<span className="stat-icon" aria-hidden="true">{icon}</span></div><strong>{typeof statuses[key] === 'number' ? statuses[key] : '—'}</strong><small>{detail}</small></div>)}</div>
  </section>;
}
