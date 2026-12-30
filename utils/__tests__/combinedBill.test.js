import { buildCombinedBillOrder } from '../combinedBill';
import { buildReceiptText } from '../printUtils';

const line = (name, price) => ({ id: name, productName: name, quantity: 1, unitPrice: price, lineTotal: price });

const bill = {
  id: 'b1',
  billNo: 'MB-261230-ABC123',
  subtotal: 160,
  roundOffAmount: 0,
  total: 160,
  orders: [
    { id: 'a', orderNo: 'SO-1', invoiceNo: 'INV-1', tableNumber: 'T1', grandTotal: 100, totalTaxAmount: 5, orderStatus: 'COMPLETED', lines: [line('Tea', 100)] },
    { id: 'b', orderNo: 'SO-2', invoiceNo: 'INV-2', tableNumber: 'T2', grandTotal: 60, totalTaxAmount: 3, orderStatus: 'COMPLETED', lines: [line('Rice', 60)] },
    { id: 'c', orderNo: 'SO-3', tableNumber: 'T3', grandTotal: 999, orderStatus: 'CANCELLED', lines: [line('Cancelled', 999)] },
  ],
  payments: [{ paymentMethod: 'CASH', amount: 100 }, { paymentMethod: 'CARD', amount: 50 }, { paymentMethod: 'CASH', amount: 10 }],
};

describe('buildCombinedBillOrder', () => {
  it('lists each invoice, sums tax and leaves cancelled orders out', () => {
    const order = buildCombinedBillOrder(bill);
    expect(order.isCombinedBill).toBe(true);
    expect(order.id).toBe('bill-b1');
    expect(order.billSections.map((s) => s.invoiceNo)).toEqual(['INV-1', 'INV-2']);
    expect(order.lines).toHaveLength(2);
    expect(order.totalTaxAmount).toBe(8);
    expect(order.grandTotal).toBe(160);
    expect(order.invoiceNo).toBe('INV-1, INV-2');
  });

  it('has an id that is not a member order id before payment', () => {
    const order = buildCombinedBillOrder({ ...bill, id: null, billNo: null });
    expect(order.id).toBe('bill-a-b');
    expect(order.orderNo).toBe('Merged bill');
  });
});

describe('buildReceiptText for a merged bill', () => {
  it('shows every section and the tenders', () => {
    const text = buildReceiptText(buildCombinedBillOrder(bill), null, { restaurant_name: 'Cafe' });
    ['MB-261230-ABC123', 'INV-1', 'INV-2', 'Tea', 'Rice', 'CASH', '110.00', 'CARD'].forEach((part) => {
      expect(text).toContain(part);
    });
    expect(text).not.toContain('Cancelled');
  });
});

it('heads a merged invoice with the bill number and order numbers, not the joined invoice numbers', () => {
  const { invoiceNumberFields } = require('../combinedBill');
  const merged = { billNo: 'MB-1', billSections: [{ orderNo: 'SO-1' }, { orderNo: 'SO-2' }] };
  expect(invoiceNumberFields(merged, 'INV-1, INV-2', 'MB-1')).toEqual([['BILL NO', 'MB-1'], ['ORDER NOS', 'SO-1, SO-2']]);
  expect(invoiceNumberFields({}, 'INV-1', 'SO-1')).toEqual([['INVOICE NO', 'INV-1'], ['ORDER NO', 'SO-1']]);
});
