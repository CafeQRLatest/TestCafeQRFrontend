import api from '../api';
import { summarizeKitchen, minutesTaken, applyQueuedMarks, sendKitchenMark, isPaidOrder, belongsOnKitchenTab, withoutFinishedPaid } from '../kitchenStatus';

jest.mock('../api', () => ({ __esModule: true, default: { post: jest.fn(() => Promise.resolve({})) } }));

const line = (key, extra = {}) => ({ kitchenKey: key, ...extra });
const ready = (key) => line(key, { readyAt: '2027-01-01T10:12:00Z', kitchenChangedAt: '2027-01-01T10:12:00Z' });
const mark = (keys, isReady, tappedAt, extra = {}) => ({
  method: 'POST',
  path: '/api/v1/orders/o1/kitchen-ready',
  status: 'PENDING',
  payload: { keys, ready: isReady, tappedAt, deviceId: 'tablet' },
  ...extra,
});

describe('summarizeKitchen', () => {
  it('is partially ready when some items are', () => {
    expect(summarizeKitchen({ lines: [ready('a'), line('b'), line('c')] }))
      .toEqual({ state: 'PARTIALLY_READY', label: 'Partially Ready', ready: 1, total: 3 });
  });

  it('is ready when every item is, and pending when none is', () => {
    expect(summarizeKitchen({ lines: [ready('a'), ready('b')] }).label).toBe('Ready');
    expect(summarizeKitchen({ lines: [line('a')] }).label).toBe('Pending');
  });

  it('ignores removed lines', () => {
    expect(summarizeKitchen({ lines: [ready('a'), line('b', { isActive: false }), line('c', { isactive: 'N' })] }))
      .toMatchObject({ state: 'READY', total: 1 });
  });

  it('has no status without lines', () => {
    expect(summarizeKitchen({ lines: [] }).state).toBeNull();
    expect(summarizeKitchen({}).state).toBeNull();
  });
});

describe('minutesTaken', () => {
  it('rounds down to whole minutes', () => {
    expect(minutesTaken('2027-01-01T10:00:00Z', '2027-01-01T10:12:59Z')).toBe(12);
  });

  it('is unknown without a sent time, and never negative', () => {
    expect(minutesTaken(null, '2027-01-01T10:12:00Z')).toBeNull();
    expect(minutesTaken('2027-01-01T10:05:00Z', '2027-01-01T10:04:00Z')).toBe(0);
  });
});

describe('applyQueuedMarks', () => {
  const orders = [{ id: 'o2', lines: [line('a'), line('b')] }];

  it('applies queued taps in tap order, by item key', () => {
    const [order] = applyQueuedMarks(orders, [
      mark(['a'], false, '2027-01-01T10:20:00Z'),
      mark(['a', 'b'], true, '2027-01-01T10:15:00Z'),
    ]);

    expect(order.lines[0].readyAt).toBeNull();
    expect(order.lines[1].readyAt).toBe('2027-01-01T10:15:00Z');
    expect(orders[0].lines[1].readyAt).toBeUndefined();
  });

  it('leaves newer server state alone', () => {
    const reset = [{ id: 'o1', lines: [line('a', { readyAt: null, kitchenChangedAt: '2027-01-01T10:30:00Z' })] }];

    const [order] = applyQueuedMarks(reset, [mark(['a'], true, '2027-01-01T10:15:00Z')]);

    expect(order.lines[0].readyAt).toBeNull();
  });

  it('ignores rejected marks and other operations', () => {
    const result = applyQueuedMarks(orders, [
      mark(['a'], true, '2027-01-01T10:15:00Z', { status: 'CONFLICT' }),
      { method: 'PATCH', path: '/api/v1/orders/o2/status', status: 'PENDING', payload: {} },
    ]);

    expect(result[0].lines[0].readyAt).toBeUndefined();
  });
});

describe('sendKitchenMark', () => {
  it('posts the tap with its time and a device id that stays the same', async () => {
    await sendKitchenMark('o1', ['a'], true);
    await sendKitchenMark('o1', ['a'], false);

    const [url, body] = api.post.mock.calls[0];
    expect(url).toBe('/api/v1/orders/o1/kitchen-ready');
    expect(body).toMatchObject({ keys: ['a'], ready: true });
    expect(Number.isNaN(Date.parse(body.tappedAt))).toBe(false);
    expect(body.deviceId).toBeTruthy();
    expect(api.post.mock.calls[1][1].deviceId).toBe(body.deviceId);
  });
});

describe('isPaidOrder', () => {
  it('is true once the order is completed or paid', () => {
    expect(isPaidOrder({ orderStatus: 'COMPLETED' })).toBe(true);
    expect(isPaidOrder({ orderStatus: 'paid' })).toBe(true);
    expect(isPaidOrder({ orderStatus: 'BILLED' })).toBe(false);
    expect(isPaidOrder({ orderStatus: 'KITCHEN' })).toBe(false);
  });
});

describe('belongsOnKitchenTab', () => {
  const pending = [{ kitchenKey: 'a' }];
  const ready = [{ kitchenKey: 'a', readyAt: '2027-01-01T10:00:00Z' }];

  it('keeps a paid order only while items are pending', () => {
    expect(belongsOnKitchenTab({ orderStatus: 'COMPLETED', fulfillmentType: 'TAKEAWAY', lines: pending })).toBe(true);
    expect(belongsOnKitchenTab({ orderStatus: 'COMPLETED', tableNumber: '4', lines: ready })).toBe(false);
    expect(belongsOnKitchenTab({ orderStatus: 'PAID', lines: [] })).toBe(false);
  });

  it('keeps cooking and dine-in orders as before', () => {
    expect(belongsOnKitchenTab({ orderStatus: 'KITCHEN', fulfillmentType: 'TAKEAWAY' })).toBe(true);
    expect(belongsOnKitchenTab({ orderStatus: 'BILLED', tableNumber: '4' })).toBe(true);
    expect(belongsOnKitchenTab({ orderStatus: 'BILLED', fulfillmentType: 'TAKEAWAY' })).toBe(false);
    expect(belongsOnKitchenTab({ orderStatus: 'CANCELLED', tableNumber: '4' })).toBe(false);
  });
});

describe('withoutFinishedPaid', () => {
  it('drops a paid order once all its items are ready, and nothing else', () => {
    const ready = [{ kitchenKey: 'a', readyAt: '2027-01-01T10:00:00Z' }];
    const orders = [
      { id: 'paid-done', orderStatus: 'COMPLETED', lines: ready },
      { id: 'paid-waiting', orderStatus: 'COMPLETED', lines: [{ kitchenKey: 'b' }] },
      { id: 'billed-done', orderStatus: 'BILLED', lines: ready },
    ];
    expect(withoutFinishedPaid(orders).map((order) => order.id)).toEqual(['paid-waiting', 'billed-done']);
  });
});
