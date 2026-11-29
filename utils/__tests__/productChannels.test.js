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

  it('treats missing hiddenChannels as visible everywhere', () => {
    expect(isProductVisibleOnChannel({ id: 1 }, 'TABLE')).toBe(true);
    expect(isProductVisibleOnChannel({ id: 1, hiddenChannels: null }, 'DELIVERY')).toBe(true);
  });

  it('treats an unknown channel as visible', () => {
    expect(isProductVisibleOnChannel({ hiddenChannels: ['TABLE'] }, 'BOGUS')).toBe(true);
  });
});

describe('getChannelOptions', () => {
  it('returns only Takeaway for an empty config', () => {
    expect(getChannelOptions({})).toEqual([{ key: 'TAKEAWAY', label: 'Takeaway' }]);
    expect(getChannelOptions(null)).toEqual([{ key: 'TAKEAWAY', label: 'Takeaway' }]);
  });

  it('returns all four in fixed order when every flag is on', () => {
    const opts = getChannelOptions({ onlineDeliveryEnabled: true, qrOrderingEnabled: true, tableManagementEnabled: true });
    expect(opts).toEqual([
      { key: 'DELIVERY', label: 'Delivery' },
      { key: 'QR_SCAN', label: 'QR Scan' },
      { key: 'TABLE', label: 'Table Ordering' },
      { key: 'TAKEAWAY', label: 'Takeaway' },
    ]);
  });

  it('returns QR Scan and Takeaway when only qrOrderingEnabled is on', () => {
    expect(getChannelOptions({ qrOrderingEnabled: true }).map(o => o.key)).toEqual(['QR_SCAN', 'TAKEAWAY']);
  });
});
