import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { findGuide } from './guideContent';

const SEEN_PREFIX = 'cafeqr_guide_seen';
const CARD_W = 340;
const GAP = 14;      // space between the highlighted element and the popover
const PAD = 6;       // breathing room around the highlighted element
const EDGE = 12;     // minimum distance from the viewport edge
const MOBILE_MAX = 640; // below this width the dialog becomes a full-width sheet
const TOP_OFFSET = 72; // clears the app header when the dialog sits at the top of the screen

function seenKey(userKey, guideId) {
  return `${SEEN_PREFIX}:${userKey || 'anon'}:${guideId}`;
}

function readSeen(key) {
  try { return window.localStorage.getItem(key) === '1'; } catch { return false; }
}

function writeSeen(key) {
  try { window.localStorage.setItem(key, '1'); } catch { /* storage unavailable */ }
}

/** First visible element matching any selector in the (comma separated) list, or null. */
function findTarget(selector) {
  if (!selector || typeof document === 'undefined') return null;
  let nodes;
  try { nodes = document.querySelectorAll(selector); } catch { return null; }
  for (const el of nodes) {
    const r = el.getBoundingClientRect();
    // Skip anything off to the side (e.g. a slide-out cart drawer on phones); it can't be pointed at.
    const onScreenX = r.right > 24 && r.left < window.innerWidth - 24;
    if (r.width > 0 && r.height > 0 && onScreenX && !el.closest('.ug-card')) return el;
  }
  return null;
}

/** The part of the element that is on screen (a tall table is cut to the viewport). */
function readRect(el) {
  const r = el.getBoundingClientRect();
  const vw = window.innerWidth; const vh = window.innerHeight;
  const top = Math.max(r.top, 0); const left = Math.max(r.left, 0);
  const bottom = Math.min(r.bottom, vh); const right = Math.min(r.right, vw);
  return { top, left, width: Math.max(right - left, 1), height: Math.max(bottom - top, 1), tall: r.height > vh * 0.6 };
}

function sameRect(a, b) {
  if (!a || !b) return a === b;
  return Math.abs(a.top - b.top) < 1 && Math.abs(a.left - b.left) < 1
    && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;
}

/** Four dim panels around the highlighted area; the hole itself stays clickable. */
function blockerStyles(rect, vw, vh) {
  const t = Math.max(rect.top - PAD, 0); const l = Math.max(rect.left - PAD, 0);
  const b = Math.min(rect.top + rect.height + PAD, vh); const r = Math.min(rect.left + rect.width + PAD, vw);
  return [
    { top: 0, left: 0, width: vw, height: t },
    { top: b, left: 0, width: vw, height: Math.max(vh - b, 0) },
    { top: t, left: 0, width: l, height: Math.max(b - t, 0) },
    { top: t, left: r, width: Math.max(vw - r, 0), height: Math.max(b - t, 0) },
  ];
}

/**
 * Put the popover next to the target: below, above, right, then left, whichever fits.
 * Returns the popover position and where the arrow sits on the side facing the target.
 */
