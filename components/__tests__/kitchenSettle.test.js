import { awaitingKitchen, blocksSettlement, isItemReadyOn, minutesTaken } from '../../utils/kitchenStatus';

describe('awaitingKitchen', () => {
  const line = (extra) => ({ kitchenKey: 'a', ...extra });

  it('holds settlement while an item is not ready', () => {
    expect(awaitingKitchen({ lines: [line({ readyAt: '2027-01-02T07:00:00' }), line({ kitchenKey: 'b' })] })).toBe(true);
  });

  it('allows it once every item is ready', () => {
    expect(awaitingKitchen({ lines: [line({ readyAt: '2027-01-02T07:00:00' })] })).toBe(false);
  });

  // Nobody could ever tick such a line, so the order could never be paid.
  it('does not wait for lines that cannot be marked or were removed', () => {
    expect(awaitingKitchen({ lines: [{ productName: 'Old item' }, line({ isactive: 'N' })] })).toBe(false);
    expect(awaitingKitchen({ lines: [] })).toBe(false);
  });
});

describe('blocksSettlement', () => {
  const order = { lines: [{ kitchenKey: 'a' }] };

  it('blocks only when the branch switched the rule on', () => {
    expect(blocksSettlement({ kitchenItemReadyEnabled: true }, order)).toBe(true);
    expect(blocksSettlement({ kitchenItemReadyEnabled: false }, order)).toBe(false);
    expect(blocksSettlement({}, order)).toBe(false);
    expect(blocksSettlement(null, order)).toBe(false);
  });
});

describe('isItemReadyOn', () => {
  it('is off until the branch switches it on', () => {
    expect(isItemReadyOn({ kitchenItemReadyEnabled: true })).toBe(true);
    expect(isItemReadyOn({})).toBe(false);
    expect(isItemReadyOn(null)).toBe(false);
  });
});

describe('minutesTaken', () => {
  // The server sends UTC without a zone; a tap on this device is stamped with one.
  it('reads a time without a zone as UTC', () => {
    expect(minutesTaken('2027-01-02T10:00:00', '2027-01-02T10:12:00Z')).toBe(12);
    expect(minutesTaken('2027-01-02T10:00:00Z', '2027-01-02T10:12:00')).toBe(12);
  });
});
