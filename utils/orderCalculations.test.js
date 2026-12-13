import { calculateOrderTotals } from './orderCalculations';

describe('orderCalculations.js - Authoritative Order Calculation Engine', () => {

  test('TC-01: Pure exclusive items, no discount, no GST', () => {
    const profile = {
      tax_enabled: false,
      prices_include_tax: false,
      currencyDecimalPlaces: 2
    };
    const items = [
      {
        price: 100.00,
        quantity: 2,
        tax_rate: 5.00,
        is_packaged: false
      }
    ];
    const res = calculateOrderTotals(items, { type: 'amount', value: 0 }, profile);

    expect(res.gross_amount).toBe(200.00);
    expect(res.taxable_amount).toBe(200.00);
    expect(res.total_tax).toBe(0.00);
    expect(res.grand_total).toBe(200.00);
  });

  test('TC-02: Pure exclusive items, GST, no discount', () => {
    const profile = {
      tax_enabled: true,
      default_tax_rate: 18.00,
      prices_include_tax: false,
      currencyDecimalPlaces: 2
    };
    const items = [
      {
        price: 100.00,
        quantity: 2,
        tax_rate: 18.00,
        is_packaged: false
      }
    ];
    const res = calculateOrderTotals(items, { type: 'amount', value: 0 }, profile);

    // gross_amount = customer-visible inclusive-equivalent: 100 * 2 * 1.18 = 236
    expect(res.gross_amount).toBe(236.00);
    expect(res.taxable_amount).toBe(200.00);
    expect(res.total_tax).toBe(36.00);
    expect(res.grand_total).toBe(236.00);
  });

  test('TC-03: Exclusive items, amount order discount', () => {
    const profile = {
      tax_enabled: true,
      default_tax_rate: 18.00,
      prices_include_tax: false,
      currencyDecimalPlaces: 2
    };
    const items = [
      {
        price: 100.00,
        quantity: 2,
        tax_rate: 18.00,
        is_packaged: false
      }
    ];
    const res = calculateOrderTotals(items, { type: 'amount', value: 20 }, profile);

    // EXCLUSIVE: the amount is a pre-tax discount.
    // Taxable base = 200 - 20 = 180. Tax = 180 * 18% = 32.40. Grand total = 212.40.
    // gross_amount = base + tax before any discount: 200 * 1.18 = 236
    // Customer-visible (face) discount = 20 * 1.18 = 23.60.
    expect(res.gross_amount).toBe(236.00);
    expect(res.taxable_amount).toBe(180.00);
    expect(res.total_tax).toBe(32.40);
    expect(res.grand_total).toBe(212.40);
    expect(res.order_discount_display_amount).toBe(23.60);
  });

  test('TC-03b: Exclusive 5%, amount discount is pre-tax (100 - 10 = 90, +5% = 94.50)', () => {
    const profile = {
      tax_enabled: true,
      default_tax_rate: 5,
      prices_include_tax: false,
      currencyDecimalPlaces: 2
    };
    const items = [{ price: 100, quantity: 1, tax_rate: 5, is_packaged: false }];
    const res = calculateOrderTotals(items, { type: 'amount', value: 10 }, profile);

    expect(res.gross_amount).toBe(105.00);
    expect(res.taxable_amount).toBe(90.00);
    expect(res.total_tax).toBe(4.50);
    expect(res.grand_total).toBe(94.50);

    // Screen rows show the amounts as entered: Gross 100, Discount -10 (not 105 / -10.50)
    expect(res.gross_entered_amount).toBe(100.00);
    expect(res.discount_entered_amount).toBe(10.00);
  });

  test('TC-03c: Packaged item is always inclusive — amount discount comes off the MRP', () => {
    const profile = {
      tax_enabled: true,
      default_tax_rate: 5,
      prices_include_tax: false, // tax setting says EXCLUSIVE; packaged still INCLUSIVE
      currencyDecimalPlaces: 2
    };
    const items = [{ price: 105, quantity: 1, tax_rate: 5, is_packaged: true }];
    const res = calculateOrderTotals(items, { type: 'amount', value: 10 }, profile);

    // MRP 105 - 10 = 95.00; taxable = 95 / 1.05 = 90.48; tax = 4.52
    expect(res.processed_items[0].tax_type_resolved).toBe('INCLUSIVE');
    expect(res.taxable_amount).toBe(90.48);
    expect(res.total_tax).toBe(4.52);
    expect(res.grand_total).toBe(95.00);

    // Inclusive/MRP lines display in face amounts: Gross 105, Discount -10
    expect(res.gross_entered_amount).toBe(105.00);
    expect(res.discount_entered_amount).toBe(10.00);
  });

  test('TC-04: Exclusive items, percent order discount', () => {
    const profile = {
      tax_enabled: true,
      default_tax_rate: 18.00,
      prices_include_tax: false,
      currencyDecimalPlaces: 2
    };
    const items = [
      {
        price: 100.00,
        quantity: 2,
        tax_rate: 18.00,
        is_packaged: false
      }
    ];
    const res = calculateOrderTotals(items, { type: 'percent', value: 10 }, profile);

    // gross_amount = inclusive-equivalent before any discount: 200 * 1.18 = 236
    expect(res.gross_amount).toBe(236.00);
    expect(res.taxable_amount).toBe(180.00);
    expect(res.total_tax).toBe(32.40);
    expect(res.grand_total).toBe(212.40);
  });

  test('TC-05: Mixed exclusive + inclusive, amount order discount', () => {
    const profile = {
      tax_enabled: true,
      default_tax_rate: 18.00,
      prices_include_tax: false,
      currencyDecimalPlaces: 2
    };
    const items = [
      {
        price: 100.00,
        quantity: 1,
        tax_rate: 18.00,
        is_packaged: false
      },
      {
        price: 118.00,
        quantity: 1,
        tax_rate: 18.00,
        is_packaged: true // inclusive
      }
    ];
    const res = calculateOrderTotals(items, { type: 'amount', value: 21.8 }, profile);

    // Discount basis: exclusive line = ex-tax base (100), inclusive line = face (118). Pool = 218.
    // 21.80 split by basis: line 1 = 10.00 (pre-tax), line 2 = 11.80 (off MRP).
    // Both lines end at taxable 90.00 + tax 16.20 = 106.20.
    expect(res.grand_total).toBe(212.4);
    expect(res.processed_items[0].line_total).toBe(106.2);
    expect(res.processed_items[0].tax_amount).toBe(16.2);
    expect(res.processed_items[1].line_total).toBe(106.2);
    expect(res.processed_items[0].allocated_order_discount).toBe(10);
    expect(res.processed_items[1].allocated_order_discount).toBe(10);
  });

  test('TC-06: Mixed exclusive + inclusive, percent order discount', () => {
    const profile = {
      tax_enabled: true,
      default_tax_rate: 18.00,
      prices_include_tax: false,
      currencyDecimalPlaces: 2
    };
    const items = [
      {
        price: 100.00,
        quantity: 1,
        tax_rate: 18.00,
        is_packaged: false
      },
      {
        price: 118.00,
        quantity: 1,
        tax_rate: 18.00,
        is_packaged: true
      }
    ];
    const res = calculateOrderTotals(items, { type: 'percent', value: 10 }, profile);

    expect(res.processed_items[0].line_total).toBe(106.20);
    expect(res.processed_items[1].line_total).toBe(106.20);
    expect(res.grand_total).toBe(212.40);
  });

  test('TC-07: Amount discount capped at total throws error', () => {
    const profile = {
      tax_enabled: true,
      default_tax_rate: 18.00,
      prices_include_tax: false,
      currencyDecimalPlaces: 2
    };
    const items = [
      {
        price: 100.00,
        quantity: 1,
        tax_rate: 18.00,
        is_packaged: false
      }
    ];
    expect(() => {
      calculateOrderTotals(items, { type: 'amount', value: 200 }, profile);
    }).toThrow();
  });

  test('TC-08: Line discount + order discount combined', () => {
    const profile = {
      tax_enabled: true,
      default_tax_rate: 18.00,
      prices_include_tax: false,
      currencyDecimalPlaces: 2
    };
    const items = [
      {
        price: 100.00,
        quantity: 1,
        tax_rate: 18.00,
        is_packaged: false,
        discount: { type: 'amount', value: 10 }
      }
    ];
    const res = calculateOrderTotals(items, { type: 'amount', value: 9 }, profile);

    // Line 10 (pre-tax) + order 9 (pre-tax): taxable 81.00, tax 14.58, total 95.58
    expect(res.taxable_amount).toBe(81.00);
    expect(res.total_tax).toBe(14.58);
    expect(res.grand_total).toBe(95.58);
  });

  test('TC-09: Round-off automatic', () => {
    const profile = {
      tax_enabled: true,
      prices_include_tax: false,
      currencyDecimalPlaces: 2,
      round_off_config: {
        round_off_enabled: true,
        round_off_mode: 'automatic',
        round_off_auto_factor: 1
      }
    };
    const items = [
      {
        price: 100.50,
        quantity: 1,
        tax_rate: 0,
        is_packaged: false
      }
    ];
    const res = calculateOrderTotals(items, { type: 'amount', value: 0 }, profile);

    expect(res.total_before_round_off).toBe(100.50);
    expect(res.round_off_amount).toBe(0.50);
    expect(res.grand_total).toBe(101.00);
  });

  test('TC-10: Round-off manual', () => {
    const profile = {
      tax_enabled: true,
      prices_include_tax: false,
      currencyDecimalPlaces: 2,
      round_off_config: {
        round_off_enabled: true,
        round_off_mode: 'manual',
        round_off_manual_value: -0.50
      }
    };
    const items = [
      {
        price: 100.50,
        quantity: 1,
        tax_rate: 0,
        is_packaged: false
      }
    ];
    const res = calculateOrderTotals(items, { type: 'amount', value: 0 }, profile);

    expect(res.total_before_round_off).toBe(100.50);
    expect(res.round_off_amount).toBe(-0.50);
    expect(res.grand_total).toBe(100.00);
  });
});