function placeCard(rect, cardW, cardH, vw, vh, mobile) {
  const t = rect.top - PAD; const l = rect.left - PAD;
  const w = rect.width + PAD * 2; const h = rect.height + PAD * 2;
  if (mobile) {
    // Phones: full-width sheet. Bottom of the screen by default (thumb reach); the top only if the
    // highlighted element is too low for that and there is room above it.
    const roomBelow = vh - (t + h) - GAP - EDGE;
    const roomAbove = t - GAP - TOP_OFFSET;
    const atTop = roomBelow < cardH && roomAbove >= cardH;
    return { side: 'inside', left: EDGE, top: atTop ? TOP_OFFSET : Math.max(EDGE, vh - cardH - EDGE), arrow: 0 };
  }
  const clampX = (x) => Math.max(EDGE, Math.min(x, vw - cardW - EDGE));
  const clampY = (y) => Math.max(EDGE, Math.min(y, vh - cardH - EDGE));
  const cx = l + w / 2; const cy = t + h / 2;

  const options = [
    { side: 'bottom', fits: t + h + GAP + cardH + EDGE <= vh, x: () => clampX(cx - cardW / 2), y: () => t + h + GAP },
    { side: 'top', fits: t - GAP - cardH - EDGE >= 0, x: () => clampX(cx - cardW / 2), y: () => t - GAP - cardH },
    { side: 'right', fits: l + w + GAP + cardW + EDGE <= vw, x: () => l + w + GAP, y: () => clampY(cy - cardH / 2) },
    { side: 'left', fits: l - GAP - cardW - EDGE >= 0, x: () => l - GAP - cardW, y: () => clampY(cy - cardH / 2) },
  ];
  // A big target (a long list or table) gets the dialog at the top of the screen, just under the
  // app header, so it never ends up below the fold however many rows there are.
  if (rect.tall) {
    const topY = Math.min(TOP_OFFSET, clampY(vh));
    const right = options.find((o) => o.side === 'right');
    const left = options.find((o) => o.side === 'left');
    if (right.fits) return { side: 'right', left: right.x(), top: topY, arrow: Math.max(22, Math.min(cy - topY, cardH - 22)) };
    if (left.fits) return { side: 'left', left: left.x(), top: topY, arrow: Math.max(22, Math.min(cy - topY, cardH - 22)) };
  }
  const pick = rect.tall ? null : options.find((o) => o.fits);
  if (!pick) {
    return { side: 'inside', left: clampX(cx - cardW / 2), top: Math.min(TOP_OFFSET, clampY(vh)), arrow: 0 };
  }
  const left = pick.x(); const top = pick.y();
  const horizontal = pick.side === 'top' || pick.side === 'bottom';
  const arrow = horizontal
    ? Math.max(22, Math.min(cx - left, cardW - 22))
    : Math.max(22, Math.min(cy - top, cardH - 22));
  return { side: pick.side, left, top, arrow };
}

/**
 * First-time user guide. Renders nothing unless the organisation has switched
 * "First-Time User Guide" on in Configuration (config.userGuideEnabled).
 *
 * Works as a guided tour: a step with a `target` selector dims the page, highlights
 * that element and floats the dialog beside it. A step without a target (or whose
 * target is not on screen) shows the dialog in the centre. The ? button reopens it.
 */
