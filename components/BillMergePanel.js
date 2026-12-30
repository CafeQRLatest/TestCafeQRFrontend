import React, { useEffect, useState } from 'react';
import { previewBill } from '../utils/billApi';
import { orderDisplayLabel } from '../utils/mergeableOrders';
import { billPlaceLabels, billTypeLabel } from '../utils/billMerge';

// The search box only earns its space once the list no longer fits at a glance.
const SEARCH_FROM = 6;

const numberOf = (order) => order.dailyBillNo || order.orderNo || order.order_no || String(order.id).slice(0, 8);

// Screen readers hear the same two things a cashier sees: the order number and where it is.
const orderName = (order) => {
  const label = orderDisplayLabel(order);
  return label.includes('(Table ') ? label : `${label} (${billPlaceLabels(order)[0]})`;
};

const button = (primary, enabled) => ({
  padding: '10px 18px',
  borderRadius: 10,
  fontSize: 13.5,
  fontWeight: 600,
  fontFamily: 'inherit',
  border: primary ? 'none' : '1px solid #e2e8f0',
  background: primary ? (enabled ? 'linear-gradient(135deg, #ea580c, #c2410c)' : '#f1f5f9') : '#ffffff',
  color: primary ? (enabled ? '#ffffff' : '#94a3b8') : '#475569',
  cursor: enabled ? 'pointer' : 'not-allowed',
});

const linkButton = {
  border: 'none', background: 'transparent', padding: '6px 4px', fontFamily: 'inherit',
  fontSize: 12.5, fontWeight: 700, color: '#c2410c', cursor: 'pointer', whiteSpace: 'nowrap',
};

const chip = {
  padding: '1px 7px', borderRadius: 6, background: '#f8fafc', color: '#64748b', fontSize: 11.5, fontWeight: 500,
};

// Layout that changes with the screen lives here; colours and type stay inline on the elements.
const CSS = `
.bm-overlay { position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 10000; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(15,23,42,0.28); }
.bm-sheet { box-sizing: border-box; width: 100%; max-width: 640px; max-height: 88vh; display: flex; flex-direction: column; overflow: hidden; position: relative; border-radius: 18px; background: #ffffff; box-shadow: 0 12px 32px rgba(15,23,42,0.12); }
.bm-sheet * { box-sizing: border-box; }
.bm-sheet::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 4px; background: linear-gradient(90deg, var(--primary, #FF7A00), #FFB066); }
.bm-search:focus { outline: none; border-color: var(--primary, #FF7A00) !important; box-shadow: 0 0 0 3px rgba(255,122,0,0.15); }
.bm-header { display: flex; align-items: flex-start; gap: 12px; padding: 18px 20px 14px; }
.bm-tools { display: flex; align-items: center; gap: 12px; padding: 0 20px 12px; border-bottom: 1px solid #f1f5f9; }
.bm-search { height: 38px; font-size: 13px; }
.bm-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); grid-auto-rows: max-content; align-content: start; gap: 10px; padding: 14px 20px; background: #f8fafc; }
.bm-note { grid-column: 1 / -1; }
.bm-card { position: relative; display: flex; flex-direction: column; gap: 4px; min-width: 0; min-height: 96px; padding: 10px 12px; border-radius: 14px; border: 2px solid #cbd5e1; background: #ffffff; transition: border-color 0.2s, background 0.2s, box-shadow 0.2s, transform 0.2s; }
.bm-card.is-on { border-color: #ea580c; background: #ffedd5; box-shadow: 0 8px 18px -12px rgba(194,65,12,0.6); }
/* The order the bill was opened from is locked in, so it reads as fixed, not as a choice. */
.bm-card.is-fixed { border-color: #94a3b8; background: #e2e8f0; box-shadow: none; }
/* The real checkbox covers the card, so the whole tile is the control. */
.bm-card > input { position: absolute; top: 0; left: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.bm-card > input:disabled { cursor: default; }
.bm-card:focus-within { outline: 2px solid #c2410c; outline-offset: 1px; }
@media (hover: hover) { .bm-card:not(.is-fixed):hover { transform: translateY(-1px); border-color: #ea580c; } }
@media (prefers-reduced-motion: reduce) { .bm-card { transition: none; } .bm-card:hover { transform: none; } }
.bm-footer { padding: 14px 20px 18px; border-top: 1px solid #f1f5f9; }
.bm-total { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; margin-bottom: 14px; }
.bm-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.bm-actions > button { min-height: 42px; }
.bm-settle { flex: 1; min-width: 160px; }

@media (min-width: 900px) {
  .bm-sheet { max-width: 760px; }
}

@media (max-width: 600px) {
  .bm-overlay { align-items: flex-end; padding: 0; }
  .bm-sheet { max-width: none; max-height: 92vh; max-height: 92dvh; border-radius: 18px 18px 0 0; }
  .bm-header { padding: 14px 14px 10px; }
  .bm-tools { padding: 0 14px 10px; }
  /* 16px stops iOS zooming the page when the search box is focused */
  .bm-search { height: 44px; font-size: 16px; }
  .bm-list { grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 8px; padding: 10px 14px; }
  .bm-footer { padding: 12px 14px; padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px)); }
  .bm-actions > button { flex: 1 1 0; }
  .bm-actions > .bm-settle { order: -1; flex: 1 0 100%; }
}

@media (max-height: 520px) {
  .bm-overlay { padding: 8px; }
  .bm-sheet { max-height: 100%; }
  .bm-header { padding: 8px 14px 6px; }
  .bm-subtitle { display: none; }
  .bm-tools { padding: 0 14px 6px; }
  .bm-search { height: 34px; }
  .bm-list { padding: 8px 14px; }
  .bm-card { min-height: 78px; padding: 8px 10px; }
  .bm-footer { padding: 8px 14px; }
  .bm-total { margin-bottom: 8px; }
  .bm-total-label { display: none; }
  .bm-actions > button { flex: 1 1 0; min-height: 38px; }
  .bm-actions > .bm-settle { order: 0; flex: 2 1 0; }
}
`;

