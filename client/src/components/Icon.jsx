import React from 'react';

const paths = {
  link: <path d="M9 15l6-6m-5 0 3-3a4 4 0 0 1 6 6l-3 3m-2 0-3 3a4 4 0 1 1-6-6l3-3" />,
  add: <><circle cx="9" cy="8" r="3.5" /><path d="M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1m0-11h6m-3-3v6" /></>,
  next: <path d="m9 6 6 6-6 6" />,
  voice: <><path d="M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4" /></>,
  phone: <path d="M22 17v3a2 2 0 0 1-2.2 2 18 18 0 0 1-7.9-2.8 18 18 0 0 1-5.5-5.5A18 18 0 0 1 3.5 5.8 2 2 0 0 1 5.5 3h3a2 2 0 0 1 2 1.7l.5 2.9a2 2 0 0 1-.6 2.1L9.1 11a14 14 0 0 0 4.9 4.9l1.3-1.3a2 2 0 0 1 2.1-.6l2.9.5A2 2 0 0 1 22 17Z" />,
  hangup: <path d="M4 15v-2c0-.5.3-1 .7-1.3 4.2-3.6 10.4-3.6 14.6 0 .4.3.7.8.7 1.3v2a1 1 0 0 1-1.2 1l-2.9-.6a1 1 0 0 1-.8-1v-2.1a9 9 0 0 0-6.2 0v2.1a1 1 0 0 1-.8 1l-2.9.6A1 1 0 0 1 4 15Z" />,
  contacts: <><circle cx="9" cy="8" r="3" /><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m2-15a3 3 0 0 1 0 6m1 3a4 4 0 0 1 3 4v2" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="m10 3-.6 2.2-1.8 1-2.3-.6-2 3.4 1.6 1.7v2.2l-1.6 1.7 2 3.4 2.3-.6 1.8 1L10 21h4l.6-2.6 1.8-1 2.3.6 2-3.4-1.6-1.7v-2.2l1.6-1.7-2-3.4-2.3.6-1.8-1L14 3Z" /></>,
  arrow: <path d="M4 12h15m-6-6 6 6-6 6" />,
  outgoing: <path d="m6 18 12-12M8 6h10v10" />,
  incoming: <path d="M18 6 6 18m0-10v10h10" />,
  plus: <path d="M12 5v14M5 12h14" />,
  history: <><path d="M3 12a9 9 0 1 1 3 6.7M3 5v7h7" /><path d="M12 7v5l4 2" /></>,
  search: <><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 5 5" /></>,
  remove: <><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" /></>,
  mic: <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-3 0h6" /></>,
  micOff: <><path d="m3 3 18 18M9 9v3a3 3 0 0 0 5.1 2.1M9 6a3 3 0 0 1 6 0v3m4 1v2c0 1-.2 2-.6 2.8M5 10v2a7 7 0 0 0 11.3 5.5M12 19v3m-3 0h6" /></>,
  captions: <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M10 10H8.5a2 2 0 0 0 0 4H10m7-4h-1.5a2 2 0 0 0 0 4H17" /></>,
  speaker: <path d="M3 9h4l5-4v14l-5-4H3Zm13 0a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10" />,
  check: <path d="m5 12 4 4L19 6" />,
  chevron: <path d="m6 9 6 6 6-6" />,
  globe: <><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" /></>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 5v1" /></>
};

export function Icon({ name, size = 20, className }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

export function Brand() {
  return <span className="brand"><span className="brand-icon"><Icon name="voice" size={20} /></span>VoiceTranslate</span>;
}

export function Avatar({ name, className = '' }) {
  const initials = (name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map(part => [...part][0]?.toUpperCase()).join('') || '?';
  return <span className={'avatar ' + className} aria-hidden="true">{initials}</span>;
}

export function Wave() {
  return (
    <div aria-hidden="true" className="wave">
      <svg width="124" height="50" viewBox="0 0 124 50" stroke="currentColor" strokeWidth="4" strokeLinecap="round">
        <path d="M2 24v2M10 21v8M18 16v18M26 20v10M34 13v24M42 5v40M50 17v16M58 21v8M66 13v24M74 8v34M82 16v18M90 20v10M98 14v22M106 18v14M114 23v4M122 24v2" />
      </svg>
    </div>
  );
}
