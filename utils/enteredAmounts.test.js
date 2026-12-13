import { enteredDiscountRatio, enteredGrossFromLines, enteredLineDiscount } from './enteredAmounts';

// Saved lines for: Item 0005 (EXCLUSIVE 5%, net 100) + packaged product (INCLUSIVE 9%, MRP 1000), discount 10
const lines = [
  { unitPrice: 100, quantity: 1, taxType: 'EXCLUSIVE', taxRate: 5, discountAmount: 0.96 },
  { unitPrice: 1000, quantity: 1, taxType: 'INCLUSIVE', taxRate: 9, discountAmount: 9.09 },
];

describe('enteredAmounts (printed documents)', () => {
  test('gross as entered is net for exclusive lines and MRP for inclusive lines', () => {
    expect(enteredGrossFromLines(lines)).toBe(1100);
  });

  test('discount ratio turns the saved face discount (10.05) into the entered 10.00', () => {
    const ratio = enteredDiscountRatio(lines);
    expect(Number((10.05 * ratio).toFixed(2))).toBe(10.0);
  });

  test('pure exclusive 5%: saved face 10.50 shows as 10.00', () => {
    const single = [{ unitPrice: 100, quantity: 1, taxType: 'EXCLUSIVE', taxRate: 5, discountAmount: 10.5 }];
    expect(Number((10.5 * enteredDiscountRatio(single)).toFixed(2))).toBe(10.0);
    expect(Number(enteredLineDiscount(single[0]).toFixed(2))).toBe(10.0);
  });

  test('inclusive (packaged) lines are unchanged', () => {
    const inc = [{ unitPrice: 105, quantity: 1, taxType: 'INCLUSIVE', taxRate: 5, discountAmount: 10 }];
    expect(enteredDiscountRatio(inc)).toBe(1);
    expect(enteredLineDiscount(inc[0])).toBe(10);
  });

  test('lines without tax type information are left untouched', () => {
    expect(enteredDiscountRatio([{ unitPrice: 100, quantity: 1, discountAmount: 10 }])).toBe(1);
  });
});
