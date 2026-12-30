// Calls for a merged bill. All are online only: queued for later, a settle would look paid at the till
// while every order stayed unpaid on the server.
import { useEffect, useState } from 'react';
import api from './api';

const ONLINE = { skipOfflineQueue: true };

const post = async (url, body, config = ONLINE) => {
  const res = await api.post(url, body, config);
  if (res?.offline) throw new Error('Merge bill needs to be online. Check the connection and try again.');
  return res?.data?.data ?? null;
};

export const previewBill = (orderIds, discountAmount) =>
  post('/api/v1/bills/preview', discountAmount > 0 ? { orderIds, discountAmount } : { orderIds });

export const settleBill = (payload, idempotencyKey) =>
  post('/api/v1/bills/settle', payload, { ...ONLINE, headers: { 'Idempotency-Key': idempotencyKey } });

export const printBill = (body) => post('/api/v1/bills/print', body);

/**
 * The payable for a merged bill with a discount on it, as the server will record it (tax is worked out
 * again per line, so it can differ from total minus discount). Pending until the server has answered.
 */
export function useBillQuote(billTotal, discount, quote) {
  const [answer, setAnswer] = useState({ discount: 0, total: null, error: '' });

  useEffect(() => {
    if (!(discount > 0) || !quote) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      quote(discount).then(
        (total) => { if (active) setAnswer({ discount, total: Number(total), error: '' }); },
        (e) => { if (active) setAnswer({ discount, total: null, error: e?.response?.data?.message || e?.message || 'Could not price the discount' }); },
      );
    }, 300);
    return () => { active = false; clearTimeout(timer); };
    // `quote` is recreated on every render of its owner; the discount is what changes the answer.
  }, [discount]); // eslint-disable-line react-hooks/exhaustive-deps

  if (billTotal == null || !(discount > 0) || !quote) return { total: billTotal, pending: false, error: '' };
  const current = answer.discount === discount;
  if (current && answer.total != null) return { total: answer.total, pending: false, error: '' };
  return { total: Number(billTotal) - discount, pending: true, error: current ? answer.error : '' };
}
