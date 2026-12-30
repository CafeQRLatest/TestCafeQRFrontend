// The one printable document for a merged bill: every order's lines under its own heading, with its
// own invoice number. Amounts are the server's; nothing is recalculated here.

import { billFulfillmentType, billTypeLabel } from './billMerge';

const num = (value) => Number(value || 0);
const sum = (orders, field) => Number(orders.reduce((total, o) => total + num(o[field]), 0).toFixed(3));
const upper = (value) => String(value ?? '').toUpperCase();

/** "Table T1 - INV-1", or "Takeaway - INV-2" for an order without a table. */
export function billSectionHeading(section) {
  return [section.tableLabel ? `Table ${section.tableLabel}` : section.typeLabel, section.invoiceNo || section.orderNo]
    .filter(Boolean).join(' - ');
}

/**
 * The two number fields at the top of the invoice PDF. A merged bill has several invoice numbers, too
 * long to sit beside the order number: they head their own sections, so the top shows the bill number.
 */
export function invoiceNumberFields(order, invoiceNo, orderNo) {
  if (!Array.isArray(order?.billSections)) {
    return [['INVOICE NO', invoiceNo || '—'], ['ORDER NO', orderNo]];
  }
  return [['BILL NO', order.billNo || '—'], ['ORDER NOS', order.billSections.map((s) => s.orderNo).filter(Boolean).join(', ')]];
}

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
    fulfillmentType: billFulfillmentType(orders),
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
      typeLabel: o.tableLabel || o.tableNumber ? '' : billTypeLabel(o),
      invoiceNo: o.invoiceNo || '',
      orderNo: o.orderNo,
      lines: o.lines || [],
      total: num(o.grandTotal) - num(o.roundOffAmount),
    })),
  };
}
