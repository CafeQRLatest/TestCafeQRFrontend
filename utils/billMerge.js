// "Merge bill": one payment for several running table orders. The orders stay separate; only the
// payment is shared. The server is the authority on what may be merged and on every amount.

const pick = (order, camel, snake) => order?.[camel] ?? order?.[snake];
const upper = (v) => String(v ?? '').toUpperCase();
const branchOf = (order) => order?.orgId ?? order?.org_id ?? order?.branchId ?? order?.branch_id;
const tableOf = (order) => order?.tableLabel || order?.table_label || order?.tableNumber || order?.table_number || '';

/** A running, unpaid DINE_IN table order (billed ones included) that the server already knows about. */
export function isBillCandidate(order) {
  if (!order || order.offline) return false;
  if (pick(order, 'billGroupId', 'bill_group_id')) return false;
  if (['PAID', 'PARTIAL'].includes(upper(pick(order, 'paymentStatus', 'payment_status')))) return false;
  if (['COMPLETED', 'CANCELLED', 'VOID', 'MERGED', 'PAID'].includes(upper(pick(order, 'orderStatus', 'order_status')))) return false;
  if (upper(pick(order, 'fulfillmentType', 'fulfillment_type')) !== 'DINE_IN') return false;
  return Boolean(pick(order, 'tableNumber', 'table_number') || pick(order, 'tableId', 'table_id'));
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
    fulfillmentType: 'DINE_IN',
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

/** How a history row that stands for a whole merged bill reads; null for an ordinary order. */
export function billRowLabel(row) {
  if (!row?.billGroupId) return null;
  if (String(row.orderStatus || row.status || '').toUpperCase() === 'CANCELLED') return null;
  const count = Number(row.billOrderCount || 0);
  return {
    title: `Merged bill ${row.billNo || ''}`.trim(),
    total: Number(row.billTotal || 0),
    tables: row.billTableLabel || '',
    note: `${count} ${count === 1 ? 'order' : 'orders'}${row.billHasCancelled ? ', has cancelled' : ''}`,
  };
}
