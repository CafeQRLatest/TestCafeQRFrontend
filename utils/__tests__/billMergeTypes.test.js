import { isBillCandidate, getBillCandidates, buildBillDialogOrder, billPlaceLabels } from '../billMerge';
import { buildCombinedBillOrder, billSectionHeading } from '../combinedBill';

const mk = (over) => ({
  id: 'x', orderStatus: 'KITCHEN', paymentStatus: 'PENDING', fulfillmentType: 'DINE_IN', tableNumber: 'T1', orgId: 'o1', grandTotal: 10, lines: [], ...over,
});
const table = mk({ id: 'table' });
const takeaway = mk({ id: 'takeaway', fulfillmentType: 'TAKEAWAY', tableNumber: null, invoiceNo: 'INV-2' });
const delivery = mk({ id: 'delivery', fulfillmentType: 'DELIVERY', tableNumber: null });

describe('merging takeaway and delivery orders', () => {
  it('offers them, alone or together with table orders', () => {
    expect(isBillCandidate(takeaway)).toBe(true);
    expect(isBillCandidate(delivery)).toBe(true);
    expect(getBillCandidates([table, takeaway, delivery], takeaway).map((o) => o.id)).toEqual(['table', 'delivery']);
  });

  it('names an order by its tables, or by its type when it has none', () => {
    expect(billPlaceLabels(mk({ tableNumber: 'T1 + T2' }))).toEqual(['T1', 'T2']);
    expect(billPlaceLabels(takeaway)).toEqual(['Takeaway']);
    expect(billPlaceLabels(delivery)).toEqual(['Delivery']);
    expect(billPlaceLabels(mk({ tableNumber: null }))).toEqual(['Counter']);
  });

  it('gives the payment dialog the shared order type, or MIXED, and only real tables', () => {
    expect(buildBillDialogOrder({ orders: [takeaway, takeaway] })).toMatchObject({ fulfillmentType: 'TAKEAWAY', tableNumber: '' });
    expect(buildBillDialogOrder({ orders: [table, takeaway] })).toMatchObject({ fulfillmentType: 'MIXED', tableNumber: 'T1' });
  });

  it('heads each receipt section with its table or its order type', () => {
    const combined = buildCombinedBillOrder({ orders: [mk({ invoiceNo: 'INV-1' }), takeaway], total: 20, subtotal: 20 });
    expect(combined.fulfillmentType).toBe('MIXED');
    expect(combined.billSections.map(billSectionHeading)).toEqual(['Table T1 - INV-1', 'Takeaway - INV-2']);
  });
});
