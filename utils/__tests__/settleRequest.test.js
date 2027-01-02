import { buildSettleRequest } from '../completedOrderRevision';

describe('buildSettleRequest', () => {
  const edit = { lines: [{ qty: 2 }] };
  const payment = { paymentMethod: 'CASH', amountPaid: 210, updatedOrder: edit };

  it('sends an edit and its payment as one request', () => {
    expect(buildSettleRequest('o1', edit, payment)).toEqual({
      url: '/api/v1/orders/o1/revise-and-settle',
      body: { order: edit, settle: { paymentMethod: 'CASH', amountPaid: 210 } },
    });
  });

  it('sends a credit completion of an edit as one request', () => {
    const { body } = buildSettleRequest('o1', edit, { paymentMethod: 'CREDIT' });
    expect(body).toEqual({ order: edit, credit: { paymentMethod: 'CREDIT' } });
  });

  it('only pays when nothing was edited', () => {
    expect(buildSettleRequest('o1', null, payment)).toEqual({
      url: '/api/v1/orders/o1/settle',
      body: { paymentMethod: 'CASH', amountPaid: 210 },
    });
    expect(buildSettleRequest('o1', null, { paymentMethod: 'CREDIT' }).url)
      .toBe('/api/v1/orders/o1/complete-credit');
  });

  it('confirms the stock warning for both the edit and the payment', () => {
    const { body } = buildSettleRequest('o1', edit, payment, true);
    expect(body.order.confirmStockWarning).toBe(true);
    expect(body.settle.confirmStockWarning).toBe(true);
    expect(buildSettleRequest('o1', null, payment, true).body.confirmStockWarning).toBe(true);
  });
});
