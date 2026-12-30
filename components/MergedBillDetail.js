import React, { useEffect, useState } from 'react';
import api from '../utils/api';
import { printBill } from '../utils/billApi';
import { useAuth } from '../context/AuthContext';
import KotPrint from './KotPrint';
import { buildCombinedBillOrder } from '../utils/combinedBill';
import { billTypeLabel } from '../utils/billMerge';
import { localPrintWillHandleKind } from '../utils/cloudPrintStation';
import { downloadInvoicePdf } from '../utils/invoicePdf';
import { useNotification } from '../context/NotificationContext';

// Above the history screen, below the document popup (CafeQRPopup, 2000) that opens from here.
const CSS = `
.mb-overlay { position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 1900; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(15,23,42,0.55); }
.mb-sheet { box-sizing: border-box; position: relative; width: 100%; max-width: 600px; max-height: 90vh; display: flex; flex-direction: column; overflow: hidden; border-radius: 18px; background: #ffffff; color: #0f172a; box-shadow: 0 18px 40px rgba(15,23,42,0.22); }
.mb-sheet * { box-sizing: border-box; }
.mb-sheet::before { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 4px; background: linear-gradient(90deg, var(--primary, #FF7A00), #FFB066); }
.mb-header { display: flex; align-items: flex-start; gap: 12px; padding: 18px 20px 12px; border-bottom: 1px solid #e2e8f0; }
.mb-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 14px 20px; background: #f8fafc; }
.mb-order { border: 2px solid #cbd5e1; border-radius: 14px; background: #ffffff; padding: 12px 14px; margin-bottom: 10px; }
.mb-order:last-child { margin-bottom: 0; }
.mb-link { padding: 2px 0; border: none; background: transparent; font-family: inherit; font-size: 12.5px; font-weight: 700; color: #c2410c; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; overflow-wrap: anywhere; text-align: left; }
.mb-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.mb-btn { min-height: 36px; padding: 6px 14px; border-radius: 10px; border: 1.5px solid #cbd5e1; background: #ffffff; color: #0f172a; font-family: inherit; font-size: 12.5px; font-weight: 700; cursor: pointer; }
.mb-btn:hover:not(:disabled) { border-color: #ea580c; color: #c2410c; }
.mb-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.mb-btn.is-danger { border-color: #fecaca; color: #b91c1c; margin-right: auto; }
.mb-btn.is-danger:hover:not(:disabled) { border-color: #dc2626; color: #991b1b; background: #fef2f2; }
.mb-btn.is-primary { border: none; color: #ffffff; background: linear-gradient(135deg, #ea580c, #c2410c); }
.mb-btn.is-primary:hover:not(:disabled) { color: #ffffff; }
.mb-footer { padding: 12px 20px 16px; border-top: 1px solid #e2e8f0; }

@media (max-width: 600px) {
  .mb-overlay { align-items: flex-end; padding: 0; }
  .mb-sheet { max-width: none; max-height: 92vh; max-height: 92dvh; border-radius: 18px 18px 0 0; }
  .mb-header, .mb-list { padding-left: 14px; padding-right: 14px; }
  .mb-footer { padding: 12px 14px; padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px)); }
  .mb-actions { display: grid; grid-template-columns: 1fr 1fr; }
  .mb-btn { min-height: 44px; }
  .mb-btn.is-danger { margin-right: 0; }
}
`;

/**
 * One merged bill. Each order number opens that order; edit, cancel, print and invoice sit on the bill.
 * `onView(order, 'order')`, `onEdit(order)` and `onCancel(orders)` are offered only when given.
 */
