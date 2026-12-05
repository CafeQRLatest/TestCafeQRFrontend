import { normalizeOrder } from '../normalizeOrder';

describe('normalizeOrder tables', () => {
  it('normalizeOrder_fallsBackToTableNumber_whenNoTableLabel', () => {
    expect(normalizeOrder({ tableNumber: 'T4' }).tableLabel).toBe('T4');
    expect(normalizeOrder({ tableNumber: 'T4', tableLabel: '' }).tableLabel).toBe('T4');
    expect(normalizeOrder({ table_number: 'T4', tableLabel: null }).tableLabel).toBe('T4');
  });

  it('normalizeOrder_prefersTableLabel_whenPresent', () => {
    expect(normalizeOrder({ tableNumber: 'T4', tableLabel: 'T4 + T5' }).tableLabel).toBe('T4 + T5');
  });

  it('normalizeOrder_tableLabelIsNull_whenNoTable', () => {
    expect(normalizeOrder({}).tableLabel).toBeNull();
  });

  it('normalizeOrder_defaultsLinkedTablesToEmptyArray', () => {
    expect(normalizeOrder({ tableNumber: 'T4' }).linkedTables).toEqual([]);
    expect(normalizeOrder({ linkedTables: null }).linkedTables).toEqual([]);
    const lt = [{ id: 'a', tableNumber: 'T4', primary: true }];
    expect(normalizeOrder({ linkedTables: lt }).linkedTables).toEqual(lt);
  });
});
