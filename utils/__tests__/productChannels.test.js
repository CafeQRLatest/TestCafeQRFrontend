import { getPosChannel, getChannelOptions } from '../productChannels';

describe('getPosChannel', () => {
  it('maps the delivery flag to DELIVERY', () => {
    expect(getPosChannel({ isDeliveryOrder: true })).toBe('DELIVERY');
  });

  it('maps the takeaway flag to TAKEAWAY', () => {
    expect(getPosChannel({ isTakeawayOrder: true })).toBe('TAKEAWAY');
  });

  it('maps counter sale to TAKEAWAY', () => {
    expect(getPosChannel({ isCounter: true })).toBe('TAKEAWAY');
  });

  it('maps table dine-in (flags explicitly false) to TABLE', () => {
    expect(getPosChannel({ isTakeawayOrder: false, isDeliveryOrder: false })).toBe('TABLE');
  });

  it('defaults to TAKEAWAY when the mode is not yet known', () => {
    expect(getPosChannel({})).toBe('TAKEAWAY');
    expect(getPosChannel()).toBe('TAKEAWAY');
  });
});

describe('isProductVisibleOnChannel', () => {
  const { isProductVisibleOnChannel } = require('../productChannels');

  it('is false on a channel listed in hiddenChannels and true elsewhere', () => {
    const p = { id: 1, hiddenChannels: ['TABLE'] };
    expect(isProductVisibleOnChannel(p, 'TABLE')).toBe(false);
    expect(isProductVisibleOnChannel(p, 'TAKEAWAY')).toBe(true);
  });

  it('ignores a hidden TAKEAWAY: takeaway is never filterable', () => {
    expect(isProductVisibleOnChannel({ hiddenChannels: ['TAKEAWAY'] }, 'TAKEAWAY')).toBe(true);
    expect(isProductVisibleOnChannel({ hiddenChannels: ['TAKEAWAY', 'TABLE'] }, 'TABLE')).toBe(false);
  });

  it('treats missing hiddenChannels as visible everywhere', () => {
    expect(isProductVisibleOnChannel({ id: 1 }, 'TABLE')).toBe(true);
    expect(isProductVisibleOnChannel({ id: 1, hiddenChannels: null }, 'DELIVERY')).toBe(true);
  });

  it('treats an unknown channel as visible', () => {
    expect(isProductVisibleOnChannel({ hiddenChannels: ['TABLE'] }, 'BOGUS')).toBe(true);
  });
});

describe('getChannelOptions', () => {
  it('returns no options for an empty or missing config', () => {
    expect(getChannelOptions({})).toEqual([]);
    expect(getChannelOptions(null)).toEqual([]);
  });

  it('returns Delivery, QR Scan and Ordering in fixed order when every flag is on, never Takeaway', () => {
    const opts = getChannelOptions({ onlineDeliveryEnabled: true, qrOrderingEnabled: true, tableManagementEnabled: true });
    expect(opts).toEqual([
      { key: 'DELIVERY', label: 'Delivery' },
      { key: 'QR_SCAN', label: 'QR Scan' },
      { key: 'TABLE', label: 'Table Ordering' },
    ]);
    expect(opts.map(o => o.key)).not.toContain('TAKEAWAY');
  });

  it('returns only QR Scan when only qrOrderingEnabled is on', () => {
    expect(getChannelOptions({ qrOrderingEnabled: true }).map(o => o.key)).toEqual(['QR_SCAN']);
  });
});
