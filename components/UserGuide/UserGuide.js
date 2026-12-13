import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import { findGuide } from './guideContent';

const SEEN_PREFIX = 'cafeqr_guide_seen';

function seenKey(userKey, guideId) {
  return `${SEEN_PREFIX}:${userKey || 'anon'}:${guideId}`;
}

function readSeen(key) {
  try { return window.localStorage.getItem(key) === '1'; } catch { return false; }
}

function writeSeen(key) {
  try { window.localStorage.setItem(key, '1'); } catch { /* storage unavailable */ }
}

/**
 * First-time user guide. Renders nothing unless the organisation has switched
 * "First-Time User Guide" on in Configuration (config.userGuideEnabled).
 * Opens automatically the first time a user visits a screen; the ? button reopens it.
 */
export default function UserGuide({ enabled, userKey, pageTitle }) {
  const router = useRouter();
  const guide = useMemo(() => findGuide(router.pathname, pageTitle), [router.pathname, pageTitle]);
  const key = seenKey(userKey, guide.id === 'generic' ? router.pathname : guide.id);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [dontShow, setDontShow] = useState(true);

  // Auto-open once per user per screen.
  useEffect(() => {
    if (!enabled) { setOpen(false); return; }
    setStep(0);
    setOpen(!readSeen(key));
  }, [enabled, key]);

  const close = useCallback(() => {
    if (dontShow) writeSeen(key);
    setOpen(false);
  }, [dontShow, key]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!enabled) return null;

  const total = guide.steps.length;
  const current = guide.steps[Math.min(step, total - 1)];
  const last = step >= total - 1;

  return (
    <>
      <button
        type="button"
        aria-label="Open screen guide"
        title="Screen guide"
        onClick={() => { setStep(0); setOpen(true); }}
        style={{
          position: 'fixed', right: 18, bottom: 18, zIndex: 900, width: 40, height: 40,
          borderRadius: '50%', border: 'none', background: '#ea580c', color: '#fff',
          fontWeight: 700, fontSize: 18, cursor: 'pointer', boxShadow: '0 4px 14px rgba(0,0,0,.25)',
        }}
      >?</button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-guide-title"
          onClick={(e) => { if (e.target === e.currentTarget) close(); }}
          style={{
            position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15,23,42,.55)',
            display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
          }}
        >
          <div style={{ background: '#fff', borderRadius: 14, width: '100%', maxWidth: 440, padding: 24, boxShadow: '0 20px 50px rgba(0,0,0,.3)' }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: '#ea580c', letterSpacing: '.04em', textTransform: 'uppercase' }}>
              {guide.title} guide · Step {step + 1} of {total}
            </div>
            <h2 id="user-guide-title" style={{ margin: '8px 0 6px', fontSize: 20, color: '#0f172a' }}>{current.heading}</h2>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.55, color: '#334155' }}>{current.body}</p>

            <div style={{ display: 'flex', gap: 6, margin: '18px 0 14px' }} aria-hidden="true">
              {guide.steps.map((_, i) => (
                <span key={i} style={{ flex: 1, height: 4, borderRadius: 2, background: i <= step ? '#ea580c' : '#e2e8f0' }} />
              ))}
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#64748b', marginBottom: 16 }}>
              <input type="checkbox" checked={dontShow} onChange={(e) => setDontShow(e.target.checked)} />
              Don&apos;t open this guide automatically again
            </label>

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <button type="button" onClick={close} style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: 14 }}>
                Skip
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                {step > 0 && (
                  <button type="button" onClick={() => setStep(step - 1)}
                    style={{ padding: '8px 16px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}>
                    Back
                  </button>
                )}
                <button type="button" onClick={() => (last ? close() : setStep(step + 1))}
                  style={{ padding: '8px 18px', borderRadius: 8, border: 'none', background: '#ea580c', color: '#fff', fontWeight: 600, cursor: 'pointer' }}>
                  {last ? 'Done' : 'Next'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