export default function UserGuide({ enabled, userKey, pageTitle }) {
  const router = useRouter();
  const [guide, setGuide] = useState(() => findGuide(router.pathname, pageTitle));
  const key = seenKey(userKey, guide.id === 'generic' ? router.pathname : guide.id);

  // A route can show different views (POS: order-type panel, then billing). Re-pick the guide when
  // the view changes, but only once the new one has been steady for two checks so a screen that is
  // still rendering doesn't flash the wrong guide.
  const pending = useRef({ id: null, count: 0 });
  useEffect(() => {
    const pick = () => {
      const next = findGuide(router.pathname, pageTitle);
      setGuide((cur) => {
        if (next.id === cur.id) { pending.current = { id: null, count: 0 }; return cur.title === next.title ? cur : next; }
        if (pending.current.id === next.id) pending.current.count += 1;
        else pending.current = { id: next.id, count: 1 };
        return pending.current.count >= 2 ? next : cur;
      });
    };
    pick();
    const id = window.setInterval(pick, 400);
    return () => window.clearInterval(id);
  }, [router.pathname, pageTitle]);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  // Unticked by default: while the config switch is on, the guide opens on every visit until
  // the user ticks "Don't open this guide automatically again" and closes it.
  const [dontShow, setDontShow] = useState(false);
  const [rect, setRect] = useState(null);
  const [pos, setPos] = useState(null);
  const [vp, setVp] = useState({ w: 1280, h: 800 });
  const cardRef = useRef(null);
  const scrolledFor = useRef(null);

  // Auto-open once per user per screen.
  useEffect(() => {
    if (!enabled) { setOpen(false); return; }
    setStep(0);
    setDontShow(false);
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

  const total = guide.steps.length;
  const idx = Math.min(step, total - 1);
  const current = guide.steps[idx];
  const last = idx >= total - 1;
  const selector = current && current.target;

  // Track the target element (it may render late, scroll or resize).
  useEffect(() => {
    if (!open) { setRect(null); return undefined; }
    scrolledFor.current = null;
    const tick = () => {
      setVp((v) => (v.w === window.innerWidth && v.h === window.innerHeight ? v : { w: window.innerWidth, h: window.innerHeight }));
      const el = findTarget(selector);
      if (!el) { setRect(null); return; }
      if (scrolledFor.current !== el) {
        scrolledFor.current = el;
        const r = el.getBoundingClientRect();
        const vh = window.innerHeight;
        if (window.innerWidth < MOBILE_MAX) {
          // Phone: the dialog is a sheet along the bottom, so bring the element into the upper part
          // of the screen (clear of the sticky header).
          if (r.bottom > vh * 0.5 || r.top < 70) {
            el.style.scrollMarginTop = '84px';
            el.scrollIntoView({ block: 'start', behavior: 'smooth' });
          }
        } else {
          const offscreen = r.top < 80 || r.bottom > vh - 80;
          if (offscreen && r.height < vh * 0.6) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
          else if (r.top < 0) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
        }
      }
      const next = readRect(el);
      setRect((prev) => (sameRect(prev, next) ? prev : next));
    };
    tick();
    const id = window.setInterval(tick, 150);
    return () => window.clearInterval(id);
  }, [open, selector, idx]);

  // Place the popover once we know its height.
  useLayoutEffect(() => {
    if (!open || !rect || !cardRef.current) { setPos(null); return; }
    const mobile = vp.w < MOBILE_MAX;
    const cardW = mobile ? vp.w - EDGE * 2 : Math.min(CARD_W, vp.w - EDGE * 2);
    const next = placeCard(rect, cardW, cardRef.current.offsetHeight, vp.w, vp.h, mobile);
    setPos((prev) => (prev && prev.left === next.left && prev.top === next.top && prev.side === next.side && prev.arrow === next.arrow ? prev : next));
  }, [open, rect, vp, idx]);

  if (!enabled) return null;

  const spot = !!rect;
  const cardW = vp.w < MOBILE_MAX ? vp.w - EDGE * 2 : Math.min(CARD_W, vp.w - EDGE * 2);
  const cardStyle = spot
    ? { width: cardW, left: pos ? pos.left : -9999, top: pos ? pos.top : -9999, visibility: pos ? 'visible' : 'hidden' }
    : undefined;
  const arrowStyle = spot && pos && pos.side !== 'inside'
    ? (pos.side === 'top' || pos.side === 'bottom' ? { left: pos.arrow } : { top: pos.arrow })
    : undefined;

  return (
    <>
      <button
        type="button"
        aria-label="Open screen guide"
        title="Screen guide"
        className="ug-fab"
        onClick={() => { setStep(0); setOpen(true); }}
      >?</button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-guide-title"
          className={`ug-overlay${spot ? ' ug-tour' : ''}`}
          onClick={(e) => { if (!spot && e.target === e.currentTarget) close(); }}
        >
          {spot && blockerStyles(rect, vp.w, vp.h).map((st, i) => (
            <div key={i} className="ug-block" style={st} />
          ))}
          {spot && (
            <div
              className="ug-spot"
              style={{
                top: rect.top - PAD, left: rect.left - PAD,
                width: rect.width + PAD * 2, height: rect.height + PAD * 2,
              }}
            />
          )}

          <div
            ref={cardRef}
            className={`ug-card${spot ? ` ug-anchored ug-side-${pos ? pos.side : 'bottom'}` : ''}`}
            style={cardStyle}
          >
            {spot && pos && pos.side !== 'inside' && <span className="ug-arrow" style={arrowStyle} />}
            <button type="button" className="ug-x" aria-label="Close guide" onClick={close}>×</button>

            <div className="ug-head">
              <span className="ug-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z" />
                  <path d="M4 5.5v16" />
                  <path d="M9 8h6" />
                </svg>
              </span>
              <div className="ug-eyebrow">
                <span className="ug-eyebrow-title">{guide.title} guide</span>
                <span className="ug-eyebrow-step">Step {idx + 1} of {total}</span>
              </div>
            </div>

            <h2 id="user-guide-title" className="ug-title">{current.heading}</h2>
            <p className="ug-body">{current.body}</p>

            <div className="ug-dots" aria-hidden="true">
              {guide.steps.map((_, i) => (
                <span key={i} className={`ug-dot${i < idx ? ' done' : ''}${i === idx ? ' active' : ''}`} />
              ))}
            </div>

            <label className="ug-check">
              <input type="checkbox" checked={dontShow} onChange={(e) => setDontShow(e.target.checked)} />
              <span>Don&apos;t open this guide automatically again</span>
            </label>

            <div className="ug-actions">
              <button type="button" className="ug-skip" onClick={close}>Skip</button>
              <div className="ug-nav">
                {idx > 0 && (
                  <button type="button" className="ug-back" onClick={() => setStep(idx - 1)}>Back</button>
                )}
                <button type="button" className="ug-next" onClick={() => (last ? close() : setStep(idx + 1))}>
                  {last ? 'Done' : 'Next'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <style jsx global>{`
        .ug-fab {
          position: fixed; right: 18px; bottom: 18px; z-index: 900; width: 44px; height: 44px;
          border-radius: 50%; border: none; cursor: pointer; color: #fff;
          background: linear-gradient(135deg, #fb923c, #f97316);
          font-family: 'Outfit', sans-serif; font-weight: 700; font-size: 19px;
          box-shadow: 0 8px 20px rgba(249,115,22,.35), inset 0 1px 0 rgba(255,255,255,.3);
          transition: transform .15s ease, box-shadow .15s ease;
        }
        .ug-fab:hover { transform: translateY(-2px); box-shadow: 0 12px 26px rgba(249,115,22,.42), inset 0 1px 0 rgba(255,255,255,.3); }
        .ug-fab:focus-visible, .ug-card button:focus-visible, .ug-check input:focus-visible { outline: 3px solid rgba(249,115,22,.35); outline-offset: 2px; }

        /* Centred (no target) */
        .ug-overlay {
          position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 1000; padding: 16px;
          display: flex; align-items: center; justify-content: center;
          background: rgba(15,23,42,.6); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
          animation: ug-fade .18s ease-out;
        }
        /* Tour: the spotlight draws the dimming, the overlay just blocks clicks */
        /* Tour: four dim panels surround the highlighted element; the element itself stays clickable
           so the user can try the feature while the guide is open. */
        .ug-overlay.ug-tour { display: block; padding: 0; background: transparent; backdrop-filter: none; -webkit-backdrop-filter: none; pointer-events: none; }
        .ug-block { position: fixed; z-index: 1001; background: rgba(15,23,42,.62); pointer-events: auto; transition: all .25s ease; }
        .ug-tour .ug-card { pointer-events: auto; }
        .ug-spot {
          position: fixed; z-index: 1001; border-radius: 12px; pointer-events: none;
          box-shadow: 0 0 0 2px #f97316, 0 0 0 6px rgba(249,115,22,.28);
          transition: top .25s ease, left .25s ease, width .25s ease, height .25s ease;
          animation: ug-ring 1.8s ease-in-out infinite;
        }

        .ug-card {
          position: relative; width: 100%; max-width: 460px; padding: 26px 26px 20px;
          background: #fff; border: 1px solid #e2e8f0; border-radius: 20px;
          box-shadow: 0 24px 60px rgba(15,23,42,.35), 0 0 0 1px rgba(249,115,22,.06);
          font-family: 'Inter', sans-serif; color: #334155;
          animation: ug-pop .22s cubic-bezier(.2,.9,.3,1.2);
        }
        .ug-card.ug-anchored { position: fixed; z-index: 1002; max-width: none; animation: none; transition: left .25s ease, top .25s ease; padding: 22px 22px 18px; }
        .ug-card::before {
          content: ''; position: absolute; left: 26px; right: 26px; top: 0; height: 3px;
          border-radius: 0 0 4px 4px; background: linear-gradient(90deg, #fb923c, #f97316);
        }
        .ug-arrow {
          position: absolute; width: 14px; height: 14px; background: #fff; transform: rotate(45deg);
          border: 1px solid #e2e8f0;
        }
        .ug-side-bottom .ug-arrow { top: -8px; margin-left: -7px; border-right: none; border-bottom: none; }
        .ug-side-top .ug-arrow { bottom: -8px; margin-left: -7px; border-left: none; border-top: none; }
        .ug-side-right .ug-arrow { left: -8px; margin-top: -7px; border-right: none; border-top: none; }
        .ug-side-left .ug-arrow { right: -8px; margin-top: -7px; border-left: none; border-bottom: none; }

        .ug-x {
          position: absolute; top: 12px; right: 12px; width: 30px; height: 30px; border: none; border-radius: 8px;
          background: transparent; color: #94a3b8; font-size: 22px; line-height: 1; cursor: pointer;
        }
        .ug-x:hover { background: #f1f5f9; color: #475569; }

        .ug-head { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; padding-right: 28px; }
        .ug-icon {
          flex: none; width: 38px; height: 38px; border-radius: 12px; display: grid; place-items: center;
          background: #fff5ed; color: #f97316; box-shadow: inset 0 -2px 0 rgba(0,0,0,.04);
        }
        .ug-eyebrow { display: flex; flex-direction: column; min-width: 0; }
        .ug-eyebrow-title { font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #c2410c; }
        .ug-eyebrow-step { font-size: 12px; color: #94a3b8; margin-top: 1px; }

        .ug-title { margin: 0 0 6px; font-family: 'Outfit', sans-serif; font-size: 20px; font-weight: 700; letter-spacing: -.01em; color: #0f172a; }
        .ug-body { margin: 0; font-size: 14px; line-height: 1.6; color: #475569; }

        .ug-dots { display: flex; gap: 6px; margin: 18px 0 14px; }
        .ug-dot { flex: 1; height: 4px; border-radius: 4px; background: #e2e8f0; transition: background .2s ease; }
        .ug-dot.done { background: #fdba74; }
        .ug-dot.active { background: #f97316; }

        .ug-check {
          display: flex; align-items: center; gap: 10px; cursor: pointer; user-select: none;
          padding: 9px 12px; margin-bottom: 16px; border-radius: 10px; background: #f8fafc; border: 1px solid #f1f5f9;
          font-size: 12.5px; color: #64748b;
        }
        .ug-check input { width: 16px; height: 16px; margin: 0; accent-color: #f97316; cursor: pointer; }

        .ug-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
        .ug-nav { display: flex; gap: 8px; }
        .ug-skip { background: none; border: none; padding: 8px 6px; font-size: 14px; font-weight: 500; color: #94a3b8; cursor: pointer; }
        .ug-skip:hover { color: #475569; }
        .ug-back, .ug-next { padding: 9px 18px; border-radius: 10px; font-size: 14px; font-weight: 600; cursor: pointer; transition: all .15s ease; }
        .ug-back { background: #fff; border: 1.5px solid #e2e8f0; color: #475569; }
        .ug-back:hover { border-color: #fdba74; color: #c2410c; background: #fff7ed; }
        .ug-next { border: none; color: #fff; background: linear-gradient(135deg, #fb923c, #f97316); box-shadow: 0 4px 12px rgba(249,115,22,.3); }
        .ug-next:hover { transform: translateY(-1px); box-shadow: 0 6px 16px rgba(249,115,22,.4); }

        @keyframes ug-fade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes ug-pop { from { opacity: 0; transform: translateY(8px) scale(.97); } to { opacity: 1; transform: none; } }
        @keyframes ug-ring { 0%, 100% { outline: 0 solid rgba(249,115,22,.35); } 50% { outline: 6px solid rgba(249,115,22,0); } }
        .ug-card { max-height: calc(100vh - 24px); max-height: calc(100dvh - 24px); overflow-y: auto; overscroll-behavior: contain; }

        /* Phones: bigger touch targets, safe-area aware, compact sheet */
        @media (max-width: 640px) {
          .ug-fab { width: 48px; height: 48px; right: 14px; bottom: calc(14px + env(safe-area-inset-bottom, 0px)); }
          .ug-overlay { padding: 12px 12px calc(12px + env(safe-area-inset-bottom, 0px)); }
          .ug-card { padding: 18px 16px 14px; border-radius: 18px; }
          .ug-card::before { left: 16px; right: 16px; }
          .ug-card.ug-anchored { max-height: 58vh; max-height: 58dvh; padding: 16px 16px 12px; box-shadow: 0 -8px 30px rgba(15,23,42,.35); }
          .ug-x { width: 40px; height: 40px; top: 8px; right: 8px; font-size: 26px; }
          .ug-head { margin-bottom: 10px; padding-right: 40px; }
          .ug-title { font-size: 18px; }
          .ug-body { font-size: 14px; }
          .ug-dots { margin: 14px 0 10px; }
          .ug-check { padding: 10px 12px; margin-bottom: 12px; min-height: 44px; }
          .ug-check input { width: 20px; height: 20px; }
          .ug-skip { min-height: 44px; padding: 8px 10px; }
          .ug-back, .ug-next { min-height: 44px; padding: 10px 20px; }
        }
        /* Short screens (phone in landscape): tighten further */
        @media (max-height: 520px) {
          .ug-card, .ug-card.ug-anchored { padding: 12px 14px 10px; }
          .ug-head { margin-bottom: 6px; }
          .ug-icon { width: 30px; height: 30px; }
          .ug-title { font-size: 16px; margin-bottom: 4px; }
          .ug-body { font-size: 13px; line-height: 1.5; }
          .ug-dots { margin: 10px 0 8px; }
          .ug-check { margin-bottom: 8px; padding: 6px 10px; min-height: 36px; }
        }
        @media (prefers-reduced-motion: reduce) { .ug-overlay, .ug-card, .ug-spot { animation: none; transition: none; } }
      `}</style>
    </>
  );
}
