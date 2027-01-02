/**
 * Points already redeemed on an order being edited or settled. The server keeps that discount, so the
 * payment screen must show it. It is dropped for credit, or when the sale moves to another customer.
 */
export function carriedLoyalty(order, { customerId, customerRemoved, isCredit } = {}) {
  const points = Number(order?.redeemPoints) || 0;
  const amount = Number(order?.loyaltyAmount) || 0;
  if (points <= 0 || amount <= 0 || isCredit || customerRemoved) return null;
  if (customerId && order.customerId && customerId !== order.customerId) return null;
  return { points, amount };
}

/** List rows are slim, so the redeemed points come from the full order when it is available. */
export function redeemedOn(fullOrder, row) {
  return {
    customerId: fullOrder?.customerId ?? row?.customerId,
    redeemPoints: fullOrder?.redeemPoints ?? row?.redeemPoints,
    loyaltyAmount: fullOrder?.loyaltyAmount ?? row?.loyaltyAmount,
  };
}
