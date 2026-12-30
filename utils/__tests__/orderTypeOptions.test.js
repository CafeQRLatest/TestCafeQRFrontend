import { getOrderTypeOptions, canSwitchOrderType } from '../orderTypeOptions';

const keys = (current, flags) => getOrderTypeOptions(current, flags).map(o => o.key);

describe('getOrderTypeOptions', () => {
  it('lists every type when tables and delivery are on', () => {
    expect(keys('DINE_IN', { tablesOn: true, deliveryOn: true })).toEqual(['DINE_IN', 'TAKEAWAY', 'DELIVERY']);
  });

  it('leaves out delivery when it is off', () => {
    expect(keys('DINE_IN', { tablesOn: true, deliveryOn: false })).toEqual(['DINE_IN', 'TAKEAWAY']);
  });

  it('leaves out dine-in when tables are off', () => {
    expect(keys('TAKEAWAY', { tablesOn: false, deliveryOn: true })).toEqual(['TAKEAWAY', 'DELIVERY']);
  });

  it('keeps the current type listed even if it has since been turned off', () => {
    expect(keys('DELIVERY', { tablesOn: false, deliveryOn: false })).toEqual(['TAKEAWAY', 'DELIVERY']);
  });
});

describe('canSwitchOrderType', () => {
  it('is false when takeaway is the only type', () => {
    expect(canSwitchOrderType('TAKEAWAY', { tablesOn: false, deliveryOn: false })).toBe(false);
  });

  it('is true when another type is available', () => {
    expect(canSwitchOrderType('TAKEAWAY', { tablesOn: true, deliveryOn: false })).toBe(true);
    expect(canSwitchOrderType('DINE_IN', { tablesOn: false, deliveryOn: false })).toBe(true);
  });
});
