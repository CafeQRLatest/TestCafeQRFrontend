import { registerOrderTableKeys } from '../tableOrderIndex';

describe('registerOrderTableKeys', () => {
  it('registers the primary and every linked table id/number to the same order', () => {
    const map = new Map();
    const order = {
      id: 'o1', tableId: 'id4', tableNumber: 'T4',
      linkedTables: [{ id: 'id4', tableNumber: 'T4', primary: true }, { id: 'id5', tableNumber: 'T5', primary: false }],
    };
    registerOrderTableKeys(map, order);
    expect(map.get('id4')).toBe(order);
    expect(map.get('T4')).toBe(order);
    expect(map.get('id5')).toBe(order);
    expect(map.get('T5')).toBe(order);
  });
  it('leaves orders without linkedTables unchanged (primary only)', () => {
    const map = new Map();
    const order = { id: 'o1', tableId: 'id4', tableNumber: 'T4' };
    registerOrderTableKeys(map, order);
    expect([...map.keys()].sort()).toEqual(['T4', 'id4']);
  });
  it('does not override an existing entry (first order wins)', () => {
    const first = { id: 'a', tableId: 'id5' };
    const map = new Map([['id5', first]]);
    registerOrderTableKeys(map, { id: 'b', tableId: 'id4', linkedTables: [{ id: 'id5' }] });
    expect(map.get('id5')).toBe(first);
  });
});
