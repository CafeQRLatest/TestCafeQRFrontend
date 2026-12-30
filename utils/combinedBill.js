// The one printable document for a merged bill: every order's lines under its own heading, with its
// own invoice number. Amounts are the server's; nothing is recalculated here.

const num = (value) => Number(value || 0);
const sum = (orders, field) => Number(orders.reduce((total, o) => total + num(o[field]), 0).toFixed(3));
const upper = (value) => String(value ?? '').toUpperCase();

/** @param bill BillResponse from preview, settle or GET /api/v1/bills/{id} */
export function buildCombinedBillOrder(bill) {
  const orders = (bill?.orders || []).filter((o) => upper(o.orderStatus) !== 'CANCELLED');
  const withCustomer = orders.find((o) => o.customerId || o.customerPhone || o.customerName) || {};
  const invoices = orders.map((o) => o.invoiceNo).filter(Boolean);
  return {
    isCombinedBill: true,
    // Never a member's id: print de-duplication and order lookups must not mistake this for one order.
    id: `bill-${bill?.id || orders.map((o) => o.id).join('-')}`,
    billId: bill?.id || null,
    billNo: bill?.billNo || '',
    orderNo: bill?.billNo || 'Merged bill',
    orgId: orders[0]?.orgId,
    orderStatus: orders[0]?.orderStatus,
    createdAt: orders[0]?.createdAt,
    fulfillmentType: 'DINE_IN',
    tableNumber: orders.map((o) => o.tableNumber).filter(Boolean).join(' + '),
    customerId: withCustomer.customerId,
    customerName: withCustomer.customerName,
    customerPhone: withCustomer.customerPhone,
    pricesIncludeTax: orders[0]?.pricesIncludeTax,
    invoiceNo: invoices.join(', '),
    lines: orders.flatMap((o) => o.lines || []),
    totalAmount: num(bill?.subtotal),
    totalTaxAmount: sum(orders, 'totalTaxAmount'),
    totalDiscountAmount: sum(orders, 'totalDiscountAmount'),
    roundOffAmount: num(bill?.roundOffAmount),
    grandTotal: num(bill?.total),
    payments: bill?.payments || [],
    billSections: orders.map((o) => ({
      tableLabel: o.tableLabel || o.tableNumber || '',
      invoiceNo: o.invoiceNo || '',
      orderNo: o.orderNo,
      lines: o.lines || [],
      total: num(o.grandTotal) - num(o.roundOffAmount),
    })),
  };
}
