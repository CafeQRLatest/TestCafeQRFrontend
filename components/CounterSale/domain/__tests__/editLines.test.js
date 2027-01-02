import { consolidateLines, quantityByVariant, resizeLines } from '../editLines';

const line = (extra) => ({ cartKey: 'p1:base', productId: 'p1', variantId: null, quantity: 1, originalQuantity: 1, ...extra });

describe('consolidateLines', () => {
  it('keeps two lines of one product apart when the kitchen tracks them apart', () => {
    const lines = consolidateLines([line({ kitchenKey: 'a' }), line({ kitchenKey: 'b', description: 'no onion' })]);

    expect(lines.map((l) => [l.kitchenKey, l.quantity])).toEqual([['a', 1], ['b', 1]]);
    expect(new Set(lines.map((l) => l.cartKey)).size).toBe(2);
    expect(lines[0].cartKey).toBe('p1:base');
  });

  it('still merges lines the kitchen does not tell apart', () => {
    const lines = consolidateLines([line(), line({ quantity: 2, originalQuantity: 2 })]);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ quantity: 3, originalQuantity: 3 });
  });

  it('does not change the lines it is given', () => {
    const input = [line(), line()];
    consolidateLines(input);
    expect(input[0].quantity).toBe(1);
  });
});

describe('a variant held on two lines', () => {
  const two = [line({ variantId: 'v', kitchenKey: 'a', quantity: 2 }), line({ variantId: 'v', kitchenKey: 'b' })];

  it('counts both', () => {
    expect(quantityByVariant(two)).toEqual({ v: 3 });
  });

  it('leaves both alone when the total is unchanged', () => {
    expect(resizeLines(two, 3)).toEqual(two);
  });

  it('adds to the last line', () => {
    expect(resizeLines(two, 5).map((l) => l.quantity)).toEqual([2, 3]);
  });

  it('takes from the last line first, dropping it when empty', () => {
    expect(resizeLines(two, 2).map((l) => [l.kitchenKey, l.quantity])).toEqual([['a', 2]]);
    expect(resizeLines(two, 1).map((l) => [l.kitchenKey, l.quantity])).toEqual([['a', 1]]);
    expect(resizeLines(two, 0)).toEqual([]);
  });
});
