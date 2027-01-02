// "Merge bill": one payment for several running table orders. The orders stay separate; only the
// payment is shared. The server is the authority on what may be merged and on every amount.

const pick = (order, camel, snake) => order?.[camel] ?? order?.[snake];
const upper = (v) => String(v ?? '').toUpperCase();
const branchOf = (order) => order?.orgId ?? order?.org_id ?? order?.branchId ?? order?.branch_id;
const tableOf = (order) => order?.tableLabel || order?.table_label || order?.tableNumber || order?.table_number || '';
const typeOf = (order) => upper(pick(order, 'fulfillmentType', 'fulfillment_type')) || 'DINE_IN';

/** "Takeaway" / "Delivery" / "Counter": what to call an order that has no table. */
export function billTypeLabel(order) {
  return { TAKEAWAY: 'Takeaway', DELIVERY: 'Delivery' }[typeOf(order)] || 'Counter';
}

/** The order's table numbers, or its type when it has no table. */
export function billPlaceLabels(order) {
  const tables = String(tableOf(order)).split(/\s*[+,]\s*/).filter(Boolean);
  return tables.length > 0 ? tables : [billTypeLabel(order)];
}

/** The order type every order shares, or MIXED. */
export function billFulfillmentType(orders) {
  const types = new Set((orders || []).map(typeOf));
  if (types.size > 1) return 'MIXED';
  return [...types][0] || 'DINE_IN';
}

/** A running, unpaid order of any type (billed ones included) that the server already knows about. */
export function isBillCandidate(order) {
  if (!order || order.offline) return false;
  if (pick(order, 'billGroupId', 'bill_group_id')) return false;
  if (['PAID', 'PARTIAL'].includes(upper(pick(order, 'paymentStatus', 'payment_status')))) return false;
  if (['COMPLETED', 'CANCELLED', 'VOID', 'MERGED', 'PAID'].includes(upper(pick(order, 'orderStatus', 'order_status')))) return false;
  return true;
}

/** Orders that can share a bill with `target`. `queuedIds` are orders with changes not yet synced. */
export function getBillCandidates(orders, target, queuedIds = []) {
  if (!Array.isArray(orders) || !isBillCandidate(target)) return [];
  const queued = new Set(queuedIds.map(String));
  if (queued.has(String(target.id))) return [];
  const targetBranch = branchOf(target);
  return orders.filter((o) => {
    if (!o || String(o.id) === String(target.id) || queued.has(String(o.id)) || !isBillCandidate(o)) return false;
    const b = branchOf(o);
    return targetBranch == null || b == null || String(b) === String(targetBranch);
  });
}

export function isBillMergeAvailable(config, isOnline) {
  return Boolean(isOnline && config?.billMergeEnabled === true);
}

/** The stand-in order the payment dialog shows for the whole bill. */
export function buildBillDialogOrder(preview) {
  const orders = preview?.orders || [];
  const withCustomer = orders.find((o) => o.customerId || o.customerPhone || o.customerName) || {};
  return {
    id: `bill-${orders.map((o) => o.id).join('-')}`,
    orderNo: 'Merged bill',
    orgId: orders[0]?.orgId,
    fulfillmentType: billFulfillmentType(orders),
    tableNumber: orders.map(tableOf).filter(Boolean).join(' + '),
    customerId: withCustomer.customerId,
    customerName: withCustomer.customerName,
    customerPhone: withCustomer.customerPhone,
    lines: orders.flatMap((o) => o.lines || []),
    totalTaxAmount: orders.reduce((sum, o) => sum + Number(o.totalTaxAmount || 0), 0),
    grandTotal: Number(preview?.subtotal || 0),
  };
}

const SETTLE_FIELDS = [
  'paymentMethod', 'amountPaid', 'discountAmount', 'roundOffAmount', 'paymentSplits', 'referenceNo',
  'creditCustomerId', 'customerId', 'customerName', 'customerPhone', 'description', 'confirmStockWarning',
];

/** BillSettleRequest from the preview and what the payment dialog confirmed. */
export function buildBillSettlePayload(preview, dialogPayload = {}) {
  const payload = {
    orderIds: (preview?.orders || []).map((o) => o.id),
    expectedSubtotal: preview?.subtotal,
  };
  SETTLE_FIELDS.forEach((field) => {
    if (dialogPayload[field] !== undefined && dialogPayload[field] !== null) payload[field] = dialogPayload[field];
  });
  return payload;
}

/** Automatic round-off, the same arithmetic as calculateOrderTotals. */
export function autoRoundOff(total, factor, dp = 2) {
  const step = Number(factor);
  if (!Number.isFinite(step) || step <= 0) return 0;
  return Number((Math.round(total / step) * step - total).toFixed(dp));
}

/** Whether a history list asks for one row per merged bill. The cancelled list shows single orders. */
export function groupsBillRows(status) {
  return String(status || '').toUpperCase() !== 'CANCELLED';
}

/** How a history row that stands for a whole merged bill reads; null for an ordinary order. */
export function billRowLabel(row) {
  if (!row?.billGroupId) return null;
  if (String(row.orderStatus || row.status || '').toUpperCase() === 'CANCELLED') return null;
  const count = Number(row.billOrderCount || 0);
  return {
    title: row.billNo || 'Merged bill',
    total: Number(row.billTotal || 0),
    tables: row.billTableLabel || '',
    items: Number(row.billItemCount || 0),
    warning: row.billHasCancelled ? 'has cancelled' : '',
    note: `${row.billOrderNos || `${count} ${count === 1 ? 'order' : 'orders'}`}${row.billHasCancelled ? ', has cancelled' : ''}`,
  };
}
