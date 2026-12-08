import { applyLineCustomNames, toDisplayItems } from '../utils/printUtils';

describe('applyLineCustomNames (open-price per-order item name)', () => {
  const order = {
    lines: [
      { productName: 'Open Item', lineName: 'Birthday Cake', quantity: 1, unitPrice: 500 },
      { productName: 'Tea', quantity: 2, unitPrice: 10 },
    ],
  };

  beforeEach(() => localStorage.clear());

  test('uses the custom name for KOT and bill, leaves other lines on the product name', () => {
    for (const doc of ['KOT', 'RECEIPT']) {
      const names = toDisplayItems(applyLineCustomNames(order, doc)).map(i => i.name);
      expect(names).toEqual(['Birthday Cake', 'Tea']);
    }
  });

  test('accepts snake_case line_name and does not mutate input', () => {
    const o = { order_items: [{ product_name: 'Open Item', line_name: ' Gift Wrap ' }] };
    const out = applyLineCustomNames(o, 'RECEIPT');
    expect(toDisplayItems(out)[0].name).toBe('Gift Wrap');
    expect(o.order_items[0].product_name).toBe('Open Item');
  });
});
