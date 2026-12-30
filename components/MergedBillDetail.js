import React, { useEffect, useState } from 'react';
import api from '../utils/api';
import { printBill } from '../utils/billApi';
import { useAuth } from '../context/AuthContext';
import KotPrint from './KotPrint';
import { buildCombinedBillOrder } from '../utils/combinedBill';
import { localPrintWillHandleKind } from '../utils/cloudPrintStation';
import { useNotification } from '../context/NotificationContext';

const button = { padding: '6px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#ffffff', color: '#0f172a', fontSize: 12, fontWeight: 700, cursor: 'pointer' };

/**
 * One merged bill: its orders, each with the actions the history screen offers for a single order.
 * `actions(order)` returns [{ label, onClick }].
 */
export default function MergedBillDetail({ billGroupId, money, actions, onClose }) {
  const { notify } = useNotification();
  const { canPrintOrder } = useAuth();
  const [bill, setBill] = useState(null);
  const [error, setError] = useState('');
  const [printOrder, setPrintOrder] = useState(null);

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

  return (
    <div
      onClick={onClose}
      style={{ position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, zIndex: 3000, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ background: '#ffffff', color: '#0f172a', borderRadius: 14, width: '100%', maxWidth: 560, maxHeight: '90vh', overflowY: 'auto', padding: 18 }}
      >
        <h3 style={{ margin: '0 0 12px', fontSize: 16, color: '#0f172a' }}>Merged bill {bill?.billNo || ''}</h3>
        {error ? <p style={{ color: '#dc2626' }}>{error}</p> : null}
        {!bill && !error ? <p>Loading...</p> : null}
        {(bill?.orders || []).map((order) => {
          const cancelled = String(order.orderStatus || '').toUpperCase() === 'CANCELLED';
          return (
            <div key={order.id} style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 12, marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: 700 }}>
                <span>
                  {[order.tableNumber && `Table ${order.tableNumber}`, order.invoiceNo || order.orderNo].filter(Boolean).join(' - ')}
                  {cancelled ? <span style={{ color: '#dc2626' }}> (cancelled)</span> : null}
                </span>
                <strong style={{ color: '#0f172a' }}>{money(order.grandTotal)}</strong>
              </div>
              {!cancelled && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                  {actions(order).map((action) => (
                    <button key={action.label} type="button" style={button} onClick={() => action.onClick(order)}>{action.label}</button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {bill && (
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, padding: '8px 2px' }}>
            <span>Total</span>
            <strong style={{ color: '#0f172a' }}>{money(bill.total)}</strong>
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" style={button} onClick={onClose}>Close</button>
          {canPrintOrder !== false && (
            <button type="button" style={button} disabled={!bill} onClick={printCombined}>Print combined bill</button>
          )}
        </div>
      </div>
      {printOrder && (
        <KotPrint order={printOrder} kind="bill" autoPrint onPrint={() => setPrintOrder(null)} onClose={() => setPrintOrder(null)} />
      )}
    </div>
  );
}