/**
 * Pick the orders to pay together. The combined total always comes from the server preview.
 * `onSettle(preview)` opens the payment dialog; `actions(preview)` may add more buttons.
 * With `onCancelOrders(orders, reason)` the ticked orders can also be cancelled together.
 */
export default function BillMergePanel({ target, candidates, money, onClose, onSettle, onCancelOrders = null, actions = null }) {
  const [selected, setSelected] = useState([]);
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    setPreview(null);
    setError('');
    if (selected.length === 0) {
      setLoading(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    previewBill([target.id, ...selected])
      .then((bill) => { if (active) setPreview(bill); })
      .catch((e) => { if (active) setError(e.response?.data?.message || e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [selected, target.id]);

  const toggle = (id) => setSelected((current) => (
    current.includes(id) ? current.filter((x) => x !== id) : [...current, id]
  ));

  const needle = query.trim().toLowerCase();
  const shown = needle
    ? candidates.filter((o) => [`#${numberOf(o)}`, ...billPlaceLabels(o)].some((text) => text.toLowerCase().includes(needle)))
    : candidates;
  const allShownSelected = shown.length > 0 && shown.every((o) => selected.includes(o.id));

  const toggleAll = () => setSelected((current) => {
    const ids = shown.map((o) => o.id);
    return allShownSelected
      ? current.filter((id) => !ids.includes(id))
      : [...current, ...ids.filter((id) => !current.includes(id))];
  });

  const card = (order, checked, fixed) => (
    <label
      key={order.id}
      className={`bm-card${fixed ? ' is-fixed' : checked ? ' is-on' : ''}`}
    >
      <input
        type="checkbox"
        aria-label={orderName(order)}
        checked={checked}
        disabled={fixed}
        onChange={() => toggle(order.id)}
      />
      {checked && (
        <span aria-hidden="true" style={{ position: 'absolute', top: 8, right: 8, width: 18, height: 18, borderRadius: 9, background: fixed ? '#64748b' : '#c2410c', color: '#ffffff', fontSize: 12, fontWeight: 700, lineHeight: '18px', textAlign: 'center' }}>✓</span>
      )}
      <span style={{ display: 'flex', flexWrap: 'wrap', columnGap: 8, paddingRight: 22, fontSize: 17, fontWeight: 700, color: fixed ? '#475569' : '#0f172a', overflowWrap: 'anywhere' }}>
        {billPlaceLabels(order).map((place) => <span key={place}>{place}</span>)}
      </span>
      <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: '#475569' }}>
        #{numberOf(order)}
        {fixed && <span style={{ ...chip, background: '#64748b', color: '#ffffff', fontWeight: 700 }}>This order</span>}
      </span>
      <strong style={{ marginTop: 'auto', alignSelf: 'flex-end', fontSize: 14, fontWeight: 700, color: fixed ? '#475569' : '#0f172a', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
        {money(order.grandTotal ?? order.grand_total)}
      </strong>
    </label>
  );

  // Order types stand in for a missing table on a card, but they are not tables.
  const onBill = [target, ...candidates.filter((o) => selected.includes(o.id))];
  const tableCount = new Set(onBill.flatMap((o) => billPlaceLabels(o).filter((place) => place !== billTypeLabel(o)))).size;
  const summary = [`${onBill.length} orders`, tableCount > 0 && `${tableCount} ${tableCount === 1 ? 'table' : 'tables'}`]
    .filter(Boolean)
    .join(' · ');
  const ready = Boolean(preview);

  const cancelTicked = async () => {
    setCancelling(true);
    try {
      await onCancelOrders(onBill, reason.trim());
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div role="dialog" aria-label="Merge bill" className="bm-overlay" onMouseDown={onClose}>
      <style>{CSS}</style>
      <div className="bm-sheet" onMouseDown={(e) => e.stopPropagation()}>
        <div className="bm-header">
          <div style={{ flex: 1 }}>
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 600, color: '#1e293b' }}>Merge bill</h3>
            <div className="bm-subtitle" style={{ fontSize: 12.5, color: '#64748b', marginTop: 4 }}>
              One payment for the selected orders. Each order keeps its own items and invoice.
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            style={{ width: 32, height: 32, borderRadius: 16, border: 'none', background: '#f8fafc', color: '#94a3b8', fontSize: 18, lineHeight: 1, cursor: 'pointer', flexShrink: 0 }}
          >
            ×
          </button>
        </div>

        {candidates.length > 0 && (
          <div className="bm-tools">
            {candidates.length >= SEARCH_FROM ? (
              <input
                type="search"
                className="bm-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search table or order number"
                aria-label="Search table or order number"
                style={{ flex: 1, minWidth: 0, padding: '0 12px', borderRadius: 10, border: '1px solid #e2e8f0', fontFamily: 'inherit', color: '#0f172a', background: '#ffffff' }}
              />
            ) : <span style={{ flex: 1 }} />}
            {shown.length > 0 && (
              <button type="button" onClick={toggleAll} style={linkButton}>
                {allShownSelected ? 'Clear' : 'Select all'}
              </button>
            )}
          </div>
        )}

        <div className="bm-list">
          {card(target, true, true)}
          {shown.map((order) => card(order, selected.includes(order.id), false))}
          {candidates.length === 0 && (
            <div className="bm-note" style={{ fontSize: 12.5, color: '#64748b' }}>No other running orders to merge.</div>
          )}
          {candidates.length > 0 && shown.length === 0 && (
            <div className="bm-note" style={{ fontSize: 12.5, color: '#64748b' }}>No order matches “{query.trim()}”.</div>
          )}
        </div>

        <div className="bm-footer">
          {error && <div role="alert" style={{ fontSize: 12.5, color: '#dc2626', fontWeight: 600, marginBottom: 10 }}>{error}</div>}
          <div className="bm-total">
            <span style={{ fontSize: 13, color: '#64748b' }}>
              {selected.length === 0 ? 'Select at least one more order' : summary}
            </span>
            <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', marginLeft: 'auto' }}>
              <span className="bm-total-label" style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.1em', textTransform: 'uppercase', color: '#94a3b8' }}>Total</span>
              <strong style={{ fontSize: 24, fontWeight: 700, letterSpacing: '-0.02em', color: ready ? '#c2410c' : '#94a3b8', fontVariantNumeric: 'tabular-nums' }}>
                {loading ? '…' : ready ? money(preview.total) : '—'}
              </strong>
            </span>
          </div>
          {selected.length === 0 ? null : confirming ? (
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#b91c1c', marginBottom: 8 }}>
                Cancel all {onBill.length} ticked orders? Their items are voided and tables released.
              </div>
              <textarea
                aria-label="Reason for cancelling"
                placeholder="Reason for cancellation"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
                style={{ width: '100%', boxSizing: 'border-box', padding: '8px 12px', borderRadius: 10, border: '1px solid #e2e8f0', fontFamily: 'inherit', fontSize: 13, color: '#0f172a', resize: 'vertical', marginBottom: 10 }}
              />
              <div className="bm-actions">
                <button type="button" disabled={cancelling} onClick={() => setConfirming(false)} style={button(false, !cancelling)}>Keep orders</button>
                <button type="button" disabled={cancelling || !reason.trim()} onClick={cancelTicked} style={{ ...button(false, !cancelling && Boolean(reason.trim())), background: '#dc2626', borderColor: '#dc2626', color: '#ffffff', opacity: !cancelling && reason.trim() ? 1 : 0.45 }}>
                  {cancelling ? 'Cancelling…' : `Cancel ${onBill.length} orders`}
                </button>
              </div>
            </div>
          ) : (
            <div className="bm-actions">
              {onCancelOrders ? (
                <button type="button" onClick={() => setConfirming(true)} style={{ ...button(false, true), background: '#fee2e2', border: '1px solid #dc2626', color: '#b91c1c' }}>Cancel orders</button>
              ) : (
                <button type="button" onClick={onClose} style={button(false, true)}>Cancel</button>
              )}
              {ready && actions ? actions(preview) : null}
              <button type="button" className="bm-settle" disabled={!ready} onClick={() => onSettle(preview)} style={button(true, ready)}>
                Settle
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
