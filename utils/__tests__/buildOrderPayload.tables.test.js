import { buildOrderPayload as buildUtilsPayload } from '../buildOrderPayload';
import { buildOrderPayload as buildCounterPayload } from '../../components/CounterSale/domain/orderPayload';

// utils/buildOrderPayload imports roundMoney, which orderCalculations does not export (pre-existing; module has no callers).
jest.mock('../orderCalculations', () => ({ roundMoney: (v) => v }));

const totals = { total_inc_tax: 10, total_tax: 0, total_discount_amount: 0, processed_items: [] };

const t4 = { id: 'id-4', tableNumber: 'T4', orderType: 'TABLE' };
const t5 = { id: 'id-5', tableNumber: 'T5' };
const t6 = { id: 'id-6', tableNumber: 'T6' };

const builders = {
  'utils/buildOrderPayload': (initialTable) => buildUtilsPayload({
    orgId: 'org-1', initialTable, effectiveOrderMode: 'kitchen', totals, processedLines: [],
  }),
  'CounterSale/domain/orderPayload': (initialTable) => buildCounterPayload({
    orgId: 'org-1', initialTable, cart: [], totals, kitchenEnabled: true, orderMode: 'kitchen',
  }),
};

describe.each(Object.entries(builders))('%s', (_name, build) => {
  it('buildOrderPayload_includesAdditionalTableIds_whenMultipleTablesSelected', () => {
    const payload = build({ ...t4, additionalTables: [t5, t6] });
    expect(payload.tableId).toBe('id-4');
    expect(payload.additionalTableIds).toEqual(['id-5', 'id-6']);
  });

  it('buildOrderPayload_omitsField_forSingleTable', () => {
    expect('additionalTableIds' in build({ ...t4 })).toBe(false);
    expect('additionalTableIds' in build({ ...t4, additionalTables: [] })).toBe(false);
  });

  it('buildOrderPayload_omitsField_forCounterOrder', () => {
    const payload = build({ tableNumber: 'COUNTER', id: null, orderType: 'TAKEAWAY', additionalTables: [t5] });
    expect('additionalTableIds' in payload).toBe(false);
  });
});
