import { getBillCandidates, isBillMergeAvailable, buildBillSettlePayload, buildBillDialogOrder, autoRoundOff, billRowLabel, groupsBillRows } from '../billMerge';

const mk = (over) => ({
  id: 'x', orderStatus: 'KITCHEN', paymentStatus: 'PENDING', fulfillmentType: 'DINE_IN', tableNumber: 'T1', orgId: 'o1', grandTotal: 10, ...over,
});

describe('getBillCandidates', () => {
  it('includes billed orders and excludes paid, offline, queued, other-branch and grouped ones', () => {
    const list = [
      mk({ id: 't' }),
      mk({ id: 'billed', orderStatus: 'BILLED' }),
      mk({ id: 'paid', paymentStatus: 'PAID' }),
      mk({ id: 'offline', offline: true }),
      mk({ id: 'queued' }),
      mk({ id: 'other', orgId: 'o2' }),
      mk({ id: 'grouped', billGroupId: 'g' }),
      mk({ id: 'takeaway', fulfillmentType: 'TAKEAWAY' }),
    ];
    expect(getBillCandidates(list, list[0], ['queued']).map((o) => o.id)).toEqual(['billed', 'takeaway']);
  });

  it('returns nothing when the target itself cannot be merged', () => {
    expect(getBillCandidates([mk({ id: 'a' })], mk({ id: 't', offline: true }))).toEqual([]);
  });
});

describe('isBillMergeAvailable', () => {
  it('is unavailable when offline or the setting is off', () => {
    expect(isBillMergeAvailable({ billMergeEnabled: true }, true)).toBe(true);
    expect(isBillMergeAvailable({ billMergeEnabled: true }, false)).toBe(false);
    expect(isBillMergeAvailable({ billMergeEnabled: false }, true)).toBe(false);
    expect(isBillMergeAvailable(null, true)).toBe(false);
  });
});

const preview = {
  subtotal: 160,
  orders: [
    { id: 'a', tableNumber: 'T1', totalTaxAmount: 4, lines: [{ id: 'l1' }] },
    { id: 'b', tableNumber: 'T2', totalTaxAmount: 1, lines: [{ id: 'l2' }] },
  ],
};

describe('buildBillSettlePayload', () => {
  it('carries the expected subtotal and leaves out the order edit and loyalty', () => {
    const payload = buildBillSettlePayload(preview, {
      paymentMethod: 'MIXED', amountPaid: 150, discountAmount: 10, updatedOrder: { lines: [] }, redeemPoints: 5,
      loyaltyAmount: 2, cashAmount: 100, paymentSplits: [{ paymentMethod: 'CASH', amount: 100 }], customerId: 'c1',
    });
    expect(payload).toMatchObject({ orderIds: ['a', 'b'], expectedSubtotal: 160, amountPaid: 150, discountAmount: 10, customerId: 'c1' });
    expect(payload).not.toHaveProperty('updatedOrder');
    expect(payload).not.toHaveProperty('redeemPoints');
    expect(payload).not.toHaveProperty('loyaltyAmount');
  });
});

describe('buildBillDialogOrder', () => {
  it('lists every table and line under one heading', () => {
    const order = buildBillDialogOrder(preview);
    expect(order.tableNumber).toBe('T1 + T2');
    expect(order.lines).toHaveLength(2);
    expect(order.totalTaxAmount).toBe(5);
    expect(order.grandTotal).toBe(160);
  });
});

describe('autoRoundOff', () => {
  it('rounds to the nearest factor', () => {
    expect(autoRoundOff(99.6, 1, 2)).toBe(0.4);
    expect(autoRoundOff(102, 5, 2)).toBe(-2);
    expect(autoRoundOff(100, 0, 2)).toBe(0);
  });
});

describe('groupsBillRows', () => {
  it('lists every order in the cancelled list, so a cancelled merged bill hides none', () => {
    expect(groupsBillRows('CANCELLED')).toBe(false);
  });

  it('keeps one row per merged bill in the completed list', () => {
    expect(groupsBillRows('COMPLETED')).toBe(true);
  });
});

describe('billRowLabel', () => {
  it('describes merged rows only', () => {
    expect(billRowLabel({ id: 'a', grandTotal: 100 })).toBeNull();
    // In the cancelled list the row is that one cancelled order, not the bill.
    expect(billRowLabel({ billGroupId: 'b', orderStatus: 'CANCELLED', billTotal: 60 })).toBeNull();
    const row = { billGroupId: 'b', billNo: 'MB-1', billOrderCount: 2, billTotal: 150, billTableLabel: 'T1 + T2', billHasCancelled: false };
    expect(billRowLabel(row)).toEqual({ title: 'MB-1', total: 150, tables: 'T1 + T2', note: '2 orders', items: 0, warning: '' });
    expect(billRowLabel({ ...row, billHasCancelled: true }).warning).toBe('has cancelled');
    expect(billRowLabel({ ...row, billItemCount: 3 }).items).toBe(3);
    expect(billRowLabel({ ...row, billHasCancelled: true }).note).toBe('2 orders, has cancelled');
    expect(billRowLabel({ ...row, billOrderNos: 'SO-1, SO-2' }).note).toBe('SO-1, SO-2');
    expect(billRowLabel({ ...row, billOrderNos: 'SO-1, SO-2', billHasCancelled: true }).note).toBe('SO-1, SO-2, has cancelled');
  });
});
