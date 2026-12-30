import React, { useEffect, useState } from 'react';
import { previewBill } from '../utils/billApi';
import { orderDisplayLabel } from '../utils/mergeableOrders';

const button = (primary, enabled) => ({
  padding: '9px 16px',
  borderRadius: 9,
  fontSize: 13,
  fontWeight: 700,
  fontFamily: 'inherit',
  border: primary ? 'none' : '1px solid #e2e8f0',
  background: primary ? (enabled ? 'linear-gradient(135deg,#f97316,#ea580c)' : '#e2e8f0') : '#ffffff',
  color: primary ? (enabled ? '#ffffff' : '#94a3b8') : '#334155',
  cursor: enabled ? 'pointer' : 'not-allowed',
});

/**
 * Pick the orders to pay together. The combined total always comes from the server preview.
 * `onSettle(preview)` opens the payment dialog; `actions(preview)` may add more buttons.
 */
export default function BillMergePanel({ target, candidates, money, onClose, onSettle, actions = null }) {
  const [selected, setSelected] = useState([]);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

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

  const row = (order, checked, fixed) => (
    <label
      key={order.id}
      style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: '1px solid #e2e8f0', borderRadius: 10, cursor: fixed ? 'default' : 'pointer' }}
    >
      <input type="checkbox" checked={checked} disabled={fixed} onChange={() => toggle(order.id)} />
      <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: '#334155' }}>{orderDisplayLabel(order)}</span>
      <strong style={{ fontSize: 13, color: '#0f172a' }}>{money(order.grandTotal ?? order.grand_total)}</strong>
    </label>
  );

  return (
    <div
      role="dialog"
      aria-label="Merge bill"
      onMouseDown={onClose}
      style={{ position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, zIndex: 10000, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        style={{ background: '#ffffff', borderRadius: 16, width: '100%', maxWidth: 440, maxHeight: '85vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        <div style={{ padding: '16px 20px', borderBottom: '1px solid #e2e8f0' }}>
          <h3 style={{ margin: 0, fontSize: 16, color: '#0f172a' }}>Merge bill</h3>
          <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>
            One payment for the selected orders. Each order keeps its own items and invoice.
          </div>
        </div>
        <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto' }}>
          {row(target, true, true)}
          {candidates.map((order) => row(order, selected.includes(order.id), false))}
          {candidates.length === 0 && (
            <div style={{ fontSize: 12, color: '#64748b' }}>No other running table orders to merge.</div>
          )}
          {error && <div style={{ fontSize: 12, color: '#dc2626', fontWeight: 600 }}>{error}</div>}
        </div>
        <div style={{ padding: '14px 20px', borderTop: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12, fontSize: 14, fontWeight: 700, color: '#0f172a' }}>
            <span style={{ color: '#0f172a' }}>Combined total</span>
            <span style={{ color: '#0f172a' }}>{loading ? '…' : preview ? money(preview.total) : '—'}</span>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button type="button" onClick={onClose} style={button(false, true)}>Cancel</button>
            {preview && actions ? actions(preview) : null}
            <button type="button" disabled={!preview} onClick={() => onSettle(preview)} style={button(true, Boolean(preview))}>
              Settle
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
