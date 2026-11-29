import { mergeSavedProduct, filterProductsForChannel } from '../usePosSaleBootstrap';
import { resolvePosSaleChannel } from '../usePosSaleController';

jest.mock('../../services/posSaleApi', () => ({}));
// The controller module pulls in the printing stack; only its pure channel helper is under test.
jest.mock('../../../CounterSale/hooks/useOrderSubmission', () => jest.fn());

const LIST = [
  { id: '1', name: 'Burger', price: 10 },
  { id: '2', name: 'Tea 10', price: 2 },
];

describe('mergeSavedProduct (TAKEAWAY bootstrap list)', () => {
  test('keeps a saved product hidden on every other channel: takeaway is never filtered', () => {
    const next = mergeSavedProduct(LIST, { id: '1', name: 'Burger', hiddenChannels: ['DELIVERY', 'QR_SCAN', 'TABLE'] });
    expect(next.map((p) => p.id)).toEqual(['1', '2']);
  });

  test('adds a new product even if hiddenChannels wrongly lists TAKEAWAY', () => {
    const next = mergeSavedProduct(LIST, { id: '9', name: 'Soup', hiddenChannels: ['DELIVERY', 'TAKEAWAY'] });
    expect(next.map((p) => p.id)).toEqual(['1', '9', '2']);
  });

  test('merges a visible product in place and keeps grid order', () => {
    const next = mergeSavedProduct(LIST, { id: '2', name: 'Tea 2', price: 3, hiddenChannels: ['TABLE'] });
    expect(next.map((p) => p.name)).toEqual(['Burger', 'Tea 2']);
    expect(next.find((p) => p.id === '2').price).toBe(3);
  });

  test('appends a new visible product in sorted position; missing hiddenChannels means visible', () => {
    const next = mergeSavedProduct(LIST, { id: '3', name: 'Apple pie' });
    expect(next.map((p) => p.name)).toEqual(['Apple pie', 'Burger', 'Tea 10']);
  });
});

describe('filterProductsForChannel (grid list = cached bootstrap list filtered per channel)', () => {
  const BOOT = [
    { id: '1', name: 'Burger', hiddenChannels: [] },
    { id: '2', name: 'Lassi', hiddenChannels: ['TABLE'] },
    { id: '3', name: 'Pizza', hiddenChannels: ['DELIVERY', 'QR_SCAN'] },
    { id: '4', name: 'Old cached item' }, // cached before items carried hiddenChannels
  ];

  test('TABLE hides a product hidden on TABLE', () => {
    expect(filterProductsForChannel(BOOT, 'TABLE').map((p) => p.id)).toEqual(['1', '3', '4']);
  });

  test('DELIVERY hides a product hidden on DELIVERY', () => {
    expect(filterProductsForChannel(BOOT, 'DELIVERY').map((p) => p.id)).toEqual(['1', '2', '4']);
  });

  test('TAKEAWAY keeps every product and returns the list itself', () => {
    expect(filterProductsForChannel(BOOT, 'TAKEAWAY')).toBe(BOOT);
  });

  test('an item without hiddenChannels stays visible on every channel', () => {
    for (const ch of ['TABLE', 'DELIVERY', 'TAKEAWAY']) {
      expect(filterProductsForChannel(BOOT, ch).map((p) => p.id)).toContain('4');
    }
  });

  test('a missing or empty list yields an empty grid', () => {
    expect(filterProductsForChannel(null, 'TABLE')).toEqual([]);
    expect(filterProductsForChannel(undefined, 'TAKEAWAY')).toEqual([]);
  });

  test('a just-saved product hidden on TABLE leaves the TABLE grid but stays on TAKEAWAY', () => {
    const merged = mergeSavedProduct(BOOT, { id: '1', name: 'Burger', hiddenChannels: ['TABLE'] });
    expect(filterProductsForChannel(merged, 'TABLE').map((p) => p.id)).not.toContain('1');
    expect(filterProductsForChannel(merged, 'TAKEAWAY').map((p) => p.id)).toContain('1');
    expect(filterProductsForChannel(merged, 'DELIVERY').map((p) => p.id)).toContain('1');
  });

  test('un-hiding a product brings it back to the TABLE grid', () => {
    const merged = mergeSavedProduct(BOOT, { id: '2', name: 'Lassi', hiddenChannels: [] });
    expect(filterProductsForChannel(merged, 'TABLE').map((p) => p.id)).toContain('2');
  });
});

describe('resolvePosSaleChannel', () => {
  const ready = { isReady: true, query: {} };

  test('the COUNTER pseudo-table sells on TAKEAWAY', () => {
    expect(resolvePosSaleChannel({ initialTable: { tableNumber: 'COUNTER' }, router: ready })).toBe('TAKEAWAY');
  });

  test('COUNTER delivery stays DELIVERY', () => {
    expect(resolvePosSaleChannel({ initialTable: { tableNumber: 'COUNTER', orderType: 'DELIVERY' }, router: ready }))
      .toBe('DELIVERY');
  });

  test('a real table sells on TABLE', () => {
    expect(resolvePosSaleChannel({ initialTable: { tableNumber: 'T4' }, router: ready })).toBe('TABLE');
  });

  test('unknown mode before the router is ready falls back to TAKEAWAY', () => {
    expect(resolvePosSaleChannel({ initialTable: null, router: { isReady: false, query: {} } })).toBe('TAKEAWAY');
  });
});