export default function MergedBillDetail({ billGroupId, money, config = null, onView, onEdit, onCancel, onClose }) {
  const { notify } = useNotification();
  const { canPrintOrder } = useAuth();
  const [bill, setBill] = useState(null);
  const [error, setError] = useState('');
  const [printOrder, setPrintOrder] = useState(null);
  const [choosing, setChoosing] = useState(false);

  useEffect(() => {
    let alive = true;
    api.get(`/api/v1/bills/${billGroupId}`)
      .then((res) => { if (alive) setBill(res?.data?.data || null); })
      .catch((e) => { if (alive) setError(e.response?.data?.message || 'Could not load the merged bill'); });
    return () => { alive = false; };
  }, [billGroupId]);

  const printCombined = async () => {
    if (localPrintWillHandleKind('bill')) {
      setPrintOrder({ ...buildCombinedBillOrder(bill), _manualPrint: true });
      return;
    }
    try {
      await printBill({ billGroupId });
      notify('success', 'Bill print job enqueued to print station');
    } catch (e) {
      notify('error', 'Failed to queue print job: ' + (e.response?.data?.message || e.message));
    }
  };

  const downloadInvoice = async () => {
    try {
      await downloadInvoicePdf(buildCombinedBillOrder(bill), config);
    } catch (e) {
      notify('error', 'Failed to generate invoice: ' + (e.message || 'Unknown error'));
    }
  };

  const orders = bill?.orders || [];
  const isCancelled = (order) => String(order.orderStatus || '').toUpperCase() === 'CANCELLED';
  const open = orders.filter((order) => !isCancelled(order));
  const placeOf = (order) => (order.tableNumber ? `Table ${order.tableNumber}` : billTypeLabel(order));
  // There is no editor for a whole bill: lines stay on their own order, so the cashier picks one.
  const edit = () => (open.length === 1 ? onEdit(open[0]) : setChoosing((value) => !value));

  const orderLink = (order) => (onView
    ? <button type="button" className="mb-link" onClick={() => onView(order, 'order')}>{order.orderNo}</button>
    : <span style={{ fontSize: 12.5, fontWeight: 600, color: '#64748b' }}>{order.orderNo}</span>);

  return (
    <div role="dialog" aria-label="Merged bill" className="mb-overlay" onClick={onClose}>
      <style>{CSS}</style>
      <div className="mb-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="mb-header">
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: '#0f172a', overflowWrap: 'anywhere' }}>Merged bill {bill?.billNo || ''}</h3>
            {bill && <div style={{ marginTop: 4, fontSize: 12.5, fontWeight: 600, color: '#64748b' }}>{orders.map((order) => order.orderNo).filter(Boolean).join(', ')}</div>}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="mb-btn" style={{ width: 36, padding: 0, fontSize: 18, lineHeight: 1, flexShrink: 0 }}>×</button>
        </div>

        <div className="mb-list">
          {error ? <p role="alert" style={{ margin: 0, color: '#dc2626', fontWeight: 600 }}>{error}</p> : null}
          {!bill && !error ? <p style={{ margin: 0, color: '#64748b' }}>Loading...</p> : null}
          {orders.map((order) => {
            const cancelled = isCancelled(order);
            return (
              <div key={order.id} className="mb-order" style={cancelled ? { background: '#f1f5f9' } : undefined}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 16, fontWeight: 700 }}>
                      {placeOf(order)}
                      {cancelled ? <span style={{ color: '#dc2626', fontSize: 12.5 }}> (cancelled)</span> : null}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: 14, marginTop: 4 }}>
                      {order.orderNo && orderLink(order)}
                    </div>
                  </div>
                  <strong style={{ fontSize: 16, color: cancelled ? '#64748b' : '#0f172a', textDecoration: cancelled ? 'line-through' : 'none', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{money(order.grandTotal)}</strong>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mb-footer">
          {bill && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 }}>
              <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: '#64748b' }}>Total</span>
              <strong style={{ fontSize: 24, color: '#c2410c', fontVariantNumeric: 'tabular-nums' }}>{money(bill.total)}</strong>
            </div>
          )}
          {choosing && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ marginBottom: 8, fontSize: 12.5, fontWeight: 700, color: '#475569' }}>Which order do you want to edit?</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {open.map((order) => (
                  <button key={order.id} type="button" className="mb-btn" onClick={() => onEdit(order)}>Edit {placeOf(order)}</button>
                ))}
              </div>
            </div>
          )}
          {bill && open.length > 0 && (
            <div className="mb-actions">
              {onCancel && <button type="button" className="mb-btn is-danger" onClick={() => onCancel(open)}>Cancel bill</button>}
              {onEdit && <button type="button" className="mb-btn" onClick={edit}>Edit</button>}
              <button type="button" className="mb-btn" onClick={downloadInvoice}>Invoice</button>
              {canPrintOrder !== false && <button type="button" className="mb-btn is-primary" onClick={printCombined}>Print bill</button>}
            </div>
          )}
        </div>
      </div>
      {printOrder && (
        <KotPrint order={printOrder} kind="bill" autoPrint onPrint={() => setPrintOrder(null)} onClose={() => setPrintOrder(null)} />
      )}
    </div>
  );
}
