import { mergeSavedProduct } from '../usePosSaleBootstrap';
import { resolvePosSaleChannel } from '../usePosSaleController';

jest.mock('../../services/posSaleApi', () => ({}));
// The controller module pulls in the printing stack; only its pure channel helper is under test.
jest.mock('../../../CounterSale/hooks/useOrderSubmission', () => jest.fn());

const LIST = [
  { id: '1', name: 'Burger', price: 10 },
  { id: '2', name: 'Tea 10', price: 2 },
];

describe('mergeSavedProduct (TAKEAWAY bootstrap list)', () => {
  test('drops a saved product that is now hidden on TAKEAWAY', () => {
    const next = mergeSavedProduct(LIST, { id: '1', name: 'Burger', hiddenChannels: ['TAKEAWAY'] });
    expect(next.map((p) => p.id)).toEqual(['2']);
  });

  test('does not add a new product that is hidden on TAKEAWAY', () => {
    const next = mergeSavedProduct(LIST, { id: '9', name: 'Soup', hiddenChannels: ['DELIVERY', 'TAKEAWAY'] });
    expect(next.map((p) => p.id)).toEqual(['1', '2']);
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
