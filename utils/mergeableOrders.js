// Client-side pre-filter for "Merge with..." (merge running orders). The server is the authority:
// it also rejects stock-deducted orders (not visible here), other branches, non-sale orders, etc.
// and its message is shown verbatim.

const pick = (order, camel, snake) => order?.[camel] ?? order?.[snake];

const upper = (v) => String(v ?? '').toUpperCase();

/** An open (unpaid, not cancelled/void/merged/completed) DINE_IN order that has a table. */
export function isMergeCandidate(order) {
  if (!order) return false;
  if (['PAID', 'PARTIAL'].includes(upper(pick(order, 'paymentStatus', 'payment_status')))) return false;
  if (['COMPLETED', 'CANCELLED', 'VOID', 'MERGED', 'BILLED'].includes(upper(pick(order, 'orderStatus', 'order_status')))) return false;
  if (upper(pick(order, 'fulfillmentType', 'fulfillment_type') ?? order.orderType) !== 'DINE_IN') return false;
  const table = pick(order, 'tableNumber', 'table_number') ?? pick(order, 'tableId', 'table_id');
  return table != null && table !== '';
}

const branchOf = (order) => order?.orgId ?? order?.org_id ?? order?.branchId ?? order?.branch_id;

/**
 * Orders that can be merged INTO `target`: candidates in the same branch, excluding the target.
 * If either side's branch is unknown on the client the order is kept; the server enforces the rule.
 */
export function getMergeableOrders(orders, target) {
  if (!Array.isArray(orders) || !isMergeCandidate(target)) return [];
  const targetBranch = branchOf(target);
  return orders.filter((o) => {
    if (!o || String(o.id) === String(target.id)) return false;
    if (!isMergeCandidate(o)) return false;
    const b = branchOf(o);
    if (targetBranch != null && b != null && String(b) !== String(targetBranch)) return false;
    return true;
  });
}

/** "Order #1001 (Table T1 + T2)" */
export function orderDisplayLabel(order) {
  const no = order?.dailyBillNo || order?.orderNo || order?.order_no || (order?.id ? String(order.id).slice(0, 8) : '?');
  const table = order?.tableLabel || order?.table_label || order?.tableNumber || order?.table_number;
  return table ? `Order #${no} (Table ${table})` : `Order #${no}`;
}
