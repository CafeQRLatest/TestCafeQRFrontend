import { getPosChannel } from '../productChannels';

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
