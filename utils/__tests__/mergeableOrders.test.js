import { isMergeCandidate, getMergeableOrders, orderDisplayLabel } from '../mergeableOrders';

const mk = (over = {}) => ({
  id: 'o1', orderNo: '1001', orderStatus: 'CONFIRMED', paymentStatus: 'PENDING',
  fulfillmentType: 'DINE_IN', tableNumber: 'T1', orgId: 5, ...over,
});

describe('isMergeCandidate', () => {
  it('accepts an open unpaid dine-in order with a table', () => {
    expect(isMergeCandidate(mk())).toBe(true);
  });
  it.each([
    [{ paymentStatus: 'PAID' }],
    [{ paymentStatus: 'partial' }],
    [{ orderStatus: 'CANCELLED' }],
    [{ orderStatus: 'VOID' }],
    [{ orderStatus: 'MERGED' }],
    [{ orderStatus: 'billed' }],
    [{ orderStatus: 'COMPLETED' }],
    [{ fulfillmentType: 'TAKEAWAY' }],
    [{ tableNumber: null, tableId: null }],
  ])('rejects %j', (over) => {
    expect(isMergeCandidate(mk(over))).toBe(false);
  });
  it('rejects null and reads snake_case fields', () => {
    expect(isMergeCandidate(null)).toBe(false);
    expect(isMergeCandidate({ id: 1, order_status: 'KITCHEN', payment_status: 'PENDING', fulfillment_type: 'DINE_IN', table_number: 'T2' })).toBe(true);
  });
});

describe('getMergeableOrders', () => {
  const target = mk({ id: 't' });
  it('excludes the target, ineligible orders and other branches', () => {
    const list = [
      target,
      mk({ id: 'a' }),
      mk({ id: 'b', paymentStatus: 'PAID' }),
      mk({ id: 'c', orgId: 9 }),
      mk({ id: 'd', fulfillmentType: 'DELIVERY' }),
    ];
    expect(getMergeableOrders(list, target).map(o => o.id)).toEqual(['a']);
  });
  it('keeps orders whose branch is unknown (server enforces)', () => {
    expect(getMergeableOrders([mk({ id: 'a', orgId: undefined })], target).map(o => o.id)).toEqual(['a']);
  });
  it('returns [] when the target is not itself a merge candidate or list is not an array', () => {
    expect(getMergeableOrders([mk({ id: 'a' })], mk({ id: 't', paymentStatus: 'PAID' }))).toEqual([]);
    expect(getMergeableOrders(null, target)).toEqual([]);
  });
});

describe('orderDisplayLabel', () => {
  it('shows order number and table label', () => {
    expect(orderDisplayLabel(mk({ tableLabel: 'T1 + T2' }))).toBe('Order #1001 (Table T1 + T2)');
    expect(orderDisplayLabel(mk())).toBe('Order #1001 (Table T1)');
  });
});
